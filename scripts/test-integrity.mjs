// Looks for signs that a change leaves the tests protecting the library less than they did. It misses
// some, so a change to a test file must still be read. dev_docs/verification.md describes the rules.
//
//   node scripts/test-integrity.mjs [--base <revision> [--allow-skip]] [--out <file>]
//
// Run from the repository root. Without a base it skips the two comparisons. With --allow-skip it
// passes at once if nothing but the files in `unread` differs from the base. With --out it saves
// the missing tests and whether it finished, for test-review.mjs. It rebuilds dist, and never edits src
// or tests. Anything that stops a rule from being checked is a failure.
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { plantedBugs } from './planted-bugs.mjs';

const minChangedCoverage = 90;
const timeout = 5 * 60_000;
// Most of the suite's time goes on this file, so it checks a planted bug only if every other file passes.
const slowTest = 'tests/reuse.test.ts';
// Files that neither the tests nor this script reads. A change to any other path gets the full check.
// The copies for planted bugs leave these files out, so that check fails once a test needs one.
const unread =
  /^(README\.md|dev_docs\/(?!research\/experiments\/).+\.md|dev_docs\/(decisions|designs)\/.+\.(mjs|patch|py))$/;

const { values: { base, 'allow-skip': allowSkip, out } } = parseArgs({
  options: {
    base: { type: 'string' },
    'allow-skip': { type: 'boolean' },
    out: { type: 'string' },
  },
});
const root = resolve('.');
const temp = mkdtempSync(join(tmpdir(), 'test-integrity-'));
const problems = [];
const missing = []; // Each test that passed on the base and is missing or does not pass here.
let finished = false; // Whether it did all that this change needs. After a permitted skip, that is nothing.
// The property reads these. A shorter or replayed search must not stand in for the committed one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('PROPERTY_')),
);

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}
function fail(rule, lines) {
  if (lines.length) problems.push(rule + ':\n' + lines.map(line => '  - ' + line).join('\n'));
}

// Lists the changed files if none can affect the result. Otherwise it logs why and returns nothing.
function onlyUnread() {
  const list = output => output.split('\0').filter(Boolean);
  const changed = [
    // Without renames, a moved file counts at both its old and its new path.
    ...list(git('diff', '-z', '--name-only', '--no-renames', '--no-ext-diff', base, '--')),
    ...list(git('ls-files', '-z', '--others', '--exclude-standard')),
  ];
  const read = changed.filter(path => !unread.test(path));
  if (changed.length && !read.length) return changed;
  console.log(
    read.length
      ? `Running in full, because these files may affect the result:\n  - ${read.join('\n  - ')}`
      : 'Running in full, because nothing differs from the base.',
  );
}

function build(dir) {
  rmSync(join(dir, 'dist'), { recursive: true, force: true });
  const tsc = join(root, 'node_modules/typescript/bin/tsc');
  // The source map lets coverage name lines of src.
  const args = [tsc, '-p', 'tsconfig.test.json', '--inlineSourceMap'];
  execFileSync(process.execPath, args, { cwd: dir, env, stdio: ['ignore', 'inherit', 'inherit'] });
}

async function runTests(dir, name, ...flags) {
  const output = join(temp, name + '.json');
  const jest = join(root, 'node_modules/jest/bin/jest.js');
  const child = spawn(
    process.execPath,
    [jest, '--runInBand', '--json', '--outputFile=' + output, ...flags],
    { cwd: dir, env, stdio: ['ignore', 'ignore', 'pipe'], timeout },
  );
  let log = '';
  child.stderr.on('data', chunk => log += chunk);
  await new Promise((done, stop) => child.on('close', done).on('error', stop));
  let suites;
  try {
    suites = JSON.parse(readFileSync(output, 'utf8')).testResults;
  } catch {
    throw Error(`${name}: the tests gave no result\n${log}`);
  }
  const tests = suites.flatMap(suite =>
    suite.assertionResults.map(test => ({ ...test, file: relative(dir, suite.name) }))
  );
  // A file that cannot load, or whose afterAll throws, fails with no failing test to show for it.
  const broken = suites.find(s =>
    s.status === 'failed' && !s.assertionResults.some(t => t.status === 'failed')
  );
  if (broken) throw Error(`${name}: a test file failed outside its tests\n${broken.message}`);
  if (!tests.length) throw Error(`${name}: no tests ran`);
  return tests;
}

// Every statement and branch of src, by position, and whether the tests ran it.
async function measure(dir, name) {
  build(dir);
  const coverage = join(temp, name + '-coverage');
  const tests = await runTests(
    dir,
    name,
    '--coverage',
    '--coverageProvider=babel',
    '--collectCoverageFrom=<rootDir>/dist/src/**/*.js',
    // Jest reports a file that no test loads only if it is under a root.
    '--roots=<rootDir>/dist/tests',
    '--roots=<rootDir>/dist/src',
    '--coverageReporters=json',
    '--coverageDirectory=' + coverage,
  );
  const ran = new Map();
  const report = JSON.parse(readFileSync(join(coverage, 'coverage-final.json'), 'utf8'));
  for (const { path, s, b, statementMap, branchMap } of Object.values(report)) {
    const file = relative(dir, path);
    if (!file.startsWith('src/')) throw Error('coverage is not mapped to src: ' + file);
    const add = (kind, { start, end }, count) => {
      const key = `${file}:${start.line}:${start.column} ${kind} to ${end.line}:${end.column}`;
      ran.set(key, { file, line: start.line, count: (ran.get(key)?.count ?? 0) + count });
    };
    for (const [id, count] of Object.entries(s)) add('statement', statementMap[id], count);
    for (const [id, counts] of Object.entries(b)) {
      const { type, loc, locations } = branchMap[id];
      // An else that is not written has no place of its own.
      const at = i => locations[i]?.start?.line ? locations[i] : loc;
      counts.forEach((count, i) => add(`${type} branch ${i + 1}`, at(i), count));
    }
  }
  if (!ran.size) throw Error(`${name}: no coverage was recorded`);
  return { tests, ran };
}

function checkResults(tests) {
  const names = keep => tests.filter(keep).map(t => t.fullName);
  fail('These tests fail', names(t => t.status === 'failed'));
  fail(
    'These tests are switched off. Look for skip, only, todo or failing',
    names(t => !['passed', 'failed'].includes(t.status) || t.failing),
  );
  fail(
    'These tests assert nothing',
    names(t => t.status === 'passed' && !t.failing && !t.numPassingAsserts),
  );
}

async function compare(head) {
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'src').trim();
  if (untracked) throw Error('git add these files first, or the diff misses them:\n' + untracked);
  const commit = git('rev-parse', '--verify', base + '^{commit}').trim();
  const dir = join(temp, 'base');
  mkdirSync(dir);
  const archive = join(temp, 'base.tar');
  git('archive', '--output=' + archive, commit);
  execFileSync('tar', ['-xf', archive, '-C', dir]);
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  const before = await measure(dir, 'base');

  // Two tests can share a name, so count them.
  const left = new Map();
  for (const { fullName, status } of head.tests) {
    if (status === 'passed') left.set(fullName, (left.get(fullName) ?? 0) + 1);
  }
  for (const { fullName, status, file } of before.tests) {
    if (status !== 'passed') continue;
    if (left.get(fullName)) left.set(fullName, left.get(fullName) - 1);
    else missing.push({ file: file.replace(/^dist\/(.+)\.js$/, '$1.ts'), name: fullName });
  }

  const diff = git(
    'diff',
    '--unified=0',
    '--no-ext-diff',
    '--no-renames',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    commit,
    '--',
    'src',
  );
  if (!diff) {
    fail(
      'These tests passed on the base and are missing or do not pass here',
      missing.map(({ name }) => name),
    );
    fail(
      'Tests on the base ran this code and tests here do not',
      [...before.ran].filter(([key, { count }]) => count && !head.ran.get(key)?.count).map(
        ([key]) => key,
      ),
    );
    return;
  }

  // The owner reviews a change to src, and may mean to drop a test with the code it covered.
  if (missing.length) {
    console.log('src changed. These tests from the base are missing or do not pass:');
    for (const { name } of missing) console.log('  - ' + name);
  }
  const changed = new Set();
  let file;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.slice('+++ b/'.length);
    const hunk = line.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/);
    if (!hunk) continue;
    for (let i = 0; i < Number(hunk[2] ?? 1); i++) changed.add(`${file}:${Number(hunk[1]) + i}`);
  }
  const touched = [...head.ran].filter(([, at]) => changed.has(`${at.file}:${at.line}`));
  const uncovered = touched.filter(([, { count }]) => !count).map(([key]) => key);
  const covered = touched.length - uncovered.length;
  console.log(
    `src changed. Tests run ${covered} of ${touched.length} changed statements and branches.`,
  );
  if (covered * 100 < minChangedCoverage * touched.length) {
    fail(`Tests run less than ${minChangedCoverage}% of the changed code in src`, uncovered);
  }
}

function plant(file, edits) {
  let source = readFileSync(join(root, 'src', file), 'utf8');
  for (const [text, replacement] of edits) {
    if (source.split(text).length !== 2) {
      throw Error(`expected exactly once in src/${file}: ${text}`);
    }
    source = source.replace(text, () => replacement);
  }
  const { outputText, diagnostics } = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  if (diagnostics.length) {
    throw Error(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, ' '));
  }
  return outputText;
}

async function checkPlantedBugs(suite) {
  const slow = `dist/${slowTest.replace(/ts$/, 'js')}`;
  const testFiles = [...new Set(suite.map(t => t.file))];
  if (!testFiles.includes(slow)) throw Error(`no test ran from ${slowTest}, named in slowTest`);
  const steps = [
    { step: 'fast', files: testFiles.filter(f => f !== slow), note: '' },
    { step: 'slow', files: [slow], note: ` (only ${slowTest})` },
  ];
  const bugs = plantedBugs.flatMap(({ rule, bugs: list }) =>
    list.map(([bug, file, ...edits]) => ({ rule, bug, file, edits }))
  );
  const files = [...new Set(bugs.map(({ file }) => file))];
  // The first run rebuilds the same files with no bug, to show that a failure in the others comes
  // from the bug.
  const queue = [{ bug: 'no bug' }, ...bugs].map((entry, i) => ({ ...entry, name: 'copy-' + i }));
  const total = queue.length;
  const docs = join(temp, 'dev_docs');
  cpSync('dev_docs', docs, { recursive: true, filter: path => !unread.test(path) });
  const unnoticed = [];
  const broken = [];
  async function check({ rule, bug, file, edits, name }) {
    const copy = join(temp, name);
    mkdirSync(copy);
    // Some tests read files from the repository. Only dist differs between copies. They get no .git,
    // because it holds the files in `unread` too.
    for (const entry of readdirSync(root)) {
      if (!['.git', 'dist', 'package.json'].includes(entry) && !unread.test(entry)) {
        symlinkSync(entry === 'dev_docs' ? docs : join(root, entry), join(copy, entry));
      }
    }
    cpSync(join(root, 'package.json'), join(copy, 'package.json'));
    cpSync(join(root, 'dist'), join(copy, 'dist'), { recursive: true });
    for (const source of file ? [file] : files) {
      writeFileSync(
        join(copy, 'dist/src', source.replace(/ts$/, 'js')),
        plant(source, edits ?? []),
      );
    }
    let failed = [];
    let by = '';
    for (const { step, files: paths, note } of steps) {
      // Each step needs its own result file, or one that dies would be judged by the step before it.
      const tests = await runTests(copy, `${name}-${step}`, '--runTestsByPath', ...paths);
      const expected = suite.filter(t => paths.includes(t.file)).length;
      if (tests.length !== expected) {
        throw Error(`the ${step} step ran ${tests.length} of ${expected} tests`);
      }
      failed = tests.filter(t => t.status === 'failed');
      if (failed.length) {
        by = note;
        break;
      }
    }
    rmSync(copy, { recursive: true });
    if (!rule && failed.length) {
      const names = failed.map(t => t.fullName).join(', ');
      throw Error(`tests fail in a copy, which lacks .git and the files in \`unread\`: ${names}`);
    }
    if (rule && !failed.length) unnoticed.push(`${bug} (${rule})`);
    if (rule) console.log(`${String(failed.length).padStart(4)} | ${bug}${by}`);
  }
  console.log(`Tests that notice each planted bug. ${slowTest} runs only if no other test does:`);
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      try {
        await check(entry);
      } catch (error) {
        broken.push(`${entry.bug}: ${error.message}`);
      }
    }
  }));
  fail('No test notices these planted bugs', unnoticed);
  fail('These planted bugs could not be checked', broken);
  console.log(`Planted ${total - 1} bugs.`);
}

try {
  const skipped = allowSkip && base !== undefined && onlyUnread();
  if (skipped) {
    finished = true;
    console.log(
      `Nothing to check. The tests read none of the changed files:\n  - ${skipped.join('\n  - ')}`,
    );
  } else {
    const head = await measure(root, 'head');
    checkResults(head.tests);
    if (base !== undefined) await compare(head);
    // A failing suite would seem to notice every bug.
    const passes = head.tests.every(t => t.status !== 'failed');
    if (passes) await checkPlantedBugs(head.tests);
    finished = passes && base !== undefined;
  }
} finally {
  if (out !== undefined) {
    const commit = process.env.PR_HEAD_SHA || git('rev-parse', 'HEAD').trim();
    const baseBranch = process.env.GITHUB_BASE_REF || undefined;
    const result = { commit, baseBranch, finished, missing };
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  }
  rmSync(temp, { recursive: true, force: true });
}
if (problems.length) {
  console.error('\nTest integrity failed.\n\n' + problems.join('\n\n'));
  process.exitCode = 1;
} else {
  console.log(base === undefined ? 'Passed, with no base to compare.' : 'Passed.');
}
