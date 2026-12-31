// Looks for signs that a change leaves the tests protecting the library less than they did. It misses
// some, so a change to a test file must still be read. dev_docs/verification.md describes the rules.
//
//   node scripts/test-integrity.mjs [--base <revision> [--allow-skip]] [--out <file>]
//
// Run from the repository root. Without a base it skips the two comparisons. With --allow-skip it
// checks only the promises if nothing but the files in `unread` differs from the base. With --out it saves
// the missing tests, other failures and whether it finished, for test-review.mjs. It rebuilds dist,
// and never edits src or tests. Anything that stops a rule from being checked is a failure.
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import ts from 'typescript';
import { startRunner } from './lost-checks-run.mjs';
import { isSlow } from './lost-checks-versions.mjs';
import { plantedBugs } from './planted-bugs.mjs';
import { brokenLinks, promisesFile } from './promises.mjs';

const minChangedCoverage = 90;
const timeout = 5 * 60_000;
// Files that neither the tests nor the full check reads. checkPromises reads one of them, whatever changed. A change to any other path gets the full check.
// The copy for planted bugs leaves these files out, so that check fails once a test needs one.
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

// How long a test may go on with a planted bug, in ms, beyond ten times what it takes with none. The second is for
// a test that has already run out of time once.
const { run, stop } = startRunner({ temp, patience: [10_000, 30_000], log: console.log });
const running = new Set(); // Every Jest process that is running.

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}
function fail(rule, lines, { missingTests = false } = {}) {
  if (lines.length) problems.push({ rule, lines, missingTests });
}

// Quick, so it runs even when nothing else has to.
function checkPromises() {
  const text = existsSync(promisesFile) ? readFileSync(promisesFile, 'utf8') : undefined;
  fail(
    `${promisesFile} must name a planted bug behind each promise`,
    brokenLinks(text, plantedBugs),
  );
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
    [jest, '--maxWorkers=2', '--json', '--outputFile=' + output, ...flags],
    { cwd: dir, env, stdio: ['ignore', 'ignore', 'pipe'], timeout },
  );
  running.add(child);
  let log = '';
  child.stderr.on('data', chunk => log += chunk);
  await new Promise((done, stop) => child.on('close', done).on('error', stop))
    .finally(() => running.delete(child));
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

// Unpacks, builds and measures the base. Nothing here waits until its tests have started, so that `measureBoth`
// can always stop them.
async function measureBase() {
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'src').trim();
  if (untracked) throw Error('git add these files first, or the diff misses them:\n' + untracked);
  const commit = git('rev-parse', '--verify', base + '^{commit}').trim();
  const dir = join(temp, 'base');
  mkdirSync(dir);
  const archive = join(temp, 'base.tar');
  git('archive', '--output=' + archive, commit);
  execFileSync('tar', ['-xf', archive, '-C', dir]);
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  build(dir);
  return { commit, ...await measure(dir, 'base') };
}

// Measures this version and any base at the same time. An error here comes before one in the base, as if the base
// ran second. Both have ended when this returns or throws, so nothing still writes to `temp`. A worker of a
// Jest that was stopped can still finish its test file, but only Jest itself writes there.
async function measureBoth() {
  build(root);
  const here = measure(root, 'head');
  here.catch(() => running.forEach(child => child.kill('SIGKILL')));
  const there = base === undefined ? undefined : measureBase();
  const [head, before] = await Promise.allSettled([here, there]);
  if (head.status === 'rejected') throw head.reason;
  checkResults(head.value.tests);
  if (before.status === 'rejected') throw before.reason;
  return { head: head.value, before: before.value };
}

function compare(head, before) {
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
    before.commit,
    '--',
    'src',
  );
  if (!diff) {
    fail(
      'These tests passed on the base and are missing or do not pass here',
      missing.map(({ name }) => name),
      { missingTests: true },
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

// Runs the tests on each planted bug until one fails. It uses the quicker runner of lost-checks.mjs, so the same
// tests must first pass there with no bug. They must also all pass with no bug in Jest.
async function checkPlantedBugs(suite) {
  const testFiles = Map.groupBy(suite, t => t.file.replace(/^dist\/(.*)js$/, '$1ts'));
  // Most of the suite's time goes on the slow files, so they check a planted bug only if every other file passes.
  const [slow, others] = [true, false].map(want =>
    [...testFiles.keys()].filter(f => isSlow(f) === want)
  );
  for (const file of ['tests/reuse-default.test.ts', 'tests/reuse-wrapped.test.ts']) {
    if (!slow.includes(file)) throw Error(`no test ran from ${file}`);
  }
  const broken = [];

  // Some tests read files from the repository. The copy has no .git, because it holds the files in `unread` too.
  const copy = join(temp, 'copy');
  const docs = join(temp, 'dev_docs');
  mkdirSync(copy);
  cpSync('dev_docs', docs, { recursive: true, filter: path => !unread.test(path) });
  for (const entry of readdirSync(root)) {
    if (!['.git', 'dist', 'package.json'].includes(entry) && !unread.test(entry)) {
      symlinkSync(entry === 'dev_docs' ? docs : join(root, entry), join(copy, entry));
    }
  }
  cpSync(join(root, 'package.json'), join(copy, 'package.json'));
  cpSync(join(root, 'dist'), join(copy, 'dist'), { recursive: true });
  const listed = plantedBugs.flatMap(({ rule, bugs }) =>
    bugs.map(([bug, file, ...edits]) => ({ rule, bug, file, edits }))
  );
  const write = (dir, file, edits) =>
    writeFileSync(join(copy, dir, 'src', file.replace(/ts$/, 'js')), plant(file, edits));
  // This rebuilds the same files with no bug, to show that a failure with one comes from the bug.
  for (const file of new Set(listed.map(({ file }) => file))) write('dist', file, []);
  const bugs = listed.flatMap(({ rule, bug, file, edits }, i) => {
    const dir = 'bug-' + i;
    cpSync(join(copy, 'dist'), join(copy, dir), { recursive: true });
    try {
      write(dir, file, edits);
      return [{ name: `${bug} (${rule})`, bug, dir }];
    } catch (error) {
      broken.push(`${bug}: ${error.message}`);
      return [];
    }
  });

  const inJest = runTests(copy, 'no-bug').then(tests => {
    if (tests.length !== suite.length) throw Error(`ran ${tests.length} of ${suite.length} tests`);
    const names = tests.filter(t => t.status === 'failed').map(t => t.fullName).join(', ');
    if (names) throw Error(`tests fail without .git and the files in \`unread\`: ${names}`);
  }).catch(error => broken.push(`no bug: ${error.message}`));

  // Logs the first of these tests to notice each bug, and returns the bugs that none of them does.
  async function ask(asked, paths) {
    const files = paths.map(file => {
      const times = testFiles.get(file).map(t => t.duration ?? 0);
      return { file, longest: Math.max(...times), total: times.reduce((a, b) => a + b, 0) };
    }).sort((a, b) => a.total - b.total);
    const job = dir => ({ root: copy, files: files.map(file => ({ ...file, dir })) });
    const [noBug, ...outcomes] = await run(
      [job('dist'), ...asked.map(({ dir }) => ({ ...job(dir), bail: true }))],
      (_, first, second) => ({ unknown: `it stopped at "${first}" and then at "${second}"` }),
    );
    const { results } = noBug;
    if (!results) {
      const why = noBug.unknown ?? `it stopped at "${noBug.stopped}"`;
      broken.push(`no bug, in the runner of lost-checks: ${why}`);
      return [];
    }
    const passed = tests => tests.filter(t => t.status === 'passed');
    const differs = files.find(({ file }, i) => {
      const names = passed(results[i].tests).map(t => t.name).sort();
      const expected = passed(testFiles.get(file)).map(t => t.fullName).sort();
      return results[i].error !== undefined || !isDeepStrictEqual(names, expected);
    });
    if (differs) {
      const { error, tests } = results.find(r => r.file === differs.file);
      const why = error ?? tests.find(t => t.status === 'failed')?.reason ?? 'other tests ran';
      broken.push(
        `no bug, in the runner of lost-checks: ${differs.file} does not do as in Jest: ${why}`,
      );
      return [];
    }
    const tests = new Map(results.map(result => [result.file, result.tests]));
    return asked.filter(({ bug }, i) => {
      const { by, problem } = judge(outcomes[i], tests);
      if (problem) broken.push(`${bug}: ${problem}`);
      if (by) console.log(`${bug} | ${by}`);
      return !by && !problem;
    });
  }
  console.log(
    `The first test to notice each planted bug. ${
      slow.join(' and ')
    } run only if no other test does:`,
  );
  const left = await ask(bugs, others);
  const unnoticed = left.length ? await ask(left, slow) : [];
  await inJest;
  fail('No test notices these planted bugs', unnoticed.map(({ name }) => name));
  fail('These planted bugs could not be checked', broken);
  console.log(`Planted ${listed.length} bugs.`);
  return broken.length === 0;
}

// Which test noticed a bug, or what kept the run from telling. It is neither if every test passed.
function judge({ results, stopped, unknown }, tests) {
  if (unknown) return { problem: unknown };
  // It stopped here twice, the second time by itself.
  if (stopped) {
    const [file, place] = stopped.split(' ');
    const test = tests.get(file)?.[place];
    return test
      ? { by: `${file}: ${test.name} (never ends, or crashes)` }
      : { problem: `it stopped outside the tests: ${stopped}` };
  }
  for (const { file, error, count, failed } of results) {
    if (failed === undefined && error !== undefined) {
      return { problem: `a test file failed outside its tests: ${file}: ${error}` };
    }
    const expected = tests.get(file).length;
    if (count !== expected) return { problem: `${file} has ${count} of ${expected} tests` };
    if (failed !== undefined) return { by: `${file}: ${tests.get(file)[failed].name}` };
  }
  return {};
}

try {
  checkPromises();
  const skipped = allowSkip && base !== undefined && onlyUnread();
  if (skipped) {
    finished = true;
    console.log(
      `Nothing else to check. The tests read none of the changed files:\n  - ${
        skipped.join('\n  - ')
      }`,
    );
  } else {
    const { head, before } = await measureBoth();
    if (before) compare(head, before);
    // A failing suite would seem to notice every bug.
    const passes = head.tests.every(t => t.status !== 'failed');
    if (passes) {
      const checkedBugs = await checkPlantedBugs(head.tests);
      finished = base !== undefined && checkedBugs;
    }
  }
} finally {
  stop();
  if (out !== undefined) {
    const commit = process.env.PR_HEAD_SHA || git('rev-parse', 'HEAD').trim();
    const baseBranch = process.env.GITHUB_BASE_REF || undefined;
    const failures = problems.filter(problem => !problem.missingTests).map(problem => problem.rule);
    const result = { commit, baseBranch, finished, missing, failures };
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  }
  rmSync(temp, { recursive: true, force: true });
}
if (problems.length) {
  const details = problems.map(({ rule, lines }) =>
    [rule + ':', ...lines.map(line => '  - ' + line)].join('\n')
  );
  console.error('\nTest integrity failed.\n\n' + details.join('\n\n'));
  process.exitCode = 1;
} else {
  console.log(base === undefined ? 'Passed, with no base to compare.' : 'Passed.');
}
