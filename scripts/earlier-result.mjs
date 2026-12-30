// Finds how a job ended for the same commit, pull request and base branch, so that a new title or text need not run it
// again. check.yml and lost-checks.yml start this only then, and only on the first attempt.
//
//   node scripts/earlier-result.mjs <name of the job> [<artifact that the job must have saved>]
//
// As outputs of the step, it gives `result`, which is `success`, `failure` or empty, and the `run` that it comes from.
// Empty means that the job must run in full. That is the answer to anything unexpected, such as an error from GitHub.
import { appendFileSync, readFileSync } from 'node:fs';

const { env } = process;
const [jobName, artifact] = process.argv.slice(2);
const repository = `${env.GITHUB_API_URL}/repos/${env.GITHUB_REPOSITORY}`;
// GitHub does not count a pass that is older than this. So a copy must not make one look new.
const oldest = Date.now() - 7 * 24 * 60 * 60_000;

async function get(path) {
  const response = await fetch(`${repository}/${path}`, {
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw Error(`GitHub answered ${response.status} for ${path}`);
  return response.json();
}

async function find() {
  const { pull_request: { number, head, base } } = JSON.parse(
    readFileSync(env.GITHUB_EVENT_PATH, 'utf8'),
  );
  const [, workflow] = env.GITHUB_WORKFLOW_REF.match(/\/([^/]+\.yml)@/);
  const { workflow_runs: all, total_count: count } = await get(
    `actions/workflows/${workflow}/runs?event=pull_request&head_sha=${head.sha}&per_page=100`,
  );
  if (count > all.length) return { why: 'this commit has more runs than GitHub lists at once' };
  // The `run-name` of both workflows starts like this. GitHub's list of a run's pull requests may give the base branch
  // as it is now, so the name is the record of it. A branch cannot have a colon in its name, so no title can pass for one.
  const runs = all
    .filter(run => run.head_sha === head.sha && run.display_title.startsWith(`#${number} into `))
    .filter(run => run.run_number < Number(env.GITHUB_RUN_NUMBER))
    .sort((a, b) => b.run_number - a.run_number);
  // The newest result can be a copy itself, so the first run counts.
  if (runs.some(run => !(Date.parse(run.created_at) > oldest))) {
    return { why: 'the first run for this commit is more than seven days old' };
  }
  for (const run of runs) {
    // After a move to another base branch and back, everything runs again.
    if (!run.display_title.startsWith(`#${number} into ${base.ref}: `)) break;
    const { jobs } = await get(`actions/runs/${run.id}/jobs?per_page=100`);
    const job = jobs.find(({ name }) => name === jobName);
    // A newer edit replaces one that still waits, which then has no result.
    if (!job || job.conclusion === 'cancelled') continue;
    // A job that always runs can also fail because its run was cancelled.
    const ended = job.conclusion === 'success'
      || (job.conclusion === 'failure' && run.conclusion === 'failure');
    if (!ended) return { why: `${job.html_url} has no clear result` };
    if (artifact) {
      const { artifacts } = await get(`actions/runs/${run.id}/artifacts?name=${artifact}`);
      if (!artifacts.some(({ expired }) => expired === false)) {
        return { why: `${job.html_url} saved no ${artifact}` };
      }
    }
    return { result: job.conclusion, run: run.id, link: job.html_url };
  }
  return { why: 'it has no result yet since this commit came to this base branch' };
}

const { result = '', run = '', link, why } = await find().catch(error => ({ why: error.message }));
console.log(
  result
    ? `Only the title or text changed. For this commit and base branch, ${jobName} ended as ${result}: ${link}`
    : `Running ${jobName} in full, because ${why}`,
);
if (result === 'failure') {
  console.log('::error::The run before this one failed. To run this job in full, run it again.');
}
appendFileSync(env.GITHUB_OUTPUT, `result=${result}\nrun=${run}\n`);
