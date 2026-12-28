// Judges what a reviewing agent says about a change to the tests. It prints each condition with its own result, and
// says who can clear what is left. dev_docs/verification.md describes the review and the conditions.
//
//   node scripts/test-review.mjs <review> [--base-branch <name>] [--lost-checks <file>] [--test-integrity <file>]
//                                [--lost-checks-result <result>] [--test-integrity-result <result>]
//
// Run from the repository root, with the pull request checked out and the base branch and main fetched from origin.
// The two files are what those checks saved, and the two results are how they ended, or `pending`. It ends with 2 if the
// review must be corrected, and with 1 if the review is sound and the pull request still does not pass. It asks GitHub
// only who wrote a comment or an issue that the review links to.
//
// It runs the bugs that the review gives, which is code from a comment. test-review-bugs.mjs says what that needs.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { changedPaths, changedTests, git, readVersions } from './lost-checks-versions.mjs';

const repository = 'bestdan/cladogen';
const [owner] = repository.split('/');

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
  const promises = list(review, top, 'droppedPromises');
  const ids = promises.map(([promise]) => promise.id);
  const known = (item, at) => {
    if (!ids.includes(item.promise)) {
      problems.push(`${at}: \`promise\` must be the \`id\` of one of droppedPromises`);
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
    text(promise, at, 'id', 'document', 'text', 'question');
    if (ids.filter(id => id === promise.id).length > 1) problems.push(`${at}: another has its id`);
    for (const [mutant, place] of list(promise, at, 'lostMutants')) {
      text(mutant, place, 'file');
      // A mutant can change code to nothing.
      const isCopied = Number.isInteger(mutant.line) && typeof mutant.from === 'string'
        && typeof mutant.to === 'string';
      if (!isCopied) {
        problems.push(`${place}: copy \`line\`, \`from\` and \`to\` from lost-checks.json`);
      }
    }
    if (promise.agreement !== undefined) {
      if (promise.agreement && typeof promise.agreement === 'object') {
        text(promise.agreement, `${at}, agreement`, 'link', 'text');
      } else problems.push(`${at}: \`agreement\` must be an object`);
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
    ...review.droppedPromises.map(promise => [`the promise ${promise.id}`, promise]),
  ];
  return quotes.flatMap(([where, { document, text }]) => {
    const content = documents.old(document);
    if (content === undefined) {
      return [`${where}: ${document} is not a document on the base branch`];
    }
    return holds(content, text) ? [] : [`${where}: ${document} does not say "${text}"`];
  });
}

// Why the link does not show that the owner agreed, or nothing if it does.
async function whyNotAgreed({ link, text }) {
  const at = `https://github.com/${repository}/`;
  const path = link.startsWith(at) ? link.slice(at.length) : '';
  const design = path.match(
    /^blob\/[^/]+\/(dev_docs\/designs\/\d{4}-\d\d-\d\d-[\w./-]+\.md)(#.*)?$/,
  );
  if (design) {
    // Merging a design to main is the agreement to build it. See dev_docs/designs/README.md.
    if (!git('ls-tree', '--name-only', 'origin/main', '--', design[1])) {
      return `there is no design ${design[1]} on main`;
    }
    return holds(git('show', `origin/main:${design[1]}`), text)
      ? undefined
      : `that design on main does not say "${text}"`;
  }
  const [, number, kind, id] =
    path.match(/^(?:issues|pull)\/(\d+)(?:#(issuecomment-|discussion_r|pullrequestreview-)(\d+))?$/)
      ?? [];
  if (!number) return `${link} is not a link to a comment, an issue or a design of ${repository}`;
  const resource = {
    'issuecomment-': `issues/comments/${id}`,
    discussion_r: `pulls/comments/${id}`,
    'pullrequestreview-': `pulls/${number}/reviews/${id}`,
  }[kind] ?? `issues/${number}`;
  const api = process.env.GITHUB_API_URL ?? 'https://api.github.com';
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`${api}/repos/${repository}/${resource}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return `${link} leads to nothing`;
  if (!response.ok) throw Error(`GitHub answered ${response.status} for ${link}`);
  const { user, body } = await response.json();
  if (user?.login !== owner) return `${user?.login} wrote ${link}, not ${owner}`;
  // A reply can quote what somebody else wrote.
  const own = (body ?? '').split('\n').filter(line => !/^\s*>/.test(line)).join('\n');
  return holds(own, text) ? undefined : `${link} does not say "${text}"`;
}

async function judge({ versions, changed, commit }) {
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

  const disagreed = [];
  for (const promise of review?.droppedPromises ?? []) {
    const why = promise.agreement
      ? await whyNotAgreed(promise.agreement)
      : 'the review links to no agreement';
    if (why) disagreed.push({ promise, why });
  }
  const promisedMutants = new Set(
    review?.droppedPromises.flatMap(p => p.lostMutants.map(mutantKey)),
  );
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
  const stillPromised = review && review.droppedPromises
    .filter(({ document, text }) => holds(documents.now(document) ?? '', text))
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
      name: 'Every quotation is in its document on the base branch',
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
      name: 'Every lost mutant belongs to a dropped promise',
      who: 'author',
      problems: review && lostChecks.value
        && lost.filter(m => !promisedMutants.has(mutantKey(m)))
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
      name: 'The pull request changes the document of every promise that it drops',
      who: 'author',
      problems: stillPromised,
    },
    {
      name: 'The owner has agreed to every dropped promise',
      who: 'owner',
      problems: review && disagreed.map(({ promise, why }) => `${promise.question} (${why})`),
    },
  ];
  return { conditions, review, disagreed, lost, notes: bugs?.notes ?? [] };
}

// ---- The result

function report({ conditions, review, disagreed, lost, notes }) {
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
  list('For the author. None of these needs the owner:', failed('author'));
  if (disagreed.length) {
    console.log(
      others.length
        ? '\nDo not ask the owner yet. Once everything above is clear, only this is left to ask:'
        : '\nFOR THE OWNER: this pull request drops a documented promise. Nothing else here is left to clear.',
    );
    for (const { promise } of disagreed) {
      console.log(`  - ${show(promise.question)}`);
      console.log(`    ${show(promise.document)} promises now: "${show(promise.text)}"`);
    }
    if (!others.length) {
      console.log(
        'Yes: merge past this check, and past lost-checks or test-integrity if one is red for this promise.',
      );
      console.log('No: the author puts back the promise and its checks.');
    }
  } else if (!others.length) {
    console.log('\nPassed.');
    for (const { question, agreement } of review.droppedPromises) {
      console.log(`  - ${show(question)} "${show(agreement.text)}" (${show(agreement.link)})`);
    }
    if (lost.length) {
      console.log(
        'lost-checks is red only for what the owner agreed to drop, so the owner merges past it.',
      );
    }
  }
  process.exitCode = failed('reviewer').length ? 2 : others.length || disagreed.length ? 1 : 0;
}

const temp = mkdtempSync(join(tmpdir(), 'test-review-'));
try {
  if (!reviewFile) throw Error('usage: see the top of scripts/test-review.mjs');
  const commit = process.env.PR_HEAD_SHA || git('rev-parse', 'HEAD').trim();
  const base = git('merge-base', 'HEAD', `origin/${baseBranch}`).trim();
  const versions = readVersions(base, temp);
  const changed = changedTests(versions);
  console.log(`Test review of ${commit} into ${show(baseBranch)}\n`);
  if (!changed.old.length && !changed.now.length && !changedPaths(versions).includes('README.md')) {
    console.log(
      'Passed. This needs no review, because neither the README nor anything that a test reads changed, '
        + 'apart from src.',
    );
  } else {
    report(await judge({ versions, changed, commit }));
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
