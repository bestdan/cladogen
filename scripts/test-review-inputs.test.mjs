// Runs scripts/test-review-inputs.mjs against a stand-in for GitHub.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

const script = resolve('scripts/test-review-inputs.mjs');
const temp = mkdtempSync(join(tmpdir(), 'test-review-inputs-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const commit = 'a'.repeat(40);
const permissions = { owner: 'admin', agent: 'write', reader: 'read', 'app[bot]': 'none' };
const comment = (login, result, { at = commit, base = 'next/one', start = '' } = {}) => ({
  user: login && { login },
  html_url: `https://example.com/${result}`,
  body:
    `${start}<!-- co-review:test-review v1 commit=${at} base=${base} run=1 -->\n**Test review**\n\n`
    + `<details>\n\n\`\`\`\`\n${result}\n\`\`\`\`\n\n</details>\n`,
});
const check = (id, conclusion, slug = 'github-actions') => ({
  id,
  conclusion,
  status: conclusion ? 'completed' : 'in_progress',
  app: { slug },
  details_url: `https://github.com/o/r/actions/runs/${id}0/job/${id}`,
});

async function find({ comments = [], checks = {}, broken } = {}) {
  const dir = mkdtempSync(join(temp, 'run-'));
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const path = decodeURIComponent(pathname.replace('/repos/o/r/', ''));
    const [, login] = path.match(/^collaborators\/(.+)\/permission$/) ?? [];
    const page = Number(searchParams.get('page'));
    const answer = login
      ? permissions[login] && { permission: permissions[login] }
      : path === 'issues/7/comments'
      ? comments.slice(page * 100 - 100, page * 100)
      : path === `commits/${commit}/check-runs`
      ? { check_runs: checks[searchParams.get('check_name')] ?? [] }
      : undefined;
    response.statusCode = broken && path.startsWith(broken) ? 500 : answer ? 200 : 404;
    response.end(JSON.stringify(answer ?? {}));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const [review, output] = [join(dir, 'review.json'), join(dir, 'output')];
  writeFileSync(output, '');
  const env = {
    PATH: process.env.PATH,
    GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_TOKEN: 'token',
    BASE_BRANCH: 'next/one',
    COMMIT: commit,
    PR_NUMBER: '7',
  };
  return new Promise(done =>
    execFile(process.execPath, [script, review], { env }, (error, out, err) => {
      server.close();
      done({
        status: error ? error.code : 0,
        log: out + err,
        review: existsSync(review) ? readFileSync(review, 'utf8') : undefined,
        outputs: Object.fromEntries(
          readFileSync(output, 'utf8').split('\n').filter(Boolean).map(line => line.split(/=(.*)/)),
        ),
      });
    })
  );
}

describe('test-review-inputs', { concurrency: 8 }, () => {
  it('takes the newest review of this commit and base branch from an account that can push', async () => {
    const { review, log } = await find({
      comments: [
        comment('owner', 'older'),
        comment('agent', '{\n"a": "```"\n}'),
        comment('reader', 'reader'),
        comment('app[bot]', 'app'),
        comment(null, 'deleted'),
        // GitHub answers 404 for some accounts, such as Copilot.
        comment('Copilot', 'unknown'),
        comment('owner', 'another commit', { at: 'b'.repeat(40) }),
        comment('owner', 'another base', { base: 'main' }),
        comment('owner', 'quoted', { start: '> ' }),
        { user: { login: 'owner' }, html_url: '', body: null },
      ],
    });
    assert.equal(review, '{\n"a": "```"\n}', log);
    assert.equal(log.match(/from an account that cannot push here/g).length, 4);
    assert.match(log, /another commit, for another commit/);
    assert.match(log, /another base, for another base branch/);
  });

  it('reads every page of comments', async () => {
    const chat = Array.from({ length: 100 }, () => ({ user: { login: 'reader' }, body: 'hello' }));
    const { review } = await find({ comments: [...chat, comment('agent', 'on page two')] });
    assert.equal(review, 'on page two');
  });

  it('gives how the newest run of each check ended, and says what is missing', async () => {
    const { outputs, review } = await find({
      checks: {
        'lost-checks': [check(3, 'failure'), check(1, 'success'), check(9, 'success', 'other-app')],
        'test-integrity': [check(4, 'success'), check(5, null)],
      },
    });
    assert.equal(review, undefined);
    assert.deepEqual(outputs, {
      'lost-checks': 'failure',
      'lost-checks-run': '30',
      'test-integrity': 'pending',
      'test-integrity-run': '',
      waiting:
        'test-integrity, and a review of this commit into this base branch, which co-review posts',
    });
  });

  it('waits for nothing when all three are there, and for a check that has not started', async () => {
    const done = { 'lost-checks': [check(1, 'success')], 'test-integrity': [check(2, 'success')] };
    const all = await find({ comments: [comment('agent', '{}')], checks: done });
    assert.equal(all.outputs.waiting, '');
    const none = await find({ comments: [comment('agent', '{}')] });
    assert.equal(none.outputs.waiting, 'lost-checks, and test-integrity');
  });

  it('fails when GitHub does not answer, so nothing stands in for a review', async () => {
    const { status, review } = await find({
      comments: [comment('owner', 'older'), comment('agent', 'newer')],
      broken: 'collaborators/agent',
    });
    assert.deepEqual([status, review], [1, undefined]);
  });
});
