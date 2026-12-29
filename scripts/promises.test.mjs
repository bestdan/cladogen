// Checks the link from each promise to its planted bugs, and that test-integrity.mjs looks at it on every change.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, it } from 'node:test';
import { brokenLinks, promisesFile } from './promises.mjs';

const real = readFileSync(promisesFile, 'utf8');
const temp = mkdtempSync(join(tmpdir(), 'promises-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const planted = [{ bugs: [['a bug'], ['another bug']] }];
const entry = '## one\n\nIt holds.\n\nPlanted bugs:\n\n- a bug\n- another\n  bug\n';
const faults = [
  ['a bug that does not exist', entry.replace('- a bug', '- no bug'), /one: .* bug "no bug"/],
  ['no list of bugs', entry.replace(/Planted[^]*/, ''), /one: it names no planted bug/],
  ['an empty list of bugs', entry.replace(/- [^]*/, ''), /one: it names no planted bug/],
  ['words after the list', entry + '\nOnly on Mondays.\n', /no planted bug ".*Mondays/],
  ['words before the list', entry.replace('- a', 'Only on Mondays.\n\n- a'), /end with one list/],
  ['no words', entry.replace('It holds.', ''), /one: it says nothing/],
  ['a repeated ID', entry + entry, /one: another entry has this ID/],
  ['a heading that is no ID', entry.replace('one', 'One thing'), /"One thing" is not a short ID/],
  ['no entry', 'Nothing.\n', /it lists no promise/],
  ['no file', undefined, /there is no file/],
];
it('accepts an entry whose planted bugs exist', () => {
  assert.deepEqual(brokenLinks(entry, planted), []);
});
for (const [what, markdown, problem] of faults) {
  it(`refuses ${what}`, () => assert.match(brokenLinks(markdown, planted).join('\n'), problem));
}

it('fails test-integrity for a broken link, even if only documents changed', () => {
  const script = resolve('scripts/test-integrity.mjs');
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: temp,
    });
  git('init', '--quiet', '--initial-branch=base');
  mkdirSync(join(temp, 'dev_docs'));
  writeFileSync(join(temp, promisesFile), real);
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--message=base');
  const run = markdown => {
    writeFileSync(join(temp, promisesFile), markdown);
    const args = [script, '--base', 'HEAD', '--allow-skip', '--out', 'out.json'];
    const { status, stderr } = spawnSync(process.execPath, args, { cwd: temp, encoding: 'utf8' });
    const { finished, failures } = JSON.parse(readFileSync(join(temp, 'out.json'), 'utf8'));
    rmSync(join(temp, 'out.json'));
    return { status, stderr, finished, failures: failures.length };
  };
  const { stderr, ...broken } = run(real.replace(/^- .*$/m, '- a bug that nobody planted'));
  assert.deepEqual(broken, { status: 1, finished: true, failures: 1 }, stderr);
  assert.match(stderr, /there is no planted bug "a bug that nobody planted"/);
  assert.equal(run(real + '\n').status, 0);
});
