// A prototype of the lost-checks job that the design proposes.
//
//   node lost-checks.mjs <empty directory> <node_modules> <old commit> <new commit> [shard/shards]
//
// Run it from the repository root, from a copy of this directory. node_modules must be an install of this repository
// with @stryker-mutator/instrumenter 10.2.0 added. It makes mutants of the new src, and reports each one that the
// old version of the changed tests catches and no test in the new version does. An old test that fails on the new
// src with no mutant cannot be compared, so it is listed instead. The result is in report.json in the directory.
import { execFileSync, fork } from 'node:child_process';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , out, modules, oldCommit, newCommit, shard = '1/1'] = process.argv;
const [part, parts] = shard.split('/').map(Number);
const dir = resolve(out);
const started = Date.now();
const seconds = () => ((Date.now() - started) / 1000).toFixed(1);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

mkdirSync(dir, { recursive: true });
for (const [name, commit] of [['old', oldCommit], ['new', newCommit]]) {
  mkdirSync(join(dir, name));
  execFileSync('git', ['archive', `--output=${dir}/${name}.tar`, commit]);
  execFileSync('tar', ['-xf', `${dir}/${name}.tar`, '-C', join(dir, name)]);
}
const root = join(dir, 'new');
symlinkSync(resolve(modules), join(root, 'node_modules'));
const require = createRequire(join(root, 'package.json'));
const ts = require('typescript');
const compilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  esModuleInterop: true,
  rewriteRelativeImportExtensions: true,
};
const compile = (source, to) => {
  mkdirSync(dirname(join(root, 'dist', to)), { recursive: true });
  const { outputText } = ts.transpileModule(source, { compilerOptions });
  writeFileSync(join(root, 'dist', to.replace(/ts$/, 'js')), outputText);
};
const tsFiles = (from, sub) =>
  readdirSync(join(from, sub), { recursive: true }).filter(f => /(?<!\.d)\.ts$/.test(f))
    .map(f => join(sub, f));

// Stryker makes the mutants. Nothing else of it is used.
const stryker = realpathSync(
  join(resolve(modules), '@stryker-mutator/instrumenter/dist/src/index.js'),
);
const { Instrumenter } = await import(pathToFileURL(stryker).href);
const quiet = new Proxy({}, { get: (_, k) => String(k).startsWith('is') ? () => false : () => {} });
const sources = tsFiles(root, 'src').sort().map(name => ({
  name: join(root, name),
  content: readFileSync(join(root, name), 'utf8'),
  mutate: true,
}));
const { files, mutants: all } = await new Instrumenter(quiet)
  .instrument(sources, { ignorers: [], excludedMutations: [], plugins: null });
for (const { name, content } of files) compile(content, relative(root, name));
for (const f of tsFiles(root, 'tests')) compile(readFileSync(join(root, f), 'utf8'), f);
for (const f of tsFiles(join(dir, 'old'), 'tests')) {
  compile(readFileSync(join(dir, 'old', f), 'utf8'), f.replace('tests', 'old'));
}
for (const f of tsFiles(root, 'dev_docs/research/experiments')) {
  compile(readFileSync(join(root, f), 'utf8'), f);
}

const lines = Object.fromEntries(sources.map(s => [s.name, s.content.split('\n')]));
const mutants = all.map(m => {
  const { start, end } = m.location;
  const text = lines[m.fileName].slice(start.line, end.line + 1).join(' ')
    .slice(start.column, start.line === end.line ? end.column : undefined);
  return {
    id: String(m.id),
    at: `${relative(root, m.fileName)}:${start.line + 1}`,
    kind: m.mutatorName,
    from: text.replace(/\s+/g, ' ').slice(0, 60),
    to: m.replacement.replace(/\s+/g, ' ').slice(0, 60),
    // Messages are for people, and may change.
    wording: m.mutatorName === 'StringLiteral' && /[a-z] /.test(text),
  };
}).filter(m => !m.wording);
const byId = new Map(mutants.map(m => [m.id, m]));

// A test file counts as changed if it differs, or a file in tests that it imports does.
const changed = new Set(
  git('diff', '--name-only', '--no-renames', oldCommit, newCommit, '--', 'tests').split('\n')
    .filter(Boolean),
);
const versions = { old: join(dir, 'old'), new: root };
const testFiles = Object.fromEntries(
  Object.entries(versions).map(([version, from]) => {
    const list = readdirSync(join(from, 'tests')).filter(f => f.endsWith('.test.ts'));
    return [
      version,
      list.map(f => {
        const helpers = [
          ...readFileSync(join(from, 'tests', f), 'utf8').matchAll(/from '\.\/(.+?)'/g),
        ];
        const touched = [f, ...helpers.map(([, name]) => name + '.ts')].some(n =>
          changed.has('tests/' + n)
        );
        return { name: f.replace(/\.ts$/, ''), touched };
      }),
    ];
  }),
);

let restarts = 0;
async function run(jobs, limit = 120_000) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    let child;
    while (next < jobs.length) {
      const i = next++;
      child ??= fork(join(import.meta.dirname, 'runner.cjs'), { cwd: root });
      results[i] = await new Promise(done => {
        const timer = setTimeout(() => child.kill('SIGKILL'), limit);
        const finish = result => {
          clearTimeout(timer);
          child.removeAllListeners();
          if (!result.failed) child = undefined, restarts++;
          done({ failed: [], names: [], empty: [], ...result });
        };
        child.once('message', finish).once('exit', () => finish({ error: 'stopped' }));
        child.send(jobs[i]);
      });
    }
    child?.kill();
  }));
  return results;
}
const noticed = r => r.failed.length > 0 || r.error !== undefined;

// With no mutant: which tests pass, how long each takes, and which mutants each one reaches.
async function baseline(version, names) {
  const folder = version === 'old' ? 'old/' : 'tests/';
  const results = await run(names.map(n => ({ files: [{ file: folder + n }], cover: true })));
  return new Map(names.map((name, i) => {
    const r = results[i];
    if (r.error) return [name, { broken: r.error, names: r.names, failed: [], tests: [] }];
    const failed = new Set(r.failed);
    const always = new Set(r.always);
    const covered = new Map(r.covered);
    const tests = r.names.map((_, t) => t).filter(t => !failed.has(t))
      .map(t => ({ t, ms: r.ms[t], reach: new Set([...always, ...(covered.get(t) ?? [])]) }))
      .sort((a, b) => a.ms - b.ms);
    return [name, { file: folder + name, names: r.names, failed: r.failed, tests }];
  }));
}
// The owner reads every change to reuse.test.ts, and it is slow. So it is never compared, only asked last.
const isChanged = f => f.touched && f.name !== 'reuse.test';
const oldChanged = testFiles.old.filter(isChanged).map(f => f.name);
const newChanged = testFiles.new.filter(isChanged).map(f => f.name);
const everyNew = testFiles.new.map(f => f.name).filter(n => n !== 'reuse.test');
const [oldTests, newTests] = await Promise.all([
  baseline('old', oldChanged),
  baseline('new', everyNew),
]);
const steps = {};
const mark = (name, list) => {
  steps[name] = { count: list.length, at: Number(seconds()) };
  return list;
};

// The mutants that these tests catch. Slow tests are left for a step of their own.
const slow = 200;
async function catches(tests, ids, pick) {
  const jobs = ids.map(id => ({
    mutant: id,
    bail: true,
    files: [...tests.values()].flatMap(({ file, tests }) => {
      const only = tests.filter(t => pick(t.ms) && t.reach.has(id));
      return only.length ? [{ file, only: only.map(t => t.t), ms: only[0].ms }] : [];
    }).sort((a, b) => a.ms - b.ms),
  })).filter(job => job.files.length);
  const results = await run(jobs);
  return new Set(jobs.filter((_, i) => noticed(results[i])).map(job => job.mutant));
}
const quickly = ms => ms < slow;
const slowly = ms => ms >= slow;
const mine = mark('all', mutants.map(m => m.id).filter((_, i) => i % parts === part - 1));
// Most mutants are still caught by a quick test, so they cannot be lost.
const stillCaught = await catches(newTests, mine, quickly);
const open = mark('missed by the quick tests now', mine.filter(id => !stillCaught.has(id)));
const byQuick = await catches(oldTests, open, quickly);
const rest = open.filter(id => !byQuick.has(id));
const bySlow = await catches(oldTests, rest, slowly);
const caught = mark(
  'of those, caught by the old tests',
  open.filter(id => byQuick.has(id) || bySlow.has(id)),
);
const bySlowNow = await catches(newTests, caught, slowly);
let lost = mark('and missed by the slow tests now', caught.filter(id => !bySlowNow.has(id)));
if (lost.length && testFiles.new.some(f => f.name === 'reuse.test')) {
  const jobs = lost.map(id => ({
    files: [{ file: 'tests/reuse.test' }],
    mutant: id,
    bail: true,
    hitLimit: 1e9,
  }));
  const results = await run(jobs);
  lost = mark('and by reuse.test', lost.filter((_, i) => !noticed(results[i])));
}

// A new test should fail on some mutant. If none breaks it, a reviewer must give a bug that does.
// The first shard does this alone, because it takes seconds.
const idle = [];
const added = [];
if (part === 1) {
  const left = new Map();
  for (const t of oldTests.values()) for (const n of t.names) left.set(n, (left.get(n) ?? 0) + 1);
  for (const name of newChanged) {
    const { file, names, tests } = newTests.get(name);
    for (const { t, reach } of tests) {
      if (left.get(names[t])) left.set(names[t], left.get(names[t]) - 1);
      else {
        added.push({
          name: `${name}: ${names[t]}`,
          files: [{ file, only: [t] }],
          mutants: [...reach].filter(id => byId.has(id)),
        });
      }
    }
  }
  const jobs = added.filter(j => j.mutants.length);
  const results = await run(jobs.map(({ files, mutants }) => ({ files, mutants })));
  const live = new Set(jobs.filter((_, i) => noticed(results[i])).map(j => j.name));
  idle.push(...added.map(j => j.name).filter(n => !live.has(n)));
  mark('new tests tried', added);
}

const cannot = [...oldTests].flatMap(([file, t]) =>
  t.broken ? [`${file}: ${t.broken.split('\n')[0]}`] : t.failed.map(i => `${file}: ${t.names[i]}`)
);
const report = {
  commit: git('log', '-1', '--format=%h %s', newCommit).trim(),
  shard,
  srcChanged: git('diff', '--name-only', oldCommit, newCommit, '--', 'src') !== '',
  mutants: mutants.length,
  mine: mine.length,
  oldFiles: oldChanged,
  oldTests: [...oldTests.values()].reduce((n, t) => n + t.names.length, 0),
  broken: [...newTests].filter(([, t]) => t.broken || t.failed.length).map((
    [n, t],
  ) => [n, t.broken ?? t.failed.map(i => t.names[i])]),
  added: added.length,
  idle,
  cannotCompare: cannot,
  lost: lost.map(id => byId.get(id)),
  steps,
  seconds: Number(seconds()),
  restarts,
};
writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1));
console.log(
  `${lost.length} lost, ${cannot.length} old tests cannot be compared, ${idle.length} new tests that no mutant breaks`,
);
process.exit(0);
