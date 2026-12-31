// The old and the new version of the repository, for lost-checks.mjs: what each test can read, and what changed.
import { execFileSync } from 'node:child_process';
import { copyFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';

const isTest = path => /^tests\/(.+\/)?([^/]+\.(test|spec)|__tests__\/.+)\.tsx?$/.test(path);
export const isTypeScript = path => /(?<!\.d)\.tsx?$/.test(path);
export const isSource = path => path.startsWith('src/');
// The owner reads every change to these files, and they take longer than all the others together. So lost-checks.mjs
// never compares their old versions, and asks their new versions last. Matching the start of the name covers each
// proposer's file, and the one file that held both.
export const isSlow = file => /^tests\/reuse\b[^/]*\.test\.ts$/.test(file);

export function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}

// Copies both versions, so that each one's tests run with their own shared code and data.
export function readVersions(revision, temp) {
  const base = git('rev-parse', '--verify', revision + '^{commit}').trim();
  const old = join(temp, 'old');
  mkdirSync(old);
  git('archive', `--output=${temp}/old.tar`, base);
  execFileSync('tar', ['-xf', `${temp}/old.tar`, '-C', old]);
  const list = (...args) => git(...args).split('\0').filter(Boolean);
  const now = join(temp, 'new');
  const paths = list('ls-files', '-z', '--cached', '--others', '--exclude-standard').filter(path =>
    lstatSync(path, { throwIfNoEntry: false })?.isFile()
  );
  for (const path of new Set(paths)) {
    mkdirSync(dirname(join(now, path)), { recursive: true });
    copyFileSync(path, join(now, path));
  }
  return {
    base,
    old: readVersion(old, list('ls-tree', '-r', '-z', '--name-only', base)),
    now: readVersion(now, [...new Set(paths)]),
  };
}

// For each test file, every file that it can read. A string in the code that starts a path counts as reading
// everything whose path starts that way, so this finds imports and data alike, and errs towards too much.
function readVersion(dir, paths) {
  const text = path => readFileSync(join(dir, path), 'latin1');
  const readIn = (path, code) => {
    const starts = Array.from(code.matchAll(/['"`}]([\w.@-]*\/[\w.@/-]*)/g), ([, start]) => start)
      .filter(start => /\w/.test(start))
      .flatMap(start => [posix.join(dirname(path), start), posix.normalize(start)]);
    return paths.filter(p => !isSource(p) && starts.some(start => p.startsWith(start)));
  };
  const reads = new Map();
  const readBy = path => {
    if (!reads.has(path)) {
      reads.set(path, /\.[cm]?[jt]sx?$/.test(path) ? readIn(path, text(path)) : []);
    }
    return reads.get(path);
  };
  // What this code reads if it is in the file at `path`, directly or through another file.
  const contentsReadBy = (path, code) => {
    const found = new Set(readIn(path, code));
    for (const other of found) for (const next of readBy(other)) found.add(next);
    return new Map([...found].sort().map(p => [p, text(p)]));
  };
  const tests = new Map(
    paths.filter(isTest).map(test => {
      const code = text(test);
      return [test, new Map([...contentsReadBy(test, code)]).set(test, code)];
    }),
  );
  return { dir, paths, tests, contentsReadBy };
}

export function changedPaths({ old, now }) {
  const content = ({ dir }, path) =>
    lstatSync(join(dir, path), { throwIfNoEntry: false })?.isFile()
      ? readFileSync(join(dir, path), 'latin1')
      : undefined;
  return [...new Set([...old.paths, ...now.paths])]
    .filter(path => content(old, path) !== content(now, path));
}

// The test files that differ, or that read something that differs. A change to src alone is not one,
// because the old and the new tests are then the same.
export function changedTests({ old, now }) {
  const differ = (a, b) =>
    !b || a.size !== b.size || [...a].some(([path, content]) => b.get(path) !== content);
  return {
    old: [...old.tests].filter(([test, files]) => differ(files, now.tests.get(test))).map(([t]) =>
      t
    ),
    now: [...now.tests].filter(([test, files]) => differ(files, old.tests.get(test))).map(([t]) =>
      t
    ),
  };
}
