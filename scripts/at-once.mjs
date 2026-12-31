// Runs the commands it is given at the same time, and fails if any of them does: `at-once.mjs 'pnpm lint' 'pnpm test'`.
// `pnpm check` uses it. Each command's output is printed in one piece, and the output of those that fail comes last.
// `pnpm check` gives it `node --run`, because on macOS a start of pnpm can hang while it reads the DNS settings.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';

// How long a command has to end after a request to stop. The tests set less.
const patience = Number(process.env.AT_ONCE_PATIENCE ?? 5_000);
const commands = process.argv.slice(2);
if (!commands.length) throw new Error('Name at least one command');

const running = new Set();
const failed = [];
let stopped;

// Each command leads a process group, so this also reaches the processes that it started. Says whether there were any.
function kill({ pid }, signal) {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    // The group has ended. macOS can say EPERM for that.
    if (['ESRCH', 'EPERM'].includes(error.code)) return false;
    throw error;
  }
}

// Waits for whole groups, because a process in one may still be stopping processes outside it, as this script does.
const stop = new Promise(done => {
  const end = reason => {
    if (stopped) return;
    stopped = reason;
    const start = performance.now();
    for (const child of running) kill(child, 'SIGTERM');
    setInterval(() => {
      const left = [...running].some(child => kill(child, 0));
      if (!left || performance.now() - start > patience) done();
    }, 50);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
  // Nothing reads the output any more, and console.log ignores that.
  process.stdout.on('error', () => end('closed output'));
});
// However this ends, nothing that it started is left.
process.on('exit', () => {
  for (const child of running) kill(child, 'SIGKILL');
});

function run(command) {
  const start = performance.now();
  const child = spawn(command, { shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // A command that did not start has no process group.
  if (child.pid) running.add(child);
  let text = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', data => text += data);
  }
  return new Promise((done, broken) => {
    child.on('error', broken);
    child.on('close', (code, signal) => {
      if (stopped) return;
      kill(child, 'SIGKILL');
      running.delete(child);
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (code === 0) {
        console.log(`=== passed in ${seconds} s: ${command}\n${text.trimEnd()}\n`);
      } else {
        const how = signal ?? `exit code ${code}`;
        console.log(`=== FAILED in ${seconds} s: ${command} (${how}). Its output comes last.\n`);
        failed.push({ command, text: text.trimEnd() });
      }
      done();
    });
  });
}

await Promise.race([Promise.all(commands.map(run)), stop]);
const last = failed.map(({ command, text }) => `=== output of FAILED: ${command}\n${text}\n\n`);
if (stopped) last.push(`=== stopped by ${stopped}\n`);
else if (failed.length) last.push(`=== FAILED: ${failed.map(f => f.command).join(', ')}\n`);
else last.push(`=== all ${commands.length} passed\n`);
const code = constants.signals[stopped]
  ? 128 + constants.signals[stopped]
  : stopped || failed.length
  ? 1
  : 0;
process.stdout.write(last.join(''), () => process.exit(code));
