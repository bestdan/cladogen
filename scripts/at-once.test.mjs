// Runs scripts/at-once.mjs on small commands.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

const script = resolve('scripts/at-once.mjs');
const temp = mkdtempSync(join(tmpdir(), 'at-once-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

function start(...commands) {
  const child = spawn(process.execPath, [script, ...commands], { cwd: temp });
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
    assert.match(output, /\nthree\nfour\n[^]*\none\ntwo\n/);
    const last = output.trimEnd().split('\n').at(-1);
    assert.match(last, /^=== FAILED: /);
    assert.ok(last.includes('echo one') && last.includes('kill -9') && !last.includes('echo four'));
  });

  // A process that a command started, and that ignores the request to stop.
  for (const [end, expected] of [['SIGINT', 130], ['SIGTERM', 143], ['closed output', undefined]]) {
    it(`leaves no process after ${end}`, async () => {
      const file = join(temp, `pid-${end.replace(' ', '-')}`);
      const stubborn = `(trap '' TERM; exec sleep 600) & echo $! > ${file}; wait`;
      const ready = `until [ -s ${file} ]; do sleep 0.05; done; echo ready`;
      const { child, ended } = start(stubborn, ready, `${ready}; sleep 0.5; echo more`);
      await once(child.stdout, 'data');
      const pid = Number(readFileSync(file, 'utf8'));
      assert.ok(isAlive(pid));
      if (expected) child.kill(end);
      else child.stdout.destroy();
      const { code } = await ended;
      if (expected) assert.equal(code, expected);
      else assert.notEqual(code, 0);
      while (isAlive(pid)) await new Promise(done => setTimeout(done, 20));
    });
  }
});
