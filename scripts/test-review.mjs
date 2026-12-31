// Judges what a reviewing agent says about a change to the tests. It prints each condition with its own result, and
// says who can clear what is left. dev_docs/verification.md describes the review and the conditions.
//
//   node scripts/test-review.mjs <review> [--base-branch <name>] [--lost-checks <file>] [--test-integrity <file>]
//                                [--lost-checks-result <result>] [--test-integrity-result <result>]
//
// Run from the repository root, with the pull request checked out and the base branch and main fetched from origin.
// The two files are what those checks saved, and the two results are how they ended, or `pending`. It ends with 2 if the
// review must be corrected, and with 1 if the review is sound and the pull request still does not pass.
//
// It runs the bugs that the review gives, which is code from a comment. test-review-bugs.mjs says what that needs.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { changedPaths, changedTests, git, readVersions } from './lost-checks-versions.mjs';
import { ownerQuestions, promisesFile, readPromises, whyNotChanged } from './promises.mjs';

const { values: options, positionals: [reviewFile] } = parseArgs({
  allowPositionals: true,
  options: {
    'base-branch': { type: 'string', default: process.env.GITHUB_BASE_REF || 'main' },
    'lost-checks': { type: 'string', default: 'lost-checks.json' },
    'test-integrity': { type: 'string', default: 'test-integrity.json' },
    // A red check that saved no lost check did not finish, and its file cannot say so.
    'lost-checks-result': { type: 'string' },
    'test-integrity-result': { type: 'string' },
    // As for lost-checks.mjs: how long one test may take, in ms, and the same for one that has run out of time once.
    patience: { type: 'string', default: '10000,30000' },
  },
});
const baseBranch = options['base-branch'];

// The review comes from a comment, so what it says goes on one line. GitHub obeys some lines in a log.
const show = text => {
  const line = String(text).replace(/\s+/g, ' ').trim();
  return line.length > 300 ? line.slice(0, 300) + '…' : line;
};
const nameOf = ({ file, name }) => `${file}: ${name}`;
const keyOf = ({ file, name }) => JSON.stringify([file, name]);
const mutantKey = ({ file, line, from, to }) => JSON.stringify([file, line, from, to]);
const showMutant = m => `${m.file}:${m.line} with ${m.from} changed to ${m.to || '(nothing)'}`;
// Documents wrap their lines, so only the words count.
const words = text => text.replace(/\s+/g, ' ').trim();
const holds = (document, quote) => words(document).includes(words(quote));

function readJson(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return { error: error.code === 'ENOENT' ? `there is no file ${path}` : error.message };
  }
}

// ---- The review

// What is wrong with the form of the review. The other conditions rely on this.
function formProblems(review) {
  const problems = [];
  const isText = value => typeof value === 'string' && value.trim() !== '';
  const text = (item, at, ...keys) => {
    for (const key of keys) {
      if (!isText(item[key])) problems.push(`${at}: \`${key}\` must be text that is not empty`);
    }
  };
  const list = (item, at, key) => {
    if (!Array.isArray(item[key])) {
      problems.push(`${at}: \`${key}\` must be a list, which can be empty`);
      return [];
    }
    return item[key].flatMap((entry, i) => {
      if (entry && typeof entry === 'object') return [[entry, `${at}, ${key}[${i}]`]];
      problems.push(`${at}: ${key}[${i}] must be an object`);
      return [];
    });
  };
  const oneOf = (item, at, key, allowed) => {
    if (!allowed.includes(item[key])) {
      problems.push(`${at}: \`${key}\` must be one of ${allowed.join(', ')}`);
    }
  };
  if (!review || typeof review !== 'object') return ['the review must be one JSON object'];

  const top = 'the review';
  text(review, top, 'commit', 'baseBranch');
  const promises = list(review, top, 'promises');
  const details = list(review, top, 'droppedDetails');
  const ids = [...promises, ...details].map(([entry]) => entry.id);
  const dropped = [...promises.filter(([{ answer }]) => answer === 'broken'), ...details];
  const known = (item, at) => {
    if (!dropped.some(([entry]) => entry.id === item.promise)) {
      problems.push(
        `${at}: \`promise\` must be the \`id\` of a broken promise or of one of droppedDetails`,
      );
    }
  };
  const bugs = list(review, top, 'bugs');
  const bugIds = bugs.map(([bug]) => bug.id);
  for (const [bug, at] of bugs) {
    text(bug, at, 'id', 'patch', 'reason');
    if (bugIds.filter(id => id === bug.id).length > 1) problems.push(`${at}: another has its id`);
  }
  for (const [test, at] of list(review, top, 'fittedTests')) {
    text(test, at, 'file', 'patch');
    if (!Array.isArray(test.names) || !test.names.length || !test.names.every(isText)) {
      problems.push(`${at}: \`names\` must be a list of the tests that the patch fits`);
    }
  }
  for (const [promise, at] of promises) {
    text(promise, at, 'id', 'reason');
    oneOf(promise, at, 'answer', ['kept', 'broken']);
  }
  for (const [detail, at] of details) {
    text(detail, at, 'id', 'document', 'text');
    if (detail.limitedBy !== undefined) text(detail, at, 'limitedBy');
    if (detail.document === promisesFile) {
      problems.push(`${at}: answer for an entry of ${promisesFile} in \`promises\``);
    }
  }
  for (const [entry, at] of [...promises, ...details]) {
    if (ids.filter(id => id === entry.id).length > 1) problems.push(`${at}: another has its id`);
  }
  for (const [entry, at] of dropped) {
    for (const [mutant, place] of list(entry, at, 'lostMutants')) {
      text(mutant, place, 'file');
      // A mutant can change code to nothing.
      const isCopied = Number.isInteger(mutant.line) && typeof mutant.from === 'string'
        && typeof mutant.to === 'string';
      if (!isCopied) {
        problems.push(`${place}: copy \`line\`, \`from\` and \`to\` from lost-checks.json`);
      }
    }
  }
  for (const [test, at] of list(review, top, 'newTests')) {
    text(test, at, 'file', 'name');
    oneOf(test, at, 'documents', ['agree', 'contradict', 'do not say']);
    const quotes = list(test, at, 'quotes');
    for (const [quote, place] of quotes) text(quote, place, 'document', 'text');
    if (['agree', 'contradict'].includes(test.documents) && !quotes.length) {
      problems.push(`${at}: quote the words that ${test.documents}`);
    }
    if (test.promise !== undefined) known(test, at);
    if (test.bug !== undefined && !bugIds.includes(test.bug)) {
      problems.push(`${at}: \`bug\` must be the \`id\` of one of bugs`);
    }
  }
  for (const [test, at] of list(review, top, 'oldTests')) {
    text(test, at, 'file', 'name');
    oneOf(test, at, 'now', ['replaced', 'promise dropped', 'not needed']);
    if (test.now === 'replaced') {
      if (test.by && typeof test.by === 'object') text(test.by, `${at}, by`, 'file', 'name');
      else problems.push(`${at}: \`by\` must give the \`file\` and \`name\` of the new test`);
    }
    if (test.now === 'promise dropped') known(test, at);
    if (test.now === 'not needed') text(test, at, 'reason');
  }
  return problems;
}

// ---- The conditions

// Every test that is in one of the lists. Two tests can share a name, and then each needs an entry.
function needed(...lists) {
  const most = new Map();
  for (const tests of lists) {
    for (const [key, same] of Map.groupBy(tests, keyOf)) {
      if (same.length > (most.get(key)?.length ?? 0)) most.set(key, same);
    }
  }
  return [...most.values()].flat();
}
function notCovered(tests, entries, list) {
  const left = Map.groupBy(entries, keyOf);
  return tests.filter(test => !left.get(keyOf(test))?.pop())
    .map(test => `${list} leaves out ${nameOf(test)}`);
}

function unfinished(check, { value, error }, commit) {
  if (options[`${check}-result`] === 'pending') return ['it has not finished yet'];
  if (error) return [`${check} saved no result that this can read: ${error}`];
  if (value.commit !== commit) return [`its result is for commit ${value.commit}`];
  if (value.baseBranch !== baseBranch) {
    return [`its result is for the base branch ${value.baseBranch ?? '(not given)'}`];
  }
  return [];
}

function quotationProblems(review, documents) {
  const quotes = [
    ...review.newTests.flatMap(test => test.quotes.map(quote => [nameOf(test), quote])),
    ...review.droppedDetails.map(detail => [`the detail ${detail.id}`, detail]),
  ];
  return [
    ...quotes.flatMap(([where, { document, text }]) => {
      const content = documents.old(document);
      if (content === undefined) {
        return [`${where}: ${document} is not a document on the base branch`];
      }
      return holds(content, text) ? [] : [`${where}: ${document} does not say "${text}"`];
    }),
    ...review.droppedDetails.filter(d => d.limitedBy !== undefined && !isLimited(d, documents))
      .map(({ id, document, limitedBy }) =>
        `the detail ${id}: this pull request does not add "${limitedBy}" to ${document}`
      ),
  ];
}

// Whether the pull request adds the words that limit a detail. Words that were there before limited it before too, so
// they say nothing of what this drops.
const isLimited = ({ document, limitedBy }, documents) =>
  limitedBy !== undefined && holds(documents.now(document) ?? '', limitedBy)
  && !holds(documents.old(document) ?? '', limitedBy);

// The entries of dev_docs/promises.md on the base branch as it is now, where this pull request started, and in it now.
function promisesIn({ old, now }) {
  const read = ({ dir, paths }) =>
    readPromises(
      paths.includes(promisesFile) ? readFileSync(join(dir, promisesFile), 'utf8') : undefined,
    );
  // Not from where the pull request started, or an old branch could break a promise that is newer than it.
  const base = readPromises(git('show', `origin/${baseBranch}:${promisesFile}`));
  if (base.problems.length) {
    throw Error(`${promisesFile} on the base branch cannot be read: ${base.problems.join(', ')}`);
  }
  return { base, before: read(old), after: read(now) };
}

// A branch that is older than the file did not take it away.
const formOfPromises = (versions, { after }) =>
  changedPaths(versions).includes(promisesFile) ? after.problems : [];

async function judge({ versions, changed, commit, promises }) {
  const { old, now } = versions;
  const { hasTest, newAndChangedTests } = await import('./test-review-tests.mjs');
  const read = version => path =>
    path.endsWith('.md') && version.paths.includes(path)
      ? readFileSync(join(version.dir, path), 'utf8')
      : undefined;
  const documents = { old: read(old), now: read(now) };

  const file = readJson(reviewFile);
  const form = file.error ? [file.error] : formProblems(file.value);
  const review = form.length ? undefined : file.value;
  const lostChecks = readJson(options['lost-checks']);
  const integrity = readJson(options['test-integrity']);
  const { lost = [], newTestsNoMutantBreaks = [], oldTestsNotCompared = [] } = lostChecks.value
    ?? {};

  const lostChecksProblems = unfinished('lost-checks', lostChecks, commit);
  if (!lostChecksProblems.length && options['lost-checks-result'] === 'failure' && !lost.length) {
    lostChecksProblems.push('it failed and lists no lost check, so it did not finish');
  }
  const integrityProblems = unfinished('test-integrity', integrity, commit);
  let integrityFailures;
  if (!integrityProblems.length) {
    const { finished, failures } = integrity.value;
    if (!finished) {
      integrityProblems.push(
        'it stopped before its end, a test fails, or a planted bug could not be checked',
      );
    }
    if (
      Array.isArray(failures)
      && failures.every(failure => typeof failure === 'string' && failure.trim())
    ) {
      integrityFailures = failures;
    } else {
      integrityProblems.push('its result does not list its other failures');
    }
  }

  const broken = review?.promises.filter(({ answer }) => answer === 'broken') ?? [];
  const dropped = [...broken, ...review?.droppedDetails ?? []];
  const explainedMutants = new Set(dropped.flatMap(p => p.lostMutants.map(mutantKey)));
  const answered = (review?.promises ?? []).map(({ id }) => id);
  const unanswered = [
    ...[...promises.base.promises].filter(([id]) => !answered.includes(id))
      .map(([id, { text }]) => `promises leaves out ${id}: "${text}"`),
    ...answered.filter(id => !promises.base.promises.has(id))
      .map(id => `there is no promise ${id} on the base branch`),
  ];
  // The documents that say what holds today. The others are dated records, which can quote an old promise.
  const others = now.paths.filter(path => /^(README|dev_docs\/[^/]+)\.md$/.test(path))
    .filter(path => path !== promisesFile).map(documents.now);
  const unchangedPromises = broken.filter(({ id }) => promises.base.promises.has(id))
    .flatMap(({ id, reason }) => {
      const why = whyNotChanged(id, { ...promises, others });
      return why ? [`${id}: ${why}. Put the behaviour back, or change the entry. ${reason}`] : [];
    });
  // With no review, this lists every test that one must cover.
  const { newTests, oldTests } = review ?? { newTests: [], oldTests: [] };
  const missing = integrity.value?.missing ?? [];
  const uncovered = [
    ...notCovered(
      needed(newAndChangedTests(versions, changed), newTestsNoMutantBreaks),
      newTests,
      'newTests',
    ),
    ...notCovered(needed(oldTestsNotCompared, missing), oldTests, 'oldTests'),
    ...oldTests.filter(t => t.now === 'replaced' && !hasTest(now, t.by))
      .map(t => `${nameOf(t)}: there is no test ${nameOf(t.by)} to replace it`),
  ];
  const hasLists = lostChecks.value && integrity.value;
  // Two entries can share a name. test-review-bugs.mjs then checks that each test with it fails.
  const withNoBug = newTestsNoMutantBreaks.filter(test => {
    const entries = newTests.filter(t => keyOf(t) === keyOf(test));
    return entries.length && entries.every(t => t.bug === undefined);
  });

  // A bug can change the files that these read.
  const misquoted = review && quotationProblems(review, documents);
  const stillPromised = review && review.droppedDetails
    .filter(d => holds(documents.now(d.document) ?? '', d.text) && !isLimited(d, documents))
    .map(p => `${p.document} still says "${p.text}". Put the checks back, or change it`);

  // This is last, so nothing that a bug does to a file can change what the rest found.
  let bugs;
  if (review?.commit === commit && review.baseBranch === baseBranch) {
    if (
      (review.bugs.length || review.fittedTests.length)
      && (process.env.GITHUB_TOKEN || process.env.GH_TOKEN)
    ) {
      throw Error(
        'This review gives code to run, which could read a token here. Run this without GITHUB_TOKEN and GH_TOKEN.',
      );
    }
    const { runBugs } = await import('./test-review-bugs.mjs');
    const patience = options.patience.split(',').map(Number);
    bugs = await runBugs({ versions, changed, review, temp, patience });
  }

  // A condition with no list of problems could not be checked.
  const conditions = [
    { name: 'The review has the right form', who: 'reviewer', problems: form },
    {
      name: 'The review is for this commit and base branch',
      who: 'reviewer',
      problems: review && [
        ...(review.commit === commit ? [] : [`it is for ${review.commit}, and this is ${commit}`]),
        ...(review.baseBranch === baseBranch
          ? []
          : [`it is for the base branch ${review.baseBranch}, and this is ${baseBranch}`]),
      ],
    },
    {
      name: 'lost-checks has finished for this commit',
      who: 'author',
      problems: lostChecksProblems,
    },
    {
      name: 'test-integrity has finished for this commit',
      who: 'author',
      problems: integrityProblems,
    },
    {
      name: 'test-integrity reports no other failures',
      who: 'author',
      problems: integrityFailures,
    },
    {
      name: 'The review covers every test that it must',
      who: 'reviewer',
      problems: uncovered.length || hasLists ? uncovered : undefined,
    },
    {
      name: 'The review answers for every promise',
      who: 'reviewer',
      problems: unanswered,
    },
    {
      name: `${promisesFile} has the right form`,
      who: 'author',
      problems: formOfPromises(versions, promises),
    },
    {
      name: 'Every broken promise has its own entry changed or removed',
      who: 'author',
      problems: review && unchangedPromises,
    },
    {
      name: 'Every quotation is in the right version of its document',
      who: 'reviewer',
      problems: misquoted,
    },
    {
      name: 'No document contradicts an expected answer',
      who: 'author',
      problems: review && newTests.filter(t => t.documents === 'contradict' && !t.promise)
        .map(t => `${nameOf(t)}: ${t.quotes[0].document} says "${t.quotes[0].text}"`),
    },
    {
      name: 'Every lost mutant belongs to a broken promise or a dropped detail',
      who: 'author',
      problems: review && lostChecks.value
        && lost.filter(m => !explainedMutants.has(mutantKey(m)))
          .map(m => `put back the check on ${showMutant(m)}, from ${nameOf(m.caughtBefore)}`),
    },
    {
      name: 'Every bug and fitted test applies, and every bug gives a result',
      who: 'reviewer',
      problems: bugs?.faults,
    },
    {
      name: 'Every fitted old test passes with no bug',
      who: 'reviewer',
      problems: bugs?.unfit,
    },
    {
      name: 'Every bug given for a new test breaks it',
      who: 'reviewer',
      problems: bugs?.unbroken,
    },
    {
      name: 'Every new test that no mutant breaks has a bug that does',
      who: 'author',
      problems: review && lostChecks.value
        && withNoBug.map(t =>
          `change ${nameOf(t)}, or take it out. The review gives no bug for it`
        ),
    },
    {
      name: 'No bug shows a lost check',
      who: 'author',
      problems: bugs?.lost,
    },
    {
      name: 'The pull request changes the document of every detail that it drops',
      who: 'author',
      problems: stillPromised,
    },
  ];
  return { conditions, review, broken, lost, notes: bugs?.notes ?? [] };
}

// ---- The result

// In full, because the owner answers what stands here. No text has a line break.
function reportQuestions({ before, after }, broken = []) {
  const questions = ownerQuestions(before, after);
  if (!questions.length) return;
  console.log(
    `FOR THE OWNER: this pull request changes ${promisesFile}. Whoever asks the owner to approve the merge must put each `
      + 'of these questions to them, word for word:',
  );
  for (const { id, question } of questions) {
    console.log(`  - ${id}: ${question}`);
    const found = broken.find(promise => promise.id === id);
    if (found) console.log(`    The review says that this breaks it: ${show(found.reason)}`);
  }
  console.log('Yes: merge, if nothing below is left. No: the author puts the entry back.\n');
}

function report({ conditions, review, lost, notes }) {
  for (const { name, problems } of conditions) {
    const result = !problems ? 'not checked' : problems.length ? 'FAIL' : 'pass';
    console.log(`${result.padStart(11)} | ${name}`);
    for (const problem of problems ?? []) console.log(`${' '.repeat(11)} |   - ${show(problem)}`);
  }
  const unsettled = (review?.newTests ?? []).filter(t => t.documents === 'do not say');
  if (unsettled.length) {
    console.log('\nNo document settles the expected answers of these tests. This does not fail:');
    for (const test of unsettled) console.log(`  - ${show(nameOf(test))}`);
  }

  if (review?.droppedDetails.length) {
    console.log('\nThis drops these details, which are not promises. This does not fail:');
    for (const { document, text, limitedBy } of review.droppedDetails) {
      console.log(`  - ${show(document)}: "${show(text)}"`);
      if (limitedBy !== undefined) {
        console.log(`    The review says that this limits it: "${show(limitedBy)}"`);
      }
    }
  }

  if (notes.length) {
    console.log('\nThese bugs show no lost check:');
    for (const note of notes) console.log(`  - ${show(note)}`);
  }

  const failed = who => conditions.filter(c => c.who === who && c.problems?.length);
  const others = [...failed('reviewer'), ...failed('author')];
  const list = (title, failures) => {
    if (!failures.length) return;
    console.log('\n' + title);
    for (const { name } of failures) console.log('  - ' + name);
  };
  list('For the reviewing agent, which must correct its review:', failed('reviewer'));
  list('For the author:', failed('author'));
  if (!others.length) {
    console.log('\nPassed.');
    if (lost.length) {
      console.log(
        'lost-checks is red only for what this pull request drops. Putting the old tests back clears it. Otherwise only '
          + 'the owner can merge past it.',
      );
    }
  }
  process.exitCode = failed('reviewer').length ? 2 : others.length ? 1 : 0;
}

const temp = mkdtempSync(join(tmpdir(), 'test-review-'));
try {
  if (!reviewFile) throw Error('usage: see the top of scripts/test-review.mjs');
  const commit = process.env.PR_HEAD_SHA || git('rev-parse', 'HEAD').trim();
  const base = git('merge-base', 'HEAD', `origin/${baseBranch}`).trim();
  const versions = readVersions(base, temp);
  const changed = changedTests(versions);
  const promises = promisesIn(versions);
  console.log(`Test review of ${commit} into ${show(baseBranch)}\n`);
  if (!changed.old.length && !changed.now.length && !changedPaths(versions).includes('README.md')) {
    reportQuestions(promises);
    const problems = formOfPromises(versions, promises);
    if (problems.length) {
      console.log(`For the author: ${promisesFile} does not have the right form:`);
      for (const problem of problems) console.log(`  - ${show(problem)}`);
      process.exitCode = 1;
    } else {
      console.log(
        'Passed. This needs no review, because neither the README nor anything that a test reads changed, '
          + 'apart from src.',
      );
    }
  } else {
    const result = await judge({ versions, changed, commit, promises });
    reportQuestions(promises, result.broken);
    report(result);
  }
} catch (error) {
  console.error(`\ntest-review could not finish.\n\n${error.stack}`);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
  // After an error, other runs still wait for the processes that this just stopped. A pipe can still hold some of the
  // report, so this waits for that.
  process.stdout.write('', () => process.exit());
}
