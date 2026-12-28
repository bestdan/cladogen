// Runs tests in processes that are used again, for lost-checks.mjs and test-integrity.mjs. Each process runs
// lost-checks-runner.cjs. It is quicker than Jest and lacks parts of it, so whatever uses this must first see every
// test pass here with nothing changed in src.
import { fork } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { isTypeScript } from './lost-checks-versions.mjs';

// A mutant that a test reaches this often has probably made a loop endless.
const hitLimit = 1_000_000;

// Compiles the tests of one version, and what they import, beside the given code for src. The caller gives
// TypeScript, because lost-checks.mjs also runs where there are no packages.
export function compile(ts, { dir, tests }, name, code) {
  const paths = new Set(
    [...tests.values()].flatMap(files => [...files.keys()]).filter(isTypeScript),
  );
  const all = [...code, ...[...paths].map(path => [path, readFileSync(join(dir, path), 'utf8')])];
  for (const [path, content] of all) {
    const to = join(dir, name, path.replace(/tsx?$/, 'js'));
    mkdirSync(dirname(to), { recursive: true });
    const { outputText } = ts.transpileModule(content, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
        rewriteRelativeImportExtensions: true,
      },
    });
    writeFileSync(to, outputText);
  }
}

function giveUp({ mutant }, first, second) {
  const what = mutant === undefined ? 'no mutant' : `mutant ${mutant}`;
  throw Error(
    `With ${what}, a run stopped at "${first}" and then at "${second}". `
      + 'The result is unknown, so run this check again.',
  );
}

// `patience` holds how long one test may take, in ms, beyond ten times the `longest` that its job gives: first for
// any run, and then for one that has already stopped early once. `env` is what the tests see of the environment.
export function startRunner({ temp, patience, log, env: given = process.env }) {
  const children = new Set(); // Every process that runs tests, to stop them if the check ends early.
  let started = 0; // Two runs can go on at once, so each process gets a progress file of its own.

  // Runs each job in a process that is used again, and returns what it reported or where it stopped.
  async function runOnce(jobs, attempt, processes) {
    const outcomes = [];
    let next = 0;
    const env = Object.fromEntries(
      Object.entries(given).filter(([name]) => !name.startsWith('PROPERTY_')),
    );
    await Promise.all(Array.from({ length: Math.min(processes, jobs.length) }, async () => {
      const progress = join(temp, `progress-${++started}`);
      let child;
      while (next < jobs.length) {
        const i = next++;
        const job = jobs[i];
        if (!child) {
          // The limit on memory makes an endless loop that fills it stop soon.
          child = fork(join(import.meta.dirname, 'lost-checks-runner.cjs'), [progress], {
            env: { ...env, NODE_ENV: 'test' },
            execArgv: ['--max-old-space-size=1536'],
            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          });
          children.add(child);
          await new Promise((done, fail) => {
            child.once('message', done);
            child.once('exit', () => fail(Error('The process that runs the tests did not start')));
          });
          child.removeAllListeners();
        }
        const read = () => readFileSync(progress, 'latin1');
        const limit = patience[attempt] + 10 * Math.max(0, ...job.files.map(f => f.longest ?? 0));
        outcomes[i] = await new Promise(done => {
          let last;
          let since = performance.now();
          const timer = setInterval(() => {
            const now = read();
            if (now !== last) [last, since] = [now, performance.now()];
            else if (performance.now() - since > limit) child.kill('SIGKILL');
          }, 250);
          const finish = outcome => {
            clearInterval(timer);
            child?.removeAllListeners();
            done(outcome);
          };
          child.once('message', results => finish({ results })).once('exit', () => {
            child = undefined;
            const [place, , file] = read().trim().split(/\s+/);
            finish({ stopped: `${job.files[Number(file)]?.file} ${place}` });
          });
          child.send({ ...job, hitLimit: attempt ? undefined : hitLimit }, error => {
            if (error) child?.kill('SIGKILL');
          });
        });
      }
      child?.removeAllListeners();
      child?.kill();
    }));
    return outcomes.map(outcome => {
      const ranOut = outcome.results?.find(r =>
        r.ranOut >= 0 && (r.failed ?? r.ranOut) === r.ranOut
      );
      return ranOut ? { stopped: `${ranOut.file} ${ranOut.ranOut}` } : outcome;
    });
  }

  // A crash or a time limit alone says little, because a busy machine can cause one. So such a job runs again by
  // itself. If it stops at the same test, an ordinary run of the tests would fail there too.
  // `unknown` gives the outcome of a job that stops at two different places.
  async function run(jobs, unknown = giveUp) {
    const outcomes = await runOnce(jobs, 0, availableParallelism());
    const again = [...outcomes.keys()].filter(i => outcomes[i].stopped);
    const second = await runOnce(again.map(i => jobs[i]), 1, 1);
    again.forEach((i, n) => {
      const { stopped } = second[n];
      outcomes[i] = stopped && stopped !== outcomes[i].stopped
        ? unknown(jobs[i], outcomes[i].stopped, stopped)
        : second[n];
    });
    if (again.length) {
      const ends = again.map(i => outcomes[i].stopped ?? outcomes[i].unknown ?? 'ended');
      log(
        `${again.length} runs stopped early, and ran again by themselves: ${
          ends.slice(0, 5).join(', ')
        }`,
      );
    }
    return outcomes;
  }

  return {
    run,
    stop() {
      for (const child of children) child.kill('SIGKILL');
    },
  };
}
