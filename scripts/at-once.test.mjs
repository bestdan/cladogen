// Runs scripts/at-once.mjs on small commands.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { setTimeout } from 'node:timers/promises';

const script = resolve('scripts/at-once.mjs');
const temp = mkdtempSync(join(tmpdir(), 'at-once-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function start(...commands) {
  const env = { ...process.env, AT_ONCE_PATIENCE: '500' };
  const child = spawn(process.execPath, [script, ...commands], { cwd: temp, env });
  let output = '';
  child.stdout.on('data', data => output += data);
  return { child, ended: once(child, 'close').then(([code]) => ({ code, output })) };
}
// Waits until the other one has started too, so it ends only if both run at the same time.
const meet = (mine, other) => `touch ${mine}; until [ -e ${other} ]; do sleep 0.05; done`;
const isAlive = pid => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('at-once', { timeout: 60_000, concurrency: true }, () => {
  it('runs the commands at the same time and passes if they all do', async () => {
    const { code, output } = await start(meet('a', 'b'), `${meet('b', 'a')}; echo fine`).ended;
    assert.equal(code, 0, output);
    assert.match(output, /fine[^]*all 2 passed/);
  });

  it('fails if any command does, and prints its whole output last', async () => {
    // The first fails while the second is still printing.
    const { code, output } = await start(
      `echo one; ${meet('c', 'd')}; echo two >&2; exit 3`,
      `echo three; ${meet('d', 'c')}; sleep 0.2; echo four`,
      'kill -9 $$',
    ).ended;
    assert.equal(code, 1);
    assert.match(output, /\nthree\nfour\n[^]*\n(one\ntwo|two\none)\n/);
    const last = output.trimEnd().split('\n').at(-1);
    assert.match(last, /^=== FAILED: /);
    assert.ok(last.includes('echo one') && last.includes('kill -9') && !last.includes('echo four'));
  });

  // Processes that ignore the request to stop. A command started one, and the other is in a run inside this run.
  for (const [end, expected] of [['SIGINT', 130], ['SIGTERM', 143], ['closed output', 1]]) {
    it(`leaves no process after ${end}`, async () => {
      const dir = mkdtempSync(join(temp, 'stop-'));
      const stubborn = name => `(trap "" TERM; exec sleep 600) & echo $! > ${dir}/${name}; wait`;
      const inside = `AT_ONCE_PATIENCE=100 '${process.execPath}' '${script}' '${stubborn('b')}'`;
      const ready = `until [ -s ${dir}/a ] && [ -s ${dir}/b ]; do sleep 0.05; done; echo ready`;
      // Prints once nothing reads the output any more.
      const late = `until [ -e ${dir}/closed ]; do sleep 0.05; done; echo late`;
      const { child, ended } = start(stubborn('a'), inside, ready, late);
      await once(child.stdout, 'data');
      const pids = ['a', 'b'].map(name => Number(readFileSync(join(dir, name), 'utf8')));
      after(() => pids.filter(isAlive).forEach(pid => process.kill(pid, 'SIGKILL')));
      assert.ok(pids.every(isAlive));
      if (end === 'closed output') {
        child.stdout.destroy();
        await once(child.stdout, 'close');
        writeFileSync(join(dir, 'closed'), '');
      } else child.kill(end);
      assert.equal((await ended).code, expected);
      // The system may take a moment to end a process that was killed.
      for (let i = 0; i < 100 && pids.some(isAlive); i++) await setTimeout(20);
      assert.deepEqual(pids.filter(isAlive), []);
    });
  }
});
