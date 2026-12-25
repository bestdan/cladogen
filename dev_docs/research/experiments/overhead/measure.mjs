// Times one committed runtime against a hand-written client. Manual only: it needs git history.
//   node dev_docs/research/experiments/overhead/measure.mjs <output prefix> [revision]
// The default revision is the one the first record measured.
// writes <output prefix>.json (summary) and <output prefix>.csv (every batch).
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, loadavg, release, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const requested = process.argv[3] ?? 'df54bf8eacc9957221e486d6f0f7ca78f953163d';
const root = resolve(import.meta.dirname, '../../../..');
const experiments = 'dev_docs/research/experiments';
const harnessPaths = [experiments + '/overhead', experiments + '/weather'];
const firstReadPairs = 40;

if (!process.argv[2]) throw Error('usage: measure.mjs <output prefix> [revision]');
const output = resolve(process.argv[2]);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
let commit;
try {
  commit = git('rev-parse', '--verify', '--end-of-options', requested + '^{commit}');
} catch {
  throw Error('Fetch ' + requested + ' first. A shallow clone does not contain it.');
}

const harness = {
  commit: git('rev-parse', 'HEAD'),
  trees: Object.fromEntries(harnessPaths.map(path => [path, git('rev-parse', 'HEAD:' + path)])),
  uncommittedChanges: git('status', '--porcelain', '--', ...harnessPaths) !== '',
};

const temp = mkdtempSync(join(tmpdir(), 'cladogen-overhead-'));
try {
  git('archive', '--format=tar', '--output=' + join(temp, 'src.tar'), commit, 'src');
  execFileSync('tar', ['-xf', 'src.tar'], { cwd: temp });
  for (const path of harnessPaths) cpSync(join(root, path), join(temp, path), { recursive: true });
  // Older commits call the contract version `revision`. Rewriting the copy, rather than reading either
  // name, gives the timed clients no extra work.
  if (!readFileSync(join(temp, 'src/session.ts'), 'utf8').includes('expectedContractVersion')) {
    for (const path of harnessPaths) {
      for (const name of readdirSync(join(temp, path), { recursive: true })) {
        if (!name.endsWith('.ts')) continue;
        const file = join(temp, path, name);
        const code = readFileSync(file, 'utf8')
          .replaceAll('expectedContractVersion', 'expectedRevision')
          .replaceAll('contractVersion', 'revision');
        writeFileSync(file, code);
      }
    }
  }
  writeFileSync(
    join(temp, 'tsconfig.json'),
    JSON.stringify({
      extends: join(root, 'tsconfig.test.json'),
      compilerOptions: {
        rootDir: temp,
        outDir: join(temp, 'dist'),
        typeRoots: [join(root, 'node_modules/@types')],
      },
      // Only what the harness imports. Other fixtures beside it follow the current source.
      include: [experiments + '/overhead'],
    }),
  );
  const tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc');
  execFileSync(process.execPath, [tsc, '-p', temp], { stdio: 'inherit' });

  const entry = join(temp, 'dist', experiments, 'overhead/run.js');
  const { differences, summarize } = createRequire(entry)('./timing.js');
  const node = (flags, ...args) =>
    JSON.parse(
      execFileSync(process.execPath, [...flags, entry, ...args], { encoding: 'utf8' }),
    );
  const run = (...args) => node([], ...args);
  const rounded = values =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Math.round(value)]));

  const rows = ['scenario,arm,batch,ns_per_step'];
  function report(scenario, { samples, ...budget }) {
    for (const [arm, values] of Object.entries(samples)) {
      values.forEach((value, i) => rows.push([scenario, arm, i, Math.round(value)].join()));
    }
    const { handWritten, ...others } = samples;
    return {
      ...budget,
      handWritten: rounded(summarize(handWritten)),
      ...Object.fromEntries(
        Object.entries(others).map(([arm, values]) => [arm, {
          ...rounded(summarize(values)),
          pairedDelta: rounded(summarize(differences(values, handWritten))),
        }]),
      ),
    };
  }

  const started = new Date().toISOString();
  const loadBefore = loadavg();
  const timing = { control: report('control', run('control')) };
  for (const scenario of run('scenarios')) {
    timing[scenario] = report(scenario, run('time', scenario));
  }
  timing.parts = report('parts', run('parts'));
  const first = { handWritten: [], session: [] };
  for (let i = 0; i < firstReadPairs; i++) {
    const order = i % 2 ? ['session', 'handWritten'] : ['handWritten', 'session'];
    for (const arm of order) first[arm].push(run('first', '', arm));
  }
  const summary = {
    runtime: { commit, srcTree: git('rev-parse', commit + ':src') },
    harness,
    environment: {
      started,
      node: process.version,
      v8: process.versions.v8,
      cpu: cpus()[0].model,
      logicalCpus: cpus().length,
      os: process.platform + ' ' + release() + ' ' + process.arch,
      loadAverageBefore: loadBefore,
      loadAverageAfter: loadavg(),
    },
    fixtures: run('fixtures'),
    counts: run('counts'),
    nanosecondsPerStep: timing,
    firstReadInProcess: report('first-read-in-process', { pairs: firstReadPairs, samples: first }),
    heapAfterDistinctStations: {
      handWritten: node(['--expose-gc'], 'heap', '', 'handWritten'),
      session: node(['--expose-gc'], 'heap', '', 'session'),
    },
  };
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output + '.json', JSON.stringify(summary, null, 2) + '\n');
  writeFileSync(output + '.csv', rows.join('\n') + '\n');
  const shown = { ...timing, 'first-read-in-process': summary.firstReadInProcess };
  console.table(Object.fromEntries(
    Object.entries(shown).filter(([, t]) => t.session).map(([scenario, t]) => [scenario, {
      handWritten: t.handWritten.median,
      session: t.session.median,
      delta: t.session.pairedDelta.median,
      p25: t.session.pairedDelta.p25,
      p75: t.session.pairedDelta.p75,
    }]),
  ));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
