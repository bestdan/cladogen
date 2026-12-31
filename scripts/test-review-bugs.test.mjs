// Runs the bugs of a review on small libraries, each with a pull request that changes its tests.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { changedTests, readVersions } from './lost-checks-versions.mjs';
import { runBugs } from './test-review-bugs.mjs';

const temp = mkdtempSync(join(tmpdir(), 'test-review-bugs-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const tool = 'dev_docs/research/experiments/tool.ts';
const library = {
  'src/index.ts': [
    'export function pay(price: number, share: number) {',
    "  if (share > 1) throw Error('excessive');",
    '  return price * (1 - share);',
    '}',
    '',
  ].join('\n'),
  [tool]: 'export const middle = (list: number[]) => list.sort()[1];\n',
};
const imports = [
  "import { expect, it } from '@jest/globals';",
  "import { middle } from '../dev_docs/research/experiments/tool';",
  "import { pay } from '../src';",
  '',
].join('\n');
const test = (name, body) => `it('${name}', () => { ${body} });\n`;
const pays = test('pays', 'expect(pay(10, 0.5)).toBe(5);');
const runsOnly = test('pays', 'expect(pay(10, 0.5)).toBeDefined();');
const refuses = test('refuses', 'expect(() => pay(10, 2)).toThrow();');
const sorts = test('sorts', 'expect(middle([3, 1, 2])).toBe(2);');
const file = 'tests/pay.test.ts';

let count = 0;
// The old files are on main and the new ones are in the pull request. A null takes a file away.
function repository(old, now) {
  const dir = join(temp, String(count++));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
    });
  const commit = files => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (content === null) rmSync(join(dir, path));
      else writeFileSync(join(dir, path), content);
    }
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '--message=change');
  };
  mkdirSync(dir);
  git('init', '--quiet', '--initial-branch=old');
  commit({ ...library, ...old });
  commit(now);
  return dir;
}
// A patch that changes one text in a file.
function change(path, content, from, to) {
  assert.equal(content.split(from).length, 2, from);
  const lines = content.trimEnd().split('\n');
  const body = lines.flatMap(line =>
    line.includes(from) ? ['-' + line, '+' + line.replace(from, () => to)] : [' ' + line]
  );
  const size = `1,${lines.length}`;
  return [`--- a/${path}`, `+++ b/${path}`, `@@ -${size} +${size} @@`, ...body, ''].join('\n');
}
const inSrc = (from, to) => change('src/index.ts', library['src/index.ts'], from, to);
const bugsOf = patches =>
  Object.entries(patches).map(([id, patch]) => ({ id, patch, reason: `Reason for ${id}.` }));
const divides = inSrc('price * (1', 'price / (1');

async function run(dir, review, patience = [10_000, 30_000]) {
  const own = mkdtempSync(join(temp, 'run-'));
  const cwd = process.cwd();
  process.chdir(dir);
  let versions;
  try {
    versions = readVersions('HEAD^', own);
  } finally {
    process.chdir(cwd);
  }
  return runBugs({
    versions,
    changed: changedTests(versions),
    temp: own,
    patience,
    review: { bugs: [], fittedTests: [], newTests: [], ...review },
  });
}
const nothing = { faults: [], unfit: [], unbroken: [], lost: [], notes: [] };

describe('the bugs of a test review', { concurrency: 4 }, () => {
  it('finds a lost check in src or in a tool, and none that a test still makes', async () => {
    const old = { [file]: imports + pays + refuses + sorts };
    const bugs = bugsOf({
      divides,
      accepts: inSrc('share > 1', 'share > 2'),
      unsorted: change(tool, library[tool], 'list.sort()', 'list'),
      harmless: inSrc('excessive', 'too much'),
    });
    const weaker = await run(repository(old, { [file]: imports + runsOnly + refuses }), { bugs });
    const lost = (name, id) =>
      `put back the check that ${file}: ${name} made. It fails with the bug ${id}, and no test `
      + `does now. Reason for ${id}.`;
    const notes = [
      `accepts: ${file}: refuses caught it, and ${file}: refuses does now`,
      'harmless: no old test that changed fails with it',
    ];
    assert.deepEqual(weaker, {
      ...nothing,
      lost: [lost('pays', 'divides'), lost('sorts', 'unsorted')],
      notes,
    });
    const back = 'tests/back.test.ts';
    const restored = await run(
      repository(old, { [file]: imports + runsOnly + refuses, [back]: imports + pays + sorts }),
      { bugs },
    );
    assert.deepEqual([restored.lost, restored.faults], [[], []]);
    assert.ok(restored.notes[0].includes(`${back}: pays does now`), restored.notes[0]);
  });

  it('asks each slow file too, before it calls a check lost', async () => {
    const halves = ['tests/reuse-default.test.ts', 'tests/reuse-wrapped.test.ts'];
    for (const half of halves) {
      const slow = Object.fromEntries(
        halves.map(f => [f, imports + (f === half ? pays : runsOnly)]),
      );
      const dir = repository(
        { [file]: imports + pays, ...slow },
        { [file]: imports + runsOnly },
      );
      const { lost, notes } = await run(dir, { bugs: bugsOf({ divides }) });
      assert.deepEqual(
        [lost, notes],
        [[], [`divides: ${file}: pays caught it, and ${half}: pays does now`]],
      );
    }
  });

  it('does not count a crash, a hang or a file that cannot load as a caught bug', async () => {
    const dir = repository({ [file]: imports + pays }, { [file]: imports + runsOnly });
    const { faults, lost } = await run(dir, {
      bugs: bugsOf({
        crashes: inSrc('return price', 'process.abort(); return price'),
        hangs: inSrc('return price', 'for (;;); return price'),
        'cannot load': inSrc('export function pay', "throw Error('no'); export function pay"),
      }),
    }, [500, 1000]);
    assert.deepEqual(lost, []);
    assert.deepEqual(faults, [
      `with the bug crashes, a run never ends, or crashes, at ${file}: pays`,
      `with the bug hangs, a run never ends, or crashes, at ${file}: pays`,
      `with the bug cannot load, ${file} fails outside its tests: no`,
    ]);
  });

  it('refuses a patch that changes anything else, before it applies any of it', async () => {
    const line = (path, name = path) => change(path, 'one\n', 'one', 'two').replace(path, name);
    const header = 'diff --git a/src/index.ts b/src/index.ts\n';
    const notAllowed = {
      'a test': change(file, imports + runsOnly, 'toBeDefined', 'toBe'),
      'shared test code': line('tests/keys.ts'),
      'data that no test reads': line('dev_docs/research/experiments/unread.txt'),
      'a script': line('scripts/a.mjs'),
      'a workflow': line('.github/workflows/a.yml'),
      'a package': line('package.json'),
      'a file outside': line('../outside.txt'),
      'a file outside, from src': line('src/../../outside.txt'),
      'a script, from src': line('src/../scripts/a.mjs'),
      'a script, after a change to src': divides + line('scripts/a.mjs'),
      'a file behind a link': line('src/link/outside.txt'),
      'a link': line('src/linked.ts'),
    };
    const moreThanLines = {
      'a new link':
        'diff --git a/src/new b/src/new\nnew file mode 120000\n--- /dev/null\n+++ b/src/new\n'
        + '@@ -0,0 +1 @@\n+../..\n\\ No newline at end of file\n',
      'a new name': 'diff --git a/src/index.ts b/scripts/b.ts\nsimilarity index 100%\n'
        + 'rename from src/index.ts\nrename to scripts/b.ts\n',
      'a new mode': `${header}old mode 100644\nnew mode 100755\n`,
      'a file that it removes':
        `${header}deleted file mode 100644\n--- a/src/index.ts\n+++ /dev/null\n@@ -1,4 +0,0 @@\n`
        + library['src/index.ts'].trimEnd().split('\n').map(l => `-${l}\n`).join(''),
    };
    const broken = {
      'text that is not there': change('src/index.ts', 'other\n', 'other', 'more'),
      'no patch': 'Change the price.',
    };
    const refused = [
      ...Object.entries(notAllowed).map(entry => [/ may not change \S+$/, ...entry]),
      ...Object.entries(moreThanLines).map(entry => [/ may only change lines in files/, ...entry]),
      ...Object.entries(broken).map(entry => [/ does not apply: /, ...entry]),
    ];
    const others = ['tests/keys.ts', 'scripts/a.mjs', '.github/workflows/a.yml', 'package.json'];
    writeFileSync(join(temp, 'outside.txt'), 'one\n');
    const dir = repository(
      {
        [file]: imports + pays,
        'dev_docs/research/experiments/unread.txt': 'one\n',
        ...Object.fromEntries(others.map(path => [path, 'one\n'])),
      },
      { [file]: imports + runsOnly },
    );
    symlinkSync('../..', join(dir, 'src/link'));
    symlinkSync('../../outside.txt', join(dir, 'src/linked.ts'));
    const bugs = bugsOf(Object.fromEntries(refused.map(([, id, patch]) => [id, patch])));
    const { faults, ...rest } = await run(dir, { bugs });
    assert.deepEqual({ ...rest, faults: [] }, nothing);
    assert.equal(faults.length, refused.length);
    refused.forEach(([reason, id], i) => {
      assert.ok(faults[i].startsWith(`the bug ${id} may`) || broken[id], faults[i]);
      assert.match(faults[i], reason);
    });
    assert.equal(readFileSync(join(temp, 'outside.txt'), 'utf8'), 'one\n');
  });

  // The pull request gives `pay` another name, so the old tests cannot load.
  const renamed = {
    'src/index.ts': library['src/index.ts'].replace('pay', 'charge'),
    [file]: imports.replace('pay', 'charge') + runsOnly.replace('pay(', 'charge('),
  };
  const oldTests = `${imports}import { half } from './keys';\n${
    test('pays', 'expect(pay(10, half)).toBe(5);')
  }${test('refuses', 'expect(() => pay(10, 2)).toThrow();')}`;
  const shared = { [file]: oldTests, 'tests/keys.ts': 'export const half = 0.5;\n' };
  const fitted = (more = text => text) => {
    const before = oldTests.trimEnd().split('\n');
    const now = more(oldTests.replace('{ pay }', '{ charge as pay }')).trimEnd().split('\n');
    return [
      `--- a/${file}`,
      `+++ b/${file}`,
      `@@ -1,${before.length} +1,${now.length} @@`,
      ...before.map(line => '-' + line),
      ...now.map(line => '+' + line),
      '',
    ].join('\n');
  };
  const divided = change('src/index.ts', renamed['src/index.ts'], 'price * (1', 'price / (1');

  it('shows a loss with a fitted old test, in its own copy of the old tests', async () => {
    const dir = repository(shared, { ...renamed, 'tests/keys.ts': 'export const half = 1;\n' });
    const bugs = bugsOf({ divided });
    const alone = await run(dir, { bugs });
    assert.deepEqual(alone, {
      ...nothing,
      notes: [
        `divided: no old test that changed fails with it. But not every test in ${file} passes here `
        + 'with no bug, so one may need fitting',
      ],
    });
    const fits = await run(dir, {
      bugs,
      fittedTests: [{ file, names: ['pays'], patch: fitted() }],
    });
    assert.deepEqual([fits.faults, fits.unfit], [[], []]);
    assert.match(fits.lost.join(), /^put back the check that tests\/pay\.test\.ts: pays made/);
  });

  it('fails a fitted test that does not pass with no bug, or changes anything else', async () => {
    const dir = repository(shared, renamed);
    const patches = {
      wrong: fitted(text => text.replace('toBe(5)', 'toBe(6)')),
      src: fitted() + divided,
      other: change('tests/other.test.ts', 'one\n', 'one', 'two'),
    };
    const { unfit, faults, lost } = await run(dir, {
      bugs: bugsOf({ divided }),
      fittedTests: [
        { file, names: ['pays', 'refuses'], patch: patches.wrong },
        { file, names: ['pays'], patch: patches.src },
        { file, names: ['pays'], patch: patches.other },
        { file, names: ['made up'], patch: fitted() },
      ],
    });
    assert.equal(unfit.length, 1);
    assert.match(unfit[0], /^tests\/pay\.test\.ts: pays: .*toBe/);
    assert.deepEqual(faults, [
      `the fitted version of ${file} may not change src/index.ts`,
      `the fitted version of ${file} may not change tests/other.test.ts`,
      `there is no old test ${file}: made up`,
    ]);
    assert.deepEqual(lost, []);
  });

  it('gives the old tests a changed tool as it is now, with their own data', async () => {
    const list = 'dev_docs/research/experiments/list.ts';
    const tests = (sorted, last) =>
      "import { expect, it } from '@jest/globals';\n"
      + "import { last, middle } from '../dev_docs/research/experiments/tool';\n"
      + "import { list } from '../dev_docs/research/experiments/list';\n"
      // This is first, because the old `middle` sorts the list that it gets.
      + test('ends', `expect(last(list)).toBe(${last});`)
      + test('sorts', `expect(middle(list)).${sorted};`);
    const now = 'const byValue = (a: number, b: number) => a - b;\n'
      + 'export const middle = (list: number[]) => [...list].sort(byValue)[1];\n'
      + 'export const last = (list: number[]) => list.length;\n';
    const dir = repository({
      [tool]: library[tool] + 'export const last = (list: number[]) => list[list.length - 1];\n',
      [list]: 'export const list = [3, 1, 2];\n',
      [file]: tests('toBe(2)', 2),
    }, {
      [tool]: now,
      [list]: 'export const list = [1, 2, 3];\n',
      [file]: tests('toBeDefined()', 3),
    });
    const { lost, faults, notes } = await run(dir, {
      bugs: bugsOf({
        unsorted: change(tool, now, '.sort(byValue)', ''),
        // The pull request itself breaks what the old "ends" expects, so that is no loss.
        harmless: change(tool, now, 'a - b', 'a - b + 0'),
      }),
    });
    assert.deepEqual(faults, []);
    assert.equal(lost.length, 1);
    assert.match(lost[0], /tests\/pay\.test\.ts: sorts made\. It fails with the bug unsorted/);
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^harmless: no old test that changed fails with it/);
  });

  it('needs the bug given for a new test to break each test with that name', async () => {
    const dir = repository(
      { [file]: imports + refuses },
      {
        [file]: imports + refuses + pays + test('pays', 'expect(pay(4, 0)).toBe(4);')
          + test('costs', 'expect(pay(4, 0)).toBe(4);'),
      },
    );
    const given = (name, ...ids) => ids.map(bug => ({ file, name, bug }));
    const bugs = bugsOf({
      divides, // With no share, this gives the same price.
      free: inSrc('return price', 'return 0 * price'),
      // A bug sees nothing of the environment. If it did, this would break the test.
      leaks: inSrc('return price', "return process.env['HOME'] ? NaN : price"),
    });
    const newTests = [...given('pays', 'divides'), ...given('costs', 'leaks')];
    const some = await run(dir, { bugs, newTests: [...newTests, ...given('gone', 'free')] });
    assert.deepEqual([some.faults, some.lost], [[], []]);
    assert.deepEqual(some.unbroken, [
      `no test ${file}: gone passes here with no bug`,
      `${file}: pays passes with divides`,
      `${file}: costs passes with leaks`,
    ]);
    const both = await run(dir, { bugs, newTests: given('pays', 'divides', 'free') });
    assert.deepEqual([both.unbroken, both.faults], [[], []]);
    // A bug that breaks neither is wrong, even though the others break both.
    const more = await run(dir, {
      bugs: [
        ...bugs,
        ...bugsOf({
          harmless: inSrc('excessive', 'too much'),
          crashes: inSrc('return price', 'process.abort(); return price'),
        }),
      ],
      newTests: given('pays', 'divides', 'free', 'harmless', 'crashes'),
    });
    assert.deepEqual(more.unbroken, [`${file}: pays passes with harmless`]);
    assert.deepEqual(more.faults, [
      `with the bug crashes, a run never ends, or crashes, at ${file}: pays`,
    ]);
  });
});
