// Runs the commands it is given at the same time, and fails if any of them does: `at-once.mjs 'pnpm lint' 'pnpm test'`.
// `pnpm check` uses it. Each command's output is printed in one piece, and the output of those that fail comes last.
// `pnpm check` gives it `node --run`, because on macOS a start of pnpm can hang while it reads the DNS settings.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';

const patience = 3_000;
const commands = process.argv.slice(2);
if (!commands.length) throw new Error('Name at least one command');

const running = new Set();
const failed = [];
let stopped;

// Each command leads a process group, so this also reaches the processes that it started.
function kill({ pid }, signal) {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    // The group has ended. macOS can say EPERM for that.
    if (!['ESRCH', 'EPERM'].includes(error.code)) throw error;
  }
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (stopped) return;
    stopped = signal;
    process.exitCode = 128 + constants.signals[signal];
    for (const child of running) kill(child, 'SIGTERM');
    setTimeout(() => process.exit(), patience).unref();
  });
}
// Nothing reads the output any more, and console.log ignores that.
process.stdout.on('error', () => process.exit(1));
// However this ends, nothing that it started is left.
process.on('exit', () => {
  for (const child of running) kill(child, 'SIGKILL');
});

function run(command) {
  const start = performance.now();
  const child = spawn(command, { shell: true, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  running.add(child);
  let text = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', data => text += data);
  }
  return new Promise((done, broken) => {
    child.on('error', broken);
    child.on('close', (code, signal) => {
      kill(child, 'SIGKILL');
      running.delete(child);
      const seconds = ((performance.now() - start) / 1000).toFixed(1);
      if (code === 0) {
        console.log(`=== passed in ${seconds} s: ${command}\n${text.trimEnd()}\n`);
      } else if (!stopped) {
        const how = signal ?? `exit code ${code}`;
        console.log(`=== FAILED in ${seconds} s: ${command} (${how}). Its output comes last.\n`);
        failed.push({ command, text: text.trimEnd() });
      }
      done();
    });
  });
}

await Promise.all(commands.map(run));
for (const { command, text } of failed) console.log(`=== output of FAILED: ${command}\n${text}\n`);
if (stopped) console.log(`=== stopped by ${stopped}`);
else if (failed.length) console.log(`=== FAILED: ${failed.map(f => f.command).join(', ')}`);
else console.log(`=== all ${commands.length} passed`);
if (failed.length && !stopped) process.exitCode = 1;
