// Runs the bugs that a review of the tests gives, for test-review.mjs. A bug is a patch to the pull request. It shows
// a lost check if an old test fails with it and no new test does.
//
// The patches come from a comment on a public repository, so this checks the paths in each one before it applies
// anything, and applies it only to copies. That does not make a bug safe to run. Whatever runs this must have no
// secrets and only read access.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { compile, startRunner } from './lost-checks-run.mjs';
import { isSource, isTypeScript, slowFile } from './lost-checks-versions.mjs';
import { hasTest } from './test-review-tests.mjs';

// The tools and data that a test may check, beside src. A bug may change one only if a test reads it.
const toolsAndData = /^dev_docs\/research\/(experiments|2026-12-22-independent-run\/references)\//;

const nameOf = ({ file, name }) => `${file}: ${name}`;
const isFile = path => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

// What the files that a patch changes hold after it, or why it is refused. Each path must be one that Git lists for
// this version, and a plain file. So no path can lead out of the copy.
function applyPatch({ from, patch, mayChange, temp }) {
  // This holds only the files that the patch changes. Git takes a folder inside a repository for part of it, and then
  // ignores some paths.
  const dir = mkdtempSync(join(temp, 'patch-'));
  const apply = (...args) =>
    execFileSync('git', ['apply', '--whitespace=nowarn', ...args, '-'], {
      cwd: dir,
      input: patch,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        PATH: process.env.PATH,
        GIT_CEILING_DIRECTORIES: temp,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
  try {
    // Git reads the patch the same way here as when it applies it.
    const more = apply('--summary').trim();
    if (more) return { problem: `may only change lines in files that exist, not ${more}` };
    const paths = apply('--numstat', '-z').split('\0').filter(Boolean)
      .map(line => line.split('\t').slice(2).join('\t'));
    const refused = paths.find(path =>
      !from.paths.includes(path) || !isFile(join(from.dir, path)) || !mayChange(path)
    );
    if (refused !== undefined) return { problem: `may not change ${refused}` };
    for (const path of paths) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      copyFileSync(join(from.dir, path), join(dir, path));
    }
    apply();
    return { files: new Map(paths.map(path => [path, readFileSync(join(dir, path))])) };
  } catch (error) {
    return { problem: `does not apply: ${error.stderr || error.message}` };
  }
}

// Gives what is wrong for each condition that test-review.mjs reports, and in `notes` what each bug did.
export async function runBugs({ versions: { old, now }, changed, review, temp, patience }) {
  const { bugs, fittedTests, newTests } = review;
  const found = { faults: [], unfit: [], unbroken: [], lost: [], notes: [] };
  if (!bugs.length && !fittedTests.length) return found;

  const readByTests = new Set([...now.tests.values()].flatMap(files => [...files.keys()]));
  const patched = bugs.flatMap(bug => {
    const mayChange = path => isSource(path) || toolsAndData.test(path) && readByTests.has(path);
    const { problem, files } = applyPatch({ from: now, patch: bug.patch, mayChange, temp });
    if (problem) found.faults.push(`the bug ${bug.id} ${problem}`);
    return files ? [{ ...bug, files }] : [];
  });
  const fits = fittedTests.flatMap(({ file, names, patch }) => {
    const missing = names.filter(name => !hasTest(old, { file, name }));
    found.faults.push(...missing.map(name => `there is no old test ${nameOf({ file, name })}`));
    if (missing.length) return [];
    const mayChange = path =>
      path === file || old.tests.get(file).has(path) && !old.tests.has(path)
        && (path.startsWith('tests/') || toolsAndData.test(path));
    const { problem, files } = applyPatch({ from: old, patch, mayChange, temp });
    if (problem) found.faults.push(`the fitted version of ${file} ${problem}`);
    return files ? [{ file, names, files }] : [];
  });

  // A bug gets none of this process's environment. Files that a test leaves behind go when `temp` does.
  const scratch = join(temp, 'scratch');
  mkdirSync(scratch);
  const { run, stop } = startRunner({
    temp,
    patience,
    log: () => {},
    env: { PATH: process.env.PATH, TMPDIR: scratch },
  });
  const ask = jobs => run(jobs, (_, first) => ({ stopped: first }));

  // The old tests run on the new src, with the shared code and data that they had.
  const src = now.paths.filter(path => isSource(path) && isTypeScript(path))
    .map(path => [path, readFileSync(join(now.dir, path), 'utf8')]);
  for (const version of [old, now]) {
    symlinkSync(resolve('node_modules'), join(version.dir, 'node_modules'));
    compile(ts, version, 'dist', src);
  }
  function copyWith(from, files) {
    const dir = mkdtempSync(join(temp, 'copy-'));
    cpSync(from, dir, { recursive: true, verbatimSymlinks: true });
    for (const [path, content] of files) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    const code = [...files].filter(([path]) => isTypeScript(path));
    compile(ts, { dir, tests: new Map() }, 'dist', code.map(([path, c]) => [path, String(c)]));
    return dir;
  }

  // A side is a copy with some test files, and only the tests in `names` if it has them. This runs them with no bug.
  // The slow file runs only when something needs it, with a process for each of its tests. Its new version counts as
  // passing, because test-review.mjs needs a test-integrity that finished, and that ran it with no bug.
  const side = (dir, files, names) => ({ dir, files, names, ran: new Map() });
  const after = side(now.dir, [...now.tests.keys()]);
  const isSlow = file => file === slowFile;
  async function measure(sides, slow) {
    const wanted = [...new Set(sides)].flatMap(from =>
      from.files.filter(file => isSlow(file) === slow && !from.ran.has(file))
        .map(file => ({ from, file }))
    );
    const outcomes = await ask(wanted.map(({ from, file }) => ({
      root: from.dir,
      files: [{ dir: 'dist', file, namesOnly: slow }],
    })));
    const ran = outcomes.map(({ results, stopped }) =>
      results?.[0] ?? { tests: [], error: `it never ends, or crashes, at ${stopped}` }
    );
    if (slow) await runEach(wanted.map((w, i) => ({ ...w, result: ran[i] })));
    wanted.forEach(({ from, file }, i) => {
      const { error, tests } = ran[i];
      const all = tests.map((t, place) => ({ ...t, file, place, count: tests.length }));
      from.ran.set(file, {
        error,
        tests: all.filter(t => !from.names || from.names.includes(t.name)),
      });
    });
  }
  async function runEach(files) {
    for (const { from, result } of files) {
      if (from !== after) continue;
      for (const test of result.tests) Object.assign(test, { status: 'passed', ms: 60_000 });
    }
    const each = files.filter(({ from }) => from !== after).flatMap(({ from, file, result }) =>
      result.tests.map((test, place) => ({ from, file, result, test, place }))
    );
    const outcomes = await ask(each.map(({ from, file, place }) => ({
      root: from.dir,
      files: [{ dir: 'dist', file, only: [place], longest: 60_000 }],
    })));
    each.forEach(({ result, test, place }, i) => {
      const own = outcomes[i].results?.[0];
      const hangs = { status: 'failed', reason: 'it never ends, or crashes' };
      Object.assign(test, own?.tests[place] ?? hangs);
      result.error ??= own?.error;
    });
  }
  const passing = (side, slow) =>
    [...side.ran].filter(([file, { error }]) => isSlow(file) === slow && error === undefined)
      .flatMap(([, { tests }]) => tests.filter(t => t.status === 'passed'));

  // The first of these tests to fail, or why the run says nothing. A crash or a time limit alone says nothing, and
  // neither does a file that fails outside its tests.
  const jobFor = (root, tests) => {
    const files = [...Map.groupBy(tests, t => t.file)].map(([file, own]) => ({
      dir: 'dist',
      file,
      only: own.map(t => t.place),
      longest: Math.max(...own.map(t => t.ms)),
      total: own.reduce((sum, t) => sum + t.ms, 0),
    }));
    return { root, bail: true, files: files.sort((a, b) => a.total - b.total) };
  };
  const judge = (tests, { results, stopped }) => {
    if (stopped) {
      const [file, place] = stopped.split(' ');
      const test = tests.find(t => t.file === file && t.place === Number(place));
      return { unfinished: `a run never ends, or crashes, at ${test ? nameOf(test) : stopped}` };
    }
    for (const { file, count, failed, error } of results) {
      const own = tests.filter(t => t.file === file);
      if (failed === undefined && error !== undefined) {
        return { unfinished: `${file} fails outside its tests: ${error}` };
      }
      if (count !== own[0].count) {
        return { unfinished: `${file} has ${count} tests, and not ${own[0].count}` };
      }
      if (failed !== undefined) return { by: own.find(t => t.place === failed) };
    }
    return {};
  };

  // What the tests of the sides that `sidesFor` gives say of each bug. The slow file is asked only if no other test
  // fails, and only about the bugs in `slowly`.
  async function verdicts(asked, sidesFor, slowly = asked) {
    const known = new Map();
    for (const slow of [false, true]) {
      const pairs = (slow ? slowly : asked).filter(bug => !known.has(bug))
        .flatMap(bug => sidesFor(bug).map(side => ({ bug, side })));
      await measure(pairs.map(({ side }) => side), slow);
      const jobs = pairs.flatMap(({ bug, side }) => {
        const tests = passing(side, slow);
        if (!tests.length) return [];
        const dir = copyWith(side.dir, bug.files);
        return (slow ? tests.map(t => [t]) : [tests])
          .map(own => ({ bug, tests: own, job: jobFor(dir, own) }));
      });
      const outcomes = await ask(jobs.map(({ job }) => job));
      jobs.forEach(({ bug, tests }, i) => {
        // A test that fails settles what these tests say of the bug, even if another run did not finish.
        const verdict = judge(tests, outcomes[i]);
        if (verdict.by || verdict.unfinished && !known.has(bug)) known.set(bug, verdict);
      });
    }
    return bug => known.get(bug) ?? {};
  }

  // The old files that cannot say everything about a bug, because something in them fails with no bug.
  const cannotRun = ({ ran }) =>
    [...ran].filter(([file, { error, tests }]) =>
      !fits.some(fit => fit.file === file)
      && (error !== undefined || tests.some(t => t.status === 'failed'))
    ).map(([file]) => file);

  try {
    const fitted = fits.map(({ file, names, files }) =>
      side(copyWith(old.dir, files), [file], names)
    );
    const before = [side(old.dir, changed.old), ...fitted];
    const given = newTests.filter(t => t.bug !== undefined);
    await measure([...given.length ? [after] : [], ...before], false);
    await measure([...fitted, ...given.some(t => isSlow(t.file)) ? [after] : []], true);

    for (const { ran, names, files: [file] } of fitted) {
      const { error, tests } = ran.get(file);
      for (const name of names) {
        const own = tests.filter(t => t.name === name);
        const failed = own.find(t => t.status !== 'passed');
        const why = error ?? (own.length
          ? failed && (failed.reason ?? 'it is skipped')
          : 'no test ran under this name');
        if (why !== undefined) found.unfit.push(`${nameOf({ file, name })}: ${why}`);
      }
    }

    // A tool or data can differ between the versions. A bug in it is a bug in the new one, so the old tests get that
    // file as it is now. Only those that pass with it and no bug can show anything.
    const sides = new Map(patched.map(bug => [
      bug,
      before.map(from => {
        const replaced = [...bug.files.keys()].filter(path => !isSource(path))
          .map(path => [path, readFileSync(join(now.dir, path))])
          .filter(([path, content]) =>
            !isFile(join(from.dir, path)) || !content.equals(readFileSync(join(from.dir, path)))
          );
        return replaced.length
          ? side(copyWith(from.dir, replaced), from.files, from.names)
          : from;
      }),
    ]));
    // A bug that is given for a new test must break it, so it cannot be a loss. Then the slow file need not say.
    const claims = patched.filter(bug => !given.some(t => t.bug === bug.id));
    const oldSays = await verdicts(patched, bug => sides.get(bug), claims);
    const caught = patched.filter(bug => oldSays(bug).by);
    const newSays = await verdicts(caught, () => [after]);
    for (const bug of patched) {
      const { by, unfinished } = oldSays(bug);
      const { by: byNew, unfinished: newUnfinished } = newSays(bug);
      const why = unfinished ?? newUnfinished;
      if (why) found.faults.push(`with the bug ${bug.id}, ${why}`);
      else if (!by) {
        const silent = [...new Set(sides.get(bug).flatMap(cannotRun))];
        found.notes.push(
          `${bug.id}: no old test that changed fails with it`
            + (silent.length
              ? `. But not every test in ${
                silent.join(', ')
              } passes here with no bug, so one may need fitting`
              : ''),
        );
      } else if (byNew) {
        found.notes.push(`${bug.id}: ${nameOf(by)} caught it, and ${nameOf(byNew)} does now`);
      } else {
        found.lost.push(
          `put back the check that ${nameOf(by)} made. `
            + `It fails with the bug ${bug.id}, and no test does now. ${bug.reason}`,
        );
      }
    }

    // Two tests can share a name. Then each must fail with one of the bugs given for that name, and each of those bugs
    // must break one of the tests.
    const byId = new Map(patched.map(bug => [bug.id, bug]));
    const groups = [...Map.groupBy(given, nameOf).values()].map(entries => {
      const [{ file, name }] = entries;
      const own = [false, true].flatMap(slow => passing(after, slow))
        .filter(t => t.file === file && t.name === name);
      if (!own.length) {
        found.unbroken.push(`no test ${nameOf({ file, name })} passes here with no bug`);
      }
      const ids = [...new Set(entries.map(t => t.bug))].filter(id => byId.has(id));
      return { own, ids };
    });
    const copies = new Map(
      [...new Set(groups.flatMap(({ ids }) => ids))]
        .map(id => [id, copyWith(now.dir, byId.get(id).files)]),
    );
    const pairs = groups.flatMap(({ own, ids }) =>
      own.flatMap(test => ids.map(id => ({ own, test, id })))
    );
    const outcomes = await ask(pairs.map(({ test, id }) => jobFor(copies.get(id), [test])));
    const said = pairs.map((pair, i) => ({ ...pair, ...judge([pair.test], outcomes[i]) }));
    for (const { own, ids } of groups) {
      const inGroup = said.filter(s => s.own === own);
      const needOne = runs => {
        if (!runs.length || runs.some(({ by }) => by)) return;
        const stuck = runs.find(({ unfinished }) => unfinished);
        if (stuck) found.faults.push(`with the bug ${stuck.id}, ${stuck.unfinished}`);
        else {
          const passed = [...new Set(runs.map(({ id }) => id))].join(', ');
          found.unbroken.push(`${nameOf(runs[0].test)} passes with ${passed}`);
        }
      };
      for (const id of ids) needOne(inGroup.filter(s => s.id === id));
      // If no bug breaks anything here, the lines above say so.
      if (!inGroup.some(({ by }) => by)) continue;
      for (const test of own) needOne(inGroup.filter(s => s.test === test));
    }
    return found;
  } finally {
    stop();
  }
}
