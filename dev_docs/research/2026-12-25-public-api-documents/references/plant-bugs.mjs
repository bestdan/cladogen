// Which of the bugs that `test-integrity` plants does the public API check notice?
//
//   node plant-bugs.mjs [document name]...
//
// Uses DigitalOcean unless told otherwise. All four take about three minutes, and need the check to
// have been run once so that they are in its cache. Bugs in session.ts are left out, because each
// read is a new session. Every bug is planted in a temporary copy of `src`. A few no longer pass the
// type check, but still compile and run.
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';

const root = resolve(import.meta.dirname, '../../../..');
const check = join(root, 'dev_docs/research/experiments/public-apis');
const { plantedBugs } = await import(join(root, 'scripts/planted-bugs.mjs'));
const json = file => JSON.parse(readFileSync(join(check, file), 'utf8'));
const names = process.argv.length > 2 ? process.argv.slice(2) : ['DigitalOcean'];
const documents = json('documents.json').filter(({ name }) => names.includes(name));
if (documents.length !== names.length) throw new Error('unknown document name');
const expected = json('expected.json');
const bugs = [
  ['unchanged'],
  ...plantedBugs.flatMap(group => group.bugs).filter(([, file]) => file !== 'session.ts'),
];
const compilerOptions = {
  target: 'ES2022',
  module: 'Node16',
  lib: ['ES2022'],
  types: [],
  strict: true,
  skipLibCheck: true,
  rewriteRelativeImportExtensions: true,
  rootDir: '.',
  outDir: 'dist',
};
const node = promisify(execFile).bind(undefined, process.execPath);
const temp = mkdtempSync(join(tmpdir(), 'cladogen-planted-'));

async function trial([name, file, ...changes], number) {
  const copy = join(temp, String(number));
  mkdirSync(copy);
  cpSync(join(root, 'src'), join(copy, 'src'), { recursive: true });
  writeFileSync(join(copy, 'tsconfig.json'), JSON.stringify({ compilerOptions, include: ['src'] }));
  if (file) {
    let text = readFileSync(join(copy, 'src', file), 'utf8');
    for (const [from, to] of changes) {
      if (text.split(from).length !== 2) throw new Error(`cannot plant: ${name}`);
      text = text.replace(from, () => to);
    }
    writeFileSync(join(copy, 'src', file), text);
  }
  await node([join(root, 'node_modules/typescript/bin/tsc'), '-p', copy]).catch(() => {});
  const result = { name, crashes: 0, wrong: 0, 'counts changed': [] };
  for (const document of documents) {
    const path = document.file ?? `.cache/${document.sha256}.json`;
    const args = [join(check, 'read.mjs'), join(copy, 'dist/src/index.js'), join(check, path)];
    const report = JSON.parse((await node(args, { maxBuffer: 1 << 28 })).stdout);
    result.crashes += report.crashes.length;
    result.wrong += report.wrong.length;
    if (!isDeepStrictEqual(report.counts, expected[document.name])) {
      result['counts changed'].push(document.name);
    }
  }
  return result;
}

try {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 2) }, async () => {
    while (next < bugs.length) {
      const number = next++;
      results[number] = await trial(bugs[number], number);
    }
  }));
  for (const result of results) console.log(JSON.stringify(result));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
