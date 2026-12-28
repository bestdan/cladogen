// Finds what test-review.mjs judges in CI: the newest review of this commit from an account that can push here, and how
// lost-checks and test-integrity ended. Anyone can comment on a public repository, so it ignores every other comment.
//
//   node scripts/test-review-inputs.mjs <file for the review>
//
// It writes that file only if there is a review. As outputs of the step, it gives how each check ended, or `pending`,
// and the run that saved its file. It has a token, so it runs before any code from the pull request or the review.
import { appendFileSync, writeFileSync } from 'node:fs';

const { env } = process;
const api = env.GITHUB_API_URL ?? 'https://api.github.com';
const repository = env.GITHUB_REPOSITORY;
const [reviewFile] = process.argv.slice(2);

async function get(path) {
  const response = await fetch(`${api}/repos/${repository}/${path}`, {
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const error = Error(`GitHub answered ${response.status} for ${path}`);
    throw Object.assign(error, { status: response.status });
  }
  return response.json();
}
async function getAll(path) {
  const all = [];
  for (let page = 1;; page++) {
    const some = await get(`${path}?per_page=100&page=${page}`);
    all.push(...some);
    if (some.length < 100) return all;
  }
}

// ---- The review

// co-review describes its comment in skills/co-review/references/test-review.md of bestdan/workflow-skills.
function readComment({ body, user, html_url: link }) {
  const lines = (body ?? '').split(/\r?\n/);
  const [, forCommit, base] =
    lines[0].match(/^<!-- co-review:test-review v1 commit=([0-9a-f]{40}) base=(\S+) run=\S+ -->$/)
      ?? [];
  if (!forCommit) return [];
  // The result is between two lines that are only backticks. With none, the judge refuses what this gives.
  const start = lines.findIndex(line => /^`{3,}$/.test(line));
  const end = lines.indexOf(lines[start], start + 1);
  const result = lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
  return [{ link, author: user?.login, forCommit, base, result }];
}

async function canPush(author) {
  // A deleted account has no name.
  if (!author) return false;
  try {
    const { permission } = await get(`collaborators/${encodeURIComponent(author)}/permission`);
    return ['admin', 'write'].includes(permission);
  } catch (error) {
    // GitHub does not know some accounts that can comment, such as Copilot.
    if (error.status === 404) return false;
    throw error;
  }
}

async function findReview() {
  const base = env.BASE_BRANCH.split('/').map(encodeURIComponent).join('/');
  const reviews = (await getAll(`issues/${env.PR_NUMBER}/comments`)).flatMap(readComment).reverse();
  for (const review of reviews) {
    if (review.forCommit !== env.COMMIT) console.log(`Ignored ${review.link}, for another commit`);
    else if (review.base !== base) console.log(`Ignored ${review.link}, for another base branch`);
    else if (!await canPush(review.author)) {
      console.log(`Ignored ${review.link}, from an account that cannot push here`);
    } else return review;
  }
}

// ---- The two checks

async function findCheck(name) {
  const { check_runs: runs } = await get(
    `commits/${env.COMMIT}/check-runs?check_name=${name}&filter=latest&per_page=100`,
  );
  // Any app can report a check under this name.
  const [newest] = runs.filter(({ app }) => app?.slug === 'github-actions')
    .sort((a, b) => b.id - a.id);
  if (newest?.status !== 'completed') return { result: 'pending', run: '' };
  return {
    result: newest.conclusion,
    run: newest.details_url.match(/\/actions\/runs\/(\d+)/)?.[1] ?? '',
  };
}

const [review, lostChecks, integrity] = await Promise.all([
  findReview(),
  findCheck('lost-checks'),
  findCheck('test-integrity'),
]);
if (review) {
  writeFileSync(reviewFile, review.result);
  console.log(`The review: ${review.link}`);
}
console.log(`lost-checks: ${lostChecks.result}, test-integrity: ${integrity.result}`);
const waiting = [
  ...lostChecks.result === 'pending' ? ['lost-checks'] : [],
  ...integrity.result === 'pending' ? ['test-integrity'] : [],
  ...review ? [] : ['a review of this commit into this base branch, which co-review posts'],
];
const outputs = {
  'lost-checks': lostChecks.result,
  'lost-checks-run': lostChecks.run,
  'test-integrity': integrity.result,
  'test-integrity-run': integrity.run,
  waiting: waiting.join(', and '),
};
appendFileSync(
  env.GITHUB_OUTPUT,
  Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(''),
);
