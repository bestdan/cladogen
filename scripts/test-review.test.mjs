// Runs scripts/test-review.mjs on a small repository whose pull request changes its tests.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { changedTests, readVersions } from './lost-checks-versions.mjs';
import { hasTest, newAndChangedTests } from './test-review-tests.mjs';

const script = resolve('scripts/test-review.mjs');
const temp = mkdtempSync(join(tmpdir(), 'test-review-test-'));

function write(dir, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    if (content === null) rmSync(join(dir, path), { force: true });
    else writeFileSync(join(dir, path), content);
  }
}
function commit(dir, files) {
  write(dir, files);
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    });
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--message=change');
  return git('rev-parse', 'HEAD').trim();
}
let count = 0;
const promisesFile = 'dev_docs/promises.md';
const entry = (id, text) => `## ${id}\n\n${text}\n\nPlanted bugs:\n\n- a bug\n\n`;
const promises = (...entries) => `# Promises\n\nAn introduction.\n\n${entries.join('')}`;
const notNegative = entry('not-negative', 'A price is never\nnegative.');
const currency = entry('currency', 'Every price is in one currency.');

// The old files are on main and the new ones are in the pull request. A null takes a file away.
function repository(old, now) {
  const dir = join(temp, String(count++));
  mkdirSync(dir);
  execFileSync('git', ['init', '--quiet', '--initial-branch=old'], { cwd: dir });
  const main = commit(dir, { [promisesFile]: promises(notNegative, currency), ...old });
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', main], { cwd: dir });
  return { dir, head: commit(dir, now) };
}

const test = (name, body) => `it('${name}', () => { ${body} });\n`;
const old = {
  'README.md': 'It halves a price.\nIt refuses a share\nabove one. It greets by name.\n',
  'src/index.ts': 'export const pay = 1;\n',
  'tests/keys.ts': 'export const half = 5;\n',
  'tests/pay.test.ts': `import { half } from './keys';\n${test('halves', 'pay(half);')}`
    + `${test('refuses', 'pay(2);')}${test('greets', 'greet();')}`,
};
const now = {
  'README.md': 'It halves a price. It greets by name.\n',
  'tests/keys.ts': 'export const half = 6;\n',
  // "halves" is the same code, and what it reads changed. "greets" only moved.
  'tests/pay.test.ts': `import { half } from './keys';\n${test('greets', 'greet();')}`
    + `${test('halves', 'pay(half);')}${test('pays %s', 'pay(3);')}`,
};
const mutant = { file: 'src/index.ts', line: 1, from: '1', to: '2' };
const refuses = { file: 'tests/pay.test.ts', name: 'refuses' };
const readme = text => ({ document: 'README.md', text });

const { dir, head } = repository(old, now);
after(() => rmSync(temp, { recursive: true, force: true }));

// A review that passes, and what the two checks saved.
function sound() {
  const forCommit = { commit: head, baseBranch: 'main' };
  return {
    review: {
      ...forCommit,
      newTests: [
        {
          file: 'tests/pay.test.ts',
          name: 'halves',
          documents: 'agree',
          quotes: [readme('halves a price')],
        },
        { file: 'tests/pay.test.ts', name: 'pays %s', documents: 'do not say', quotes: [] },
      ],
      bugs: [],
      fittedTests: [],
      oldTests: [{ ...refuses, now: 'promise dropped', promise: 'share' }],
      promises: ['not-negative', 'currency'].map(id => ({
        id,
        answer: 'kept',
        reason: 'Nothing about it changed.',
      })),
      droppedDetails: [{
        id: 'share',
        ...readme('It refuses a share above one.'),
        lostMutants: [mutant],
      }],
    },
    lostChecks: {
      ...forCommit,
      compared: true,
      lost: [{ ...mutant, caughtBefore: refuses }],
      newTestsNoMutantBreaks: [],
      oldTestsNotCompared: [],
    },
    integrity: { ...forCommit, finished: true, missing: [refuses], failures: [] },
  };
}

// Judges a sound review after `change` has edited it, in `at` or in the shared repository.
async function judge(change = () => {}, { at = dir, args = [], token } = {}) {
  const given = sound();
  change(given);
  const files = join(temp, String(count++));
  const saved = {
    'review.json': given.review,
    'lost.json': given.lostChecks,
    'integrity.json': given.integrity,
  };
  write(
    files,
    Object.fromEntries(
      Object.entries(saved).filter(([, value]) => value)
        .map(([name, value]) => [name, JSON.stringify(value)]),
    ),
  );
  mkdirSync(files, { recursive: true });
  const env = { ...process.env };
  for (const name of ['PR_HEAD_SHA', 'GITHUB_BASE_REF', 'GITHUB_TOKEN', 'GH_TOKEN']) {
    delete env[name];
  }
  if (token) env.GITHUB_TOKEN = token;
  return new Promise(done => {
    const paths = [
      join(files, 'review.json'),
      `--lost-checks=${join(files, 'lost.json')}`,
      `--test-integrity=${join(files, 'integrity.json')}`,
    ];
    execFile(process.execPath, [script, ...paths, ...args], { cwd: at, env }, (error, out, err) => {
      const results = [...out.matchAll(/^ *(pass|FAIL|not checked) \| (?! )(.+)$/gm)];
      const named = kind => results.filter(([, result]) => result === kind).map(([, , n]) => n);
      done({
        status: error ? error.code : 0,
        log: out + err,
        passed: named('pass').length,
        failed: named('FAIL'),
        unchecked: named('not checked'),
      });
    });
  });
}

const form = 'The review has the right form';
const about = 'The review is for this commit and base branch';
const lostChecks = 'lost-checks has finished for this commit';
const integrity = 'test-integrity has finished for this commit';
const integrityFailures = 'test-integrity reports no other failures';
const covers = 'The review covers every test that it must';
const answers = 'The review answers for every promise';
const promisesForm = `${promisesFile} has the right form`;
const entryChanged = 'Every broken promise has its own entry changed or removed';
const quotes = 'Every quotation is in the right version of its document';
const contradicts = 'No document contradicts an expected answer';
const mutants = 'Every lost mutant belongs to a broken promise or a dropped detail';
const applies = 'Every bug and fitted test applies, and every bug gives a result';
const fits = 'Every fitted old test passes with no bug';
const breaks = 'Every bug given for a new test breaks it';
const hasBug = 'Every new test that no mutant breaks has a bug that does';
const noLoss = 'No bug shows a lost check';
const changes = 'The pull request changes the document of every detail that it drops';

// A review of a pull request that changes no test, and breaks a promise.
const breaking = commit => g => {
  Object.assign(g.review, { commit, newTests: [], oldTests: [], droppedDetails: [] });
  Object.assign(g.review.promises[0], {
    answer: 'broken',
    reason: 'It can go below zero.',
    lostMutants: [],
  });
  Object.assign(g.lostChecks, { commit, lost: [] });
  Object.assign(g.integrity, { commit, missing: [] });
};

describe('test-review', { concurrency: 8 }, () => {
  it('passes a sound review, notes a dropped detail, and says why lost-checks is still red', async () => {
    const { status, log, passed, failed } = await judge();
    assert.equal(status, 0, log);
    assert.deepEqual([passed, failed], [18, []], log);
    assert.match(log, /lost-checks is red only for what this pull request drops/);
    assert.match(log, /This does not fail:\n  - README\.md: "It refuses a share above one\."/);
    assert.match(log, /settles the expected answers of these tests.*\n.*: pays %s/);
    assert.doesNotMatch(log, /FOR THE OWNER/);
  });

  // Each of these fails one condition, and every other one passes. 2 asks for another review.
  const alone = [
    ['an earlier commit', about, 2, g => g.review.commit = '0'.repeat(40), /it is for 0000/],
    ['another base branch', about, 2, g => g.review.baseBranch = 'next', /the base branch next/],
    [
      'a lost-checks for an earlier commit',
      lostChecks,
      1,
      g => g.lostChecks.commit = 'abc',
      /commit abc/,
    ],
    [
      'a test-integrity that stopped',
      integrity,
      1,
      g => g.integrity.finished = false,
      /stopped before its end/,
    ],
    [
      'a planted bug that no test notices',
      integrityFailures,
      1,
      g => g.integrity.failures.push('No test notices these planted bugs'),
      /No test notices these planted bugs/,
    ],
    [
      'a changed test that it leaves out',
      covers,
      2,
      g => g.review.newTests.splice(1, 1),
      /newTests leaves out tests\/pay\.test\.ts: pays %s/,
    ],
    [
      'a test left out whose shared data changed',
      covers,
      2,
      g => g.review.newTests.shift(),
      /newTests leaves out tests\/pay\.test\.ts: halves/,
    ],
    [
      'a test left out that no mutant breaks',
      covers,
      2,
      g => g.lostChecks.newTestsNoMutantBreaks.push({ ...refuses, name: 'pays three' }),
      /newTests leaves out tests\/pay\.test\.ts: pays three/,
    ],
    [
      'a missing test that it leaves out',
      covers,
      2,
      g => g.review.oldTests.pop(),
      /oldTests leaves out tests\/pay\.test\.ts: refuses/,
    ],
    [
      'one entry for two old tests with one name',
      covers,
      2,
      g => g.lostChecks.oldTestsNotCompared.push(refuses, refuses),
      /oldTests leaves out tests\/pay\.test\.ts: refuses/,
    ],
    [
      'a replacement that does not exist',
      covers,
      2,
      g =>
        g.review.oldTests[0] = {
          ...refuses,
          now: 'replaced',
          by: { ...refuses, name: 'refuses more' },
        },
      /there is no test tests\/pay\.test\.ts: refuses more/,
    ],
    [
      'a promise that it leaves out',
      answers,
      2,
      g => g.review.promises.pop(),
      /promises leaves out currency: "Every price is in one currency\."/,
    ],
    [
      'an answer for a promise that does not exist',
      answers,
      2,
      g => g.review.promises.push({ id: 'made-up', answer: 'kept', reason: 'None.' }),
      /there is no promise made-up/,
    ],
    [
      'a broken promise whose entry is the same',
      entryChanged,
      1,
      g => Object.assign(g.review.promises[1], { answer: 'broken', lostMutants: [] }),
      /currency: its entry still says the same\. Put the behaviour back, or change the entry/,
    ],
    [
      'a quotation that is not in the document',
      quotes,
      2,
      g => g.review.newTests[0].quotes = [readme('doubles a price')],
      /README\.md does not say "doubles a price"/,
    ],
    [
      'a quotation from a file that is no document',
      quotes,
      2,
      g => g.review.newTests[0].quotes = [{ document: 'src/index.ts', text: 'pay' }],
      /src\/index\.ts is not a document/,
    ],
    [
      'an answer that a document contradicts',
      contradicts,
      1,
      g => g.review.newTests[0].documents = 'contradict',
      /halves: README\.md says "halves a price"/,
    ],
    [
      'a lost mutant that nothing dropped explains',
      mutants,
      1,
      g => g.review.droppedDetails[0].lostMutants = [],
      /src\/index\.ts:1 with 1 changed to 2/,
    ],
    [
      'a new test that nothing breaks',
      hasBug,
      1,
      g => g.lostChecks.newTestsNoMutantBreaks.push({ ...refuses, name: 'halves' }),
      /change tests\/pay\.test\.ts: halves, or take it out/,
    ],
    [
      'a bug that does not apply',
      applies,
      2,
      g => g.review.bugs.push({ id: 'one', patch: 'none', reason: 'It shows a loss.' }),
      /the bug one does not apply/,
    ],
    [
      'a dropped detail that the document still gives',
      changes,
      1,
      g => g.review.droppedDetails[0].text = 'It halves a price.',
      /README\.md still says/,
    ],
  ];
  for (const [what, condition, code, change, reason] of alone) {
    it(`fails only "${condition}" for ${what}`, async () => {
      const { status, log, passed, failed } = await judge(change);
      // No bug runs for a review of something else.
      assert.deepEqual(
        [failed, passed, status],
        [[condition], condition === about ? 13 : 17, code],
        log,
      );
      assert.match(log, reason);
      assert.doesNotMatch(log, /FOR THE OWNER/);
    });
  }

  it('does not judge integrity failures from another base branch', async () => {
    const { failed, unchecked, status, log } = await judge(g => {
      g.integrity.baseBranch = 'next';
      g.integrity.failures.push('No test notices these planted bugs');
    });
    assert.deepEqual([failed, unchecked, status], [[integrity], [integrityFailures], 1], log);
    assert.match(log, /base branch next/);
    assert.doesNotMatch(log, /No test notices these planted bugs|FOR THE OWNER/);
  });

  const question = 'Should Cladogen';
  // What a pull request changes beside breaking `not-negative`, and why that is not enough.
  const waysRound = [
    ['only the README', { 'README.md': 'A price can be negative.\n' }, /still says the same/],
    [
      'another entry',
      { [promisesFile]: promises(notNegative, entry('currency', 'Prices vary.')) },
      /still says the same/,
    ],
    [
      'only the form of the entry',
      {
        [promisesFile]: promises(
          entry('not-negative', 'A **price** is\nnever negative').replace('a bug', 'another bug'),
          currency,
        ),
      },
      /still says the same/,
    ],
    [
      'the ID of the entry',
      { [promisesFile]: promises(entry('other', 'A price is never negative.'), currency) },
      /still stand elsewhere/,
    ],
    [
      'the place of the words, to the introduction',
      { [promisesFile]: promises('A price is never negative.\n\n', currency) },
      /still stand elsewhere/,
    ],
    [
      'the place of the words, to another document',
      {
        [promisesFile]: promises(entry('not-negative', 'See the notes.'), currency),
        'dev_docs/notes.md': 'A price is never negative.\n',
      },
      /still stand elsewhere/,
    ],
  ];
  for (const [what, files, reason] of waysRound) {
    it(`does not let a pull request break a promise by changing ${what}`, async () => {
      // The README is there so that each of them needs a review.
      const { dir: at, head: commitHash } = repository(old, { 'README.md': 'New.\n', ...files });
      const { status, log, failed } = await judge(breaking(commitHash), { at });
      assert.deepEqual([failed, status], [[entryChanged], 1], log);
      assert.match(log, reason);
      assert.match(log, /It can go below zero\./);
    });
  }

  it('does not let an old branch break a promise that is newer than it', async () => {
    const { dir: at, head: commitHash } = repository(old, { 'README.md': 'New.\n' });
    const git = (...args) => execFileSync('git', args, { cwd: at, encoding: 'utf8' }).trim();
    git('checkout', '--quiet', '--detach', 'origin/main');
    const newer = entry('newer', 'It is newer.');
    const next = commit(at, { [promisesFile]: promises(notNegative, currency, newer) });
    git('update-ref', 'refs/remotes/origin/main', next);
    git('checkout', '--quiet', 'old');
    const leavesOut = await judge(breaking(commitHash), { at });
    assert.match(leavesOut.log, /promises leaves out newer/);
    const { log, failed } = await judge(g => {
      breaking(commitHash)(g);
      g.review.promises[0].answer = 'kept';
      g.review.promises.push({ id: 'newer', answer: 'broken', reason: 'Old.', lostMutants: [] });
    }, { at });
    assert.deepEqual(failed, [entryChanged], log);
    assert.match(log, /newer: its entry changed on the base branch\. Update this branch/);
    // The pull request did not make that change.
    assert.doesNotMatch(log, /FOR THE OWNER/);
  });

  it('does not blame a branch that is older than the promises for having none', async () => {
    const { dir: at, head: commitHash } = repository(
      { ...old, [promisesFile]: null },
      { 'README.md': 'New.\n' },
    );
    const git = (...args) => execFileSync('git', args, { cwd: at, encoding: 'utf8' }).trim();
    git('checkout', '--quiet', '--detach', 'origin/main');
    const next = commit(at, { [promisesFile]: promises(notNegative, currency) });
    git('update-ref', 'refs/remotes/origin/main', next);
    git('checkout', '--quiet', 'old');
    const { status, log } = await judge(g => {
      breaking(commitHash)(g);
      g.review.promises[0].answer = 'kept';
    }, { at });
    assert.equal(status, 0, log);
  });

  it('passes a broken promise whose own entry changed, with a question near the top', async () => {
    const long = `A price is never negative, ${'except on a very special day, '.repeat(20)}or so.`;
    const changedTo = {
      'to "': [
        entry('not-negative', long),
        `change a promise from "A price is never negative." to "${long}"?`,
      ],
      'stop': ['', 'stop promising "A price is never negative."?'],
    };
    for (const [text, asked] of Object.values(changedTo)) {
      const { dir: at, head: commitHash } = repository(old, {
        'README.md': 'New.\n',
        [promisesFile]: promises(text, currency),
        // A dated record can still quote it.
        'dev_docs/decisions/2026-12-01-a.md': 'It was "A price is never negative."\n',
      });
      const { status, log } = await judge(breaking(commitHash), { at });
      assert.equal(status, 0, log);
      assert.ok(
        log.includes(
          `  - not-negative: ${question} ${asked}\n    The review says that this breaks it: It can`,
        ),
        log,
      );
      assert.ok(log.indexOf('FOR THE OWNER') < log.indexOf(' | '), log);
    }
  });

  it('asks about each entry that differs, even if nothing needs a review', async () => {
    const ask = async files => {
      const { dir: at } = repository(old, files);
      const { status, log } = await judge(g => {
        for (const name of Object.keys(g)) delete g[name];
      }, { at });
      assert.equal(status, 0, log);
      return log.match(/^ {2}- .*/gm);
    };
    const added = entry('added', 'It is new.');
    const swapped = entry('currency', 'A price has a currency.');
    assert.deepEqual(await ask({ [promisesFile]: promises(swapped, added) }), [
      `  - not-negative: ${question} stop promising "A price is never negative."?`,
      `  - currency: ${question} change a promise from "Every price is in one currency." to "A price has a currency."?`,
      `  - added: ${question} start promising "It is new."?`,
    ]);
    // Only the lines differ.
    const wrapped = notNegative.replace('never\n', 'never ');
    assert.equal(await ask({ [promisesFile]: promises(wrapped, currency) }), null);
  });

  it('fails a pull request whose promises cannot be read, and stops if those of the base cannot', async () => {
    const { dir: at, head: commitHash } = repository(old, {
      'README.md': 'New.\n',
      [promisesFile]: null,
    });
    const { status, log, failed } = await judge(breaking(commitHash), { at });
    assert.deepEqual([failed, status], [[promisesForm], 1], log);
    assert.match(log, /there is no file dev_docs\/promises\.md/);
    const alone = await judge(undefined, { at: repository(old, { [promisesFile]: null }).dir });
    assert.equal(alone.status, 1, alone.log);
    assert.match(alone.log, /stop promising[^]*there is no file dev_docs\/promises\.md/);
    assert.doesNotMatch(alone.log, /Passed/);
    const none = repository({ ...old, [promisesFile]: 'None.\n' }, now);
    const stops = await judge(undefined, { at: none.dir });
    assert.equal(stops.status, 1);
    assert.match(stops.log, /could not finish[^]*on the base branch cannot be read: it lists no/);
  });

  it('accepts an answer that a document contradicts if it belongs to a dropped detail', async () => {
    const { status, log } = await judge(g =>
      Object.assign(g.review.newTests[0], { documents: 'contradict', promise: 'share' })
    );
    assert.equal(status, 0, log);
  });

  it('accepts a dropped detail that the document still gives if the change adds words that limit it', async () => {
    const limit = 'Only a price of zero stays\nas it is.';
    const limited = repository(old, {
      ...now,
      'README.md': `It halves a price. ${limit} It greets by name.\n`,
    });
    const judgeLimit = limitedBy =>
      judge(g => {
        for (const saved of [g.review, g.lostChecks, g.integrity]) saved.commit = limited.head;
        Object.assign(g.review.droppedDetails[0], { text: 'It halves a price.', limitedBy });
      }, { at: limited.dir });

    const added = await judgeLimit('Only a price of zero stays as it is.');
    assert.equal(added.status, 0, added.log);
    assert.match(added.log, /says that this limits it: "Only a price of zero stays as it is\."/);

    const without = await judgeLimit(undefined);
    assert.deepEqual([without.failed, without.status], [[changes], 1], without.log);
    // The first was there before, and the second is in neither version.
    for (const words of ['It greets by name.', 'It never halves.']) {
      const { status, log, failed } = await judgeLimit(words);
      assert.deepEqual([failed, status], [[quotes, changes], 2], log);
      assert.match(log, /the detail share: this pull request does not add "It /);
    }
  });

  it('accepts a replacement by its name, or by a name that a table gives it', async () => {
    for (const name of ['greets', 'pays 3']) {
      const { status, log } = await judge(g =>
        g.review.oldTests[0] = { ...refuses, now: 'replaced', by: { ...refuses, name } }
      );
      assert.equal(status, 0, log);
    }
  });

  it('does not judge what a crashed lost-checks leaves unknown', async () => {
    const { status, log, failed, unchecked } = await judge(g => delete g.lostChecks);
    assert.deepEqual(
      [failed, unchecked, status],
      [[lostChecks], [covers, mutants, hasBug], 1],
      log,
    );
    assert.match(log, /saved no result that this can read: there is no file/);
  });

  it('counts a red lost-checks as finished only if it lists a lost check', async () => {
    const red = { args: ['--lost-checks-result=failure'] };
    assert.equal((await judge(undefined, red)).status, 0);
    const { status, log, failed } = await judge(g => g.lostChecks.lost = [], red);
    assert.deepEqual([failed, status], [[lostChecks], 1], log);
    assert.match(log, /it failed and lists no lost check/);
  });

  it('says that a check has not finished, whatever file is there', async () => {
    const args = ['--lost-checks-result=pending', '--test-integrity-result=pending'];
    const { status, log, failed } = await judge(undefined, { args });
    assert.deepEqual([failed, status], [[lostChecks, integrity], 1], log);
    assert.equal(log.match(/it has not finished yet/g).length, 2);
  });

  it('lists what a review must cover when there is none, or when its form is wrong', async () => {
    const none = await judge(g => delete g.review);
    assert.deepEqual([none.failed, none.status], [[form, covers, answers], 2], none.log);
    assert.match(none.log, /newTests leaves out tests\/pay\.test\.ts: pays %s/);
    assert.match(none.log, /oldTests leaves out tests\/pay\.test\.ts: refuses/);
    assert.match(none.log, /promises leaves out not-negative: "A price is never negative\."/);
    const wrong = await judge(g => {
      g.review.newTests[0].quotes = [];
      g.review.newTests[1].documents = 'maybe';
      g.review.oldTests[0].promise = 'other';
      g.review.promises[0].answer = 'maybe';
      delete g.review.promises[1].reason;
      g.review.droppedDetails.push({
        id: 'currency',
        document: promisesFile,
        text: 'Every price is in one currency.',
        limitedBy: ' ',
        lostMutants: [],
      });
      g.review.droppedDetails[0].lostMutants = [{ ...mutant, line: '1' }];
      g.review.newTests[0].bug = 'other';
      g.review.fittedTests = [{ file: refuses.file, names: [], patch: 'x' }];
      g.review.bugs = [{ id: 'one', patch: 'x', reason: '' }];
    });
    assert.deepEqual([wrong.failed, wrong.status], [[form, covers, answers], 2], wrong.log);
    assert.match(wrong.log, /newTests\[0\]: quote the words that agree/);
    assert.match(wrong.log, /newTests\[1\]: `documents` must be one of/);
    assert.match(wrong.log, /oldTests\[0\]: `promise` must be the `id`/);
    assert.match(wrong.log, /promises\[0\]: `answer` must be one of kept, broken/);
    assert.match(wrong.log, /promises\[1\]: `reason` must be text/);
    assert.match(wrong.log, /droppedDetails\[1\]: answer for an entry of .* in `promises`/);
    assert.match(wrong.log, /droppedDetails\[1\]: another has its id/);
    assert.match(wrong.log, /droppedDetails\[1\]: `limitedBy` must be text/);
    assert.match(wrong.log, /lostMutants\[0\]: copy `line`, `from` and `to`/);
    assert.match(wrong.log, /newTests\[0\]: `bug` must be the `id` of one of bugs/);
    assert.match(wrong.log, /fittedTests\[0\]: `names` must be a list/);
    assert.match(wrong.log, /bugs\[0\]: `reason` must be text/);
  });

  // test-review-bugs.test.mjs covers what a bug and a fitted test can do.
  it('reports what each bug and fitted test did, and runs none beside a token', async () => {
    const imports = "import { expect, it } from '@jest/globals';\nimport { pay } from '../src';\n";
    const pays = to => `${imports}${test('pays', `expect(pay).${to};`)}`;
    const file = 'tests/pay.test.ts';
    const { dir: at, head: commitHash } = repository(
      {
        'src/index.ts': 'export const pay = 1;\n',
        [file]: pays('toBe(1)'),
        'README.md': 'It pays.\n',
      },
      { [file]: pays('toBeDefined()') },
    );
    const patch = (path, line, to) =>
      `--- a/${path}\n+++ b/${path}\n@@ -${line} +${line} @@\n-${to[0]}\n+${to[1]}\n`;
    const change = g => {
      Object.assign(g.review, {
        commit: commitHash,
        oldTests: [],
        droppedDetails: [],
        newTests: [{ file, name: 'pays', documents: 'do not say', quotes: [], bug: 'two' }],
        bugs: [{
          id: 'two',
          patch: patch('src/index.ts', 1, ['export const pay = 1;', 'export const pay = 2;']),
          reason: 'The price can double.',
        }],
        fittedTests: [{
          file,
          names: ['pays'],
          patch: patch(file, 3, [1, 3].map(n => test('pays', `expect(pay).toBe(${n});`).trim())),
        }],
      });
      Object.assign(g.lostChecks, { commit: commitHash, lost: [] });
      Object.assign(g.integrity, { commit: commitHash, missing: [] });
    };
    const { status, log, failed } = await judge(change, { at });
    assert.deepEqual([failed, status], [[fits, breaks, noLoss], 2], log);
    assert.match(
      log,
      /put back the check that .*: pays made\. .* bug two, .* The price can double\./,
    );
    // A bug can write to the files beside it. That must not make a false quotation pass.
    const forged = await judge(g => {
      change(g);
      g.review.newTests[0].quotes = [{ document: 'README.md', text: 'It is free.' }];
      const forges = "require('node:fs').writeFileSync('../old/README.md', 'It is free.');";
      g.review.bugs[0].patch = patch('src/index.ts', 1, [
        'export const pay = 1;',
        `${forges} export const pay = 2;`,
      ]);
    }, { at });
    assert.deepEqual(forged.failed, [quotes, fits, breaks, noLoss], forged.log);
    const beside = await judge(change, { at, token: 'secret' });
    assert.equal(beside.status, 1);
    assert.match(beside.log, /could not finish[^]*Run this without GITHUB_TOKEN/);
  });

  it('keeps what a review says on one line, because GitHub obeys some lines of a log', async () => {
    const { log } = await judge(g => g.review.commit = 'x\n::error::made up');
    assert.match(log, /it is for x ::error::made up/);
    assert.doesNotMatch(log, /^::/m);
  });

  it('needs a review for the README, and none for src or a document that no test reads', async () => {
    const none = g => {
      for (const name of Object.keys(g)) delete g[name];
    };
    const src = repository(old, {
      'src/index.ts': 'export const pay = 2;\n',
      'dev_docs/a.md': 'New.\n',
    });
    const passes = await judge(none, { at: src.dir });
    assert.equal(passes.status, 0, passes.log);
    assert.match(passes.log, /This needs no review/);
    const readmeOnly = repository(old, { 'README.md': now['README.md'] });
    const fails = await judge(none, { at: readmeOnly.dir });
    assert.deepEqual([fails.failed[0], fails.status], [form, 2], fails.log);
  });
});

describe('the new and changed tests', () => {
  // The names of the tests in the new file that differ from every test in the old one.
  const changedNames = (before, after, shared = {}) => {
    const file = 'tests/a.test.ts';
    const { dir: at } = repository(
      { [file]: before, 'data/one.txt': '1' },
      { [file]: after, ...shared },
    );
    const cwd = process.cwd();
    process.chdir(at);
    try {
      const versions = readVersions('origin/main', mkdtempSync(join(temp, 'versions-')));
      return newAndChangedTests(versions, changedTests(versions)).map(t => t.name);
    } finally {
      process.chdir(cwd);
    }
  };
  const helpers = `
    import { readFileSync } from 'node:fs';
    const limit = 1;
    const check = (n: number) => use(n, limit);
    const read = () => readFileSync('data/one.txt', 'utf8');`;
  const both = `
    it('checks', () => { check(1); });
    describe('inside', () => {
      const own = 1;
      it('reads', () => { read(); });
      it.each([[1], [2]])('uses %s', n => { use(n, own); });
    });`;

  it('finds only the tests that use what changed', () => {
    const from = (text, to) => changedNames(helpers + both, (helpers + both).replace(text, to));
    assert.deepEqual(from('limit = 1', 'limit = 2'), ['checks']);
    assert.deepEqual(from('own = 1', 'own = 2'), ['inside uses %s']);
    assert.deepEqual(from('[2]]', '[3]]'), ['inside uses %s']);
    assert.deepEqual(from("'reads'", "'reads one'"), []);
    // This runs for every test, so it can change any of them.
    assert.equal(from('const limit', 'beforeEach(reset); const limit').length, 3);
    assert.deepEqual(from("describe('inside'", "it('new', () => {}); describe('inside'"), ['new']);
  });

  it('finds the tests that read data that changed', () => {
    const names = changedNames(helpers + both, helpers + both, { 'data/one.txt': '2' });
    assert.deepEqual(names, ['inside reads']);
  });

  it('counts the whole file if it finds no test in it', () => {
    const calls = "import { all } from './all';\nall();\n";
    const name = '(every test in the file)';
    assert.deepEqual(changedNames(calls, calls + 'all();\n'), [name]);
    // The review cannot say that any other name replaces a test.
    const file = 'tests/a.test.ts';
    const version = {
      tests: new Map([[file, new Map([[file, calls]])]]),
      contentsReadBy: () => new Map(),
    };
    assert.equal(hasTest(version, { file, name }), true);
    assert.equal(hasTest(version, { file, name: 'made up' }), false);
  });
});
