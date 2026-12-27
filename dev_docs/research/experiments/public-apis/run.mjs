// Runs the current library on public OpenAPI documents. Manual only: the first run downloads 25 MB.
//
//   node dev_docs/research/experiments/public-apis/run.mjs [--update]
//
// Prints a summary to paste into a pull request. Fails on a crash, a wrong result or a count that
// differs from expected.json. --update records the new counts, unless there was a crash or a wrong
// result: those counts would describe the fault.
// dev_docs/verification.md says when to run it and what to do about the result.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

const { values: { update } } = parseArgs({ options: { update: { type: 'boolean' } } });
const here = import.meta.dirname;
const root = resolve(here, '../../../..');
const cache = join(here, '.cache');
const expectedFile = join(here, 'expected.json');
const documents = JSON.parse(readFileSync(join(here, 'documents.json'), 'utf8'));
const expected = existsSync(expectedFile) ? JSON.parse(readFileSync(expectedFile, 'utf8')) : {};

function check(name, bytes, sha256) {
  const found = createHash('sha256').update(bytes).digest('hex');
  if (found !== sha256) throw Error(`${name} has SHA-256 ${found}, not the one in documents.json`);
}

async function locate({ name, url, file, sha256 }) {
  if (file) {
    const path = join(here, file);
    check(name, gunzipSync(readFileSync(path)), sha256);
    return path;
  }
  // Named by its content, so a new version is never mistaken for the old one.
  const path = join(cache, sha256 + '.json');
  if (existsSync(path)) {
    check(name, readFileSync(path), sha256);
    return path;
  }
  const reply = await fetch(url);
  if (!reply.ok) throw Error(`${name}: ${reply.status} from ${url}`);
  const bytes = new Uint8Array(await reply.arrayBuffer());
  check(name, bytes, sha256);
  mkdirSync(cache, { recursive: true });
  writeFileSync(path, bytes);
  return path;
}

function changes(before = {}, after) {
  const groups = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...groups].flatMap(group => {
    const results = new Set(Object.keys({ ...before[group], ...after[group] }));
    return [...results].flatMap(result => {
      const [was, is] = [before, after].map(counts => counts[group]?.[result] ?? 0);
      return was === is ? [] : [`${group}: ${result}: ${was} to ${is}`];
    });
  });
}

const temp = mkdtempSync(join(tmpdir(), 'cladogen-public-apis-'));
try {
  const files = await Promise.all(documents.map(locate));
  const tsc = createRequire(join(root, 'package.json')).resolve('typescript/bin/tsc');
  const config = join(temp, 'tsconfig.json');
  writeFileSync(
    config,
    JSON.stringify({
      extends: join(root, 'tsconfig.test.json'),
      compilerOptions: {
        rootDir: root,
        outDir: temp,
        typeRoots: [join(root, 'node_modules/@types')],
      },
      include: [join(root, 'src')],
    }),
  );
  execFileSync(process.execPath, [tsc, '-p', config], { stdio: 'inherit' });

  // The slowest first. Half of the processors, so that the computer stays usable.
  const scripts = [['lists.mjs', 'definition'], ['lists.mjs', 'name'], ['read.mjs']];
  const jobs = scripts.flatMap(([script, ...pass]) =>
    files.map((file, i) => ({ i, script, args: [join(temp, 'src/index.js'), file, ...pass] }))
  );
  const reports = documents.map(() => ({
    values: 0,
    lists: 0,
    crashes: [],
    wrong: [],
    counts: {},
  }));
  const waiting = [...jobs];
  await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 2) }, async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const args = [join(here, job.script), ...job.args];
      const { stdout } = await promisify(execFile)(process.execPath, args, { maxBuffer: 1 << 28 });
      job.report = JSON.parse(stdout);
    }
  }));
  // In a fixed order, whichever ended first. No two scripts or passes count under one name.
  for (const { i, script, report } of jobs) {
    reports[i][script === 'read.mjs' ? 'values' : 'lists'] += report.reads;
    reports[i].crashes.push(...report.crashes);
    reports[i].wrong.push(...report.wrong);
    Object.assign(reports[i].counts, report.counts);
  }

  const rows = [
    '| Document | Reads of a value | Reads of a list | Crashes | Wrong results | Counts |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  const details = [];
  let [faulty, differs] = [false, false];
  documents.forEach(({ name }, i) => {
    const { values, lists, crashes, wrong, counts } = reports[i];
    const changed = changes(expected[name], counts);
    const cells = [
      name,
      values,
      lists,
      crashes.length,
      wrong.length,
      changed.length ? 'changed' : 'same',
    ];
    rows.push(`| ${cells.join(' | ')} |`);
    const faults = [...crashes, ...wrong];
    faulty ||= faults.length > 0;
    differs ||= changed.length > 0;
    details.push(
      ...faults.slice(0, 5).map(fault => `- ${name}: ${JSON.stringify(fault)}`),
      ...changed.map(change => `- ${name}, ${change}`),
    );
  });
  console.log([...rows, ...(details.length ? ['', ...details] : [])].join('\n'));
  if (update && faulty) {
    console.log('\nexpected.json was not updated, because of the faults above.');
  }
  if (update && !faulty) {
    const counts = Object.fromEntries(documents.map(({ name }, i) => [name, reports[i].counts]));
    writeFileSync(expectedFile, JSON.stringify(counts, null, 2) + '\n');
  }
  if (faulty || (differs && !update)) process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
