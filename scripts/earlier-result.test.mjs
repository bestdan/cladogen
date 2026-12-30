// Runs scripts/earlier-result.mjs against a stand-in for GitHub.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

const script = resolve('scripts/earlier-result.mjs');
const temp = mkdtempSync(join(tmpdir(), 'earlier-result-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const commit = 'a'.repeat(40);
const daysAgo = days => new Date(Date.now() - days * 24 * 60 * 60_000).toISOString();
// The run with number 9 is the one that asks.
const run = (
  number,
  conclusion,
  { job = conclusion, into = '#7 into next/one: Title', ...rest } = {},
) => ({
  id: number * 10,
  run_number: number,
  head_sha: commit,
  display_title: into,
  created_at: daysAgo(1),
  conclusion,
  jobs: job ? [{ name: 'other', conclusion: 'success' }, { name: 'job', conclusion: job }] : [],
  artifacts: [{ expired: false }],
  ...rest,
});

async function find(runs, { artifact = 'file', broken, count } = {}) {
  const dir = mkdtempSync(join(temp, 'run-'));
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const path = pathname.replace('/repos/o/r/actions/', '');
    const [, id, kind] = path.match(/^runs\/(\d+)\/(jobs|artifacts)$/) ?? [];
    const answer = path === 'workflows/check.yml/runs' && searchParams.get('head_sha') === commit
      ? { total_count: count ?? runs.length, workflow_runs: runs }
      : kind && { [kind]: runs.find(each => each.id === Number(id))[kind] };
    response.statusCode = path.endsWith(broken) ? 500 : answer ? 200 : 404;
    response.end(JSON.stringify(answer ?? {}));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const [event, output] = [join(dir, 'event.json'), join(dir, 'output')];
  writeFileSync(output, '');
  writeFileSync(
    event,
    JSON.stringify({
      pull_request: { number: 7, head: { sha: commit }, base: { ref: 'next/one' } },
    }),
  );
  const env = {
    PATH: process.env.PATH,
    GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
    GITHUB_EVENT_PATH: event,
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: 'o/r',
    GITHUB_RUN_NUMBER: '9',
    GITHUB_TOKEN: 'token',
    GITHUB_WORKFLOW_REF: 'o/r/.github/workflows/check.yml@refs/pull/7/merge',
  };
  return new Promise(done =>
    execFile(
      process.execPath,
      [script, 'job', artifact].filter(Boolean),
      { env },
      (error, out, err) => {
        server.close();
        assert.equal(error, null, err);
        done(readFileSync(output, 'utf8').trim().replace('\n', ' '));
      },
    )
  );
}
const inFull = 'result= run=';

describe('earlier-result', { concurrency: 8 }, () => {
  it('takes the newest result before this run, pass or failure', async () => {
    assert.equal(
      await find([run(3, 'failure'), run(5, 'success'), run(9, null), run(10, 'failure')]),
      'result=success run=50',
    );
    assert.equal(await find([run(5, 'failure'), run(3, 'success')]), 'result=failure run=50');
  });

  it('looks past an edit that was replaced while it waited', async () => {
    const runs = [run(5, 'success'), run(6, 'cancelled', { job: null }), run(7, 'cancelled')];
    assert.equal(await find(runs), 'result=success run=50');
  });

  it('takes a job that ended before its run was cancelled only if it passed', async () => {
    assert.equal(await find([run(5, 'cancelled', { job: 'success' })]), 'result=success run=50');
    assert.equal(await find([run(5, 'cancelled', { job: 'failure' })]), inFull);
  });

  for (
    const [what, runs, options] of [
      ['there is no earlier run', []],
      ['the only one was cancelled', [run(5, 'cancelled')]],
      ['the job is still going', [run(5, null)]],
      ['the job was skipped, which GitHub counts as passed', [
        run(5, 'success', { job: 'skipped' }),
      ]],
      ['it went into another base branch', [run(5, 'success', { into: '#7 into main: Title' })]],
      ['the title names this base branch', [
        run(5, 'success', { into: '#7 into main: #7 into next/one: Title' }),
        run(4, 'success', { into: 'x #7 into next/one: Title' }),
      ]],
      ['it moved to another base branch and back', [
        run(3, 'success'),
        run(4, 'success', { into: '#7 into main: Title' }),
        run(5, 'cancelled', { job: null }),
      ]],
      ['another base branch starts the same', [
        run(5, 'success', { into: '#7 into next/one-b: T' }),
      ]],
      ['it was for another pull request', [
        run(5, 'success', { into: '#17 into next/one: Title' }),
      ]],
      ['it was for another commit', [run(5, 'success', { head_sha: 'b'.repeat(40) })]],
      ['it saved no file', [run(5, 'failure', { artifacts: [] })]],
      ['its file is gone', [run(5, 'success', { artifacts: [{ expired: true }] })]],
      ['a copy could renew a pass from over seven days ago', [
        run(5, 'success'),
        run(3, 'success', { created_at: daysAgo(8) }),
      ]],
      ['GitHub lists only some of the runs', [run(5, 'success')], { count: 101 }],
      ['GitHub does not list the runs', [run(5, 'success')], { broken: 'runs' }],
      ['GitHub does not list the jobs', [run(5, 'success')], { broken: 'jobs' }],
      ['GitHub does not list the files', [run(5, 'success')], { broken: 'artifacts' }],
    ]
  ) {
    it(`asks for a full run when ${what}`, async () => {
      assert.equal(await find(runs, options), inFull);
    });
  }

  it('needs no file for a job that saves none', async () => {
    const runs = [run(5, 'success', { artifacts: [] })];
    assert.equal(await find(runs, { artifact: '' }), 'result=success run=50');
  });
});
