// Checks that a change to the tests loses no check. It makes many small bugs in src, called mutants, and fails
// if the old tests catch one that no test catches now. dev_docs/verification.md says what to do then.
//
//   node scripts/lost-checks.mjs all    --base <revision> [--out <file>]
//   node scripts/lost-checks.mjs plan   --base <revision>  --out <file>
//   node scripts/lost-checks.mjs part   --base <revision>  --out <file> --part <n>/<count>
//   node scripts/lost-checks.mjs finish --out <file> <the file from each part>...
//
// Run from the repository root. CI plans once, runs the parts on several machines, and then finishes. A plan
// writes its result only if there is nothing to compare. The files in the working tree are the new version.
import { execFileSync, fork } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';

// The owner reads every change to this file, and it takes longer than all the others together. So its old version
// is never compared, and its new version is asked last.
const slowFile = 'tests/reuse.test.ts';
// What this check is made of. A change to one of these runs the check's own tests.
const ownFiles =
  /^(scripts\/lost-checks.*|\.github\/workflows\/lost-checks\.yml|package\.json|pnpm-lock\.yaml|mise\.toml)$/;
// Tests that take longer than this, in ms, are asked only about the mutants that no quicker test catches.
const quick = 200;
// A mutant that a test reaches this often has probably made a loop endless.
const hitLimit = 1_000_000;

const { values: options, positionals: [command, ...inputs] } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: 'string' },
    out: { type: 'string' },
    part: { type: 'string', default: '1/1' },
    // How long one test may take, in ms, beyond ten times what it takes with no mutant. The second is for a
    // test that has already run out of time once.
    patience: { type: 'string', default: '10000,30000' },
  },
});
const patience = options.patience.split(',').map(Number);
const root = resolve('.');
const temp = mkdtempSync(join(tmpdir(), 'lost-checks-'));
const started = performance.now();
const isTest = path => /^tests\/(.+\/)?([^/]+\.(test|spec)|__tests__\/.+)\.tsx?$/.test(path);
const isTypeScript = path => /(?<!\.d)\.tsx?$/.test(path);
const isSource = path => path.startsWith('src/');

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 });
}
function log(text) {
  console.log(`${((performance.now() - started) / 1000).toFixed(0).padStart(4)} s | ${text}`);
}
function groupBy(items, key) {
  return Object.entries(Object.groupBy(items, key));
}

// ---- What changed

// Copies both versions, so that each one's tests run with their own shared code and data.
function readVersions() {
  const base = git('rev-parse', '--verify', options.base + '^{commit}').trim();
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
  const reads = new Map();
  const readBy = path => {
    if (!reads.has(path)) {
      const strings = /\.[cm]?[jt]sx?$/.test(path)
        ? text(path).matchAll(/['"`}]([\w.@-]*\/[\w.@/-]*)/g)
        : [];
      const starts = Array.from(strings, ([, start]) => start).filter(start => /\w/.test(start))
        .flatMap(start => [posix.join(dirname(path), start), posix.normalize(start)]);
      reads.set(path, paths.filter(p => !isSource(p) && starts.some(start => p.startsWith(start))));
    }
    return reads.get(path);
  };
  const tests = new Map(
    paths.filter(isTest).map(test => {
      const found = new Set([test]);
      for (const path of found) for (const other of readBy(path)) found.add(other);
      return [test, new Map([...found].sort().map(path => [path, text(path)]))];
    }),
  );
  return { dir, paths, tests };
}

function changedPaths({ old, now }) {
  const content = ({ dir }, path) =>
    lstatSync(join(dir, path), { throwIfNoEntry: false })?.isFile()
      ? readFileSync(join(dir, path), 'latin1')
      : undefined;
  return [...new Set([...old.paths, ...now.paths])]
    .filter(path => content(old, path) !== content(now, path));
}

// The test files that differ, or that read something that differs. A change to src alone is not one,
// because the old and the new tests are then the same.
function changedTests({ old, now }) {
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

// ---- Mutants

const load = async name => (await import(name)).default;
let ts;

// Where src writes the wording of a message. Hosts read the code, stage and target of an error, but its words
// are for people and may change. A string is wording if it is the value of a parameter, a variable or a
// property called reason, message or action, or the message given to an error.
function findWording(files) {
  const isWording = name => /^(reason|message|actions?)$/.test(name?.getText?.() ?? name ?? '');
  const isError = node => /Error$/.test(node?.getText() ?? '');
  const places = new Map(); // The function's name, in a file or in any, to the place of its parameter.
  const visit = (node, see) => {
    see(node);
    ts.forEachChild(node, child => visit(child, see));
  };
  for (const [path, source] of files) {
    visit(source, node => {
      const at = ts.isFunctionLike(node) ? node.parameters.findIndex(p => isWording(p.name)) : -1;
      if (at < 0) return;
      const name = ts.isConstructorDeclaration(node)
        ? node.parent.name
        : node.name ?? node.parent.name;
      if (!name) return;
      places.set(`${path} ${name.getText()}`, at);
      places.set(name.getText(), at);
    });
  }
  return new Map([...files].map(([path, source]) => {
    const spans = [];
    const add = node => node && spans.push([node.getStart(), node.getEnd()]);
    visit(source, node => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const name = node.expression.getText();
        const derived = node.expression.kind === ts.SyntaxKind.SuperKeyword
          && ts.findAncestor(node, ts.isClassLike)?.heritageClauses?.some(c => isError(c.types[0]));
        const at = places.get(`${path} ${name}`) ?? places.get(name)
          ?? (derived || isError(node.expression) ? 0 : -1);
        add(node.arguments?.[at]);
      } else if (
        (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && isWording(node.name)
      ) add(node.initializer);
    });
    return [path, spans];
  }));
}

// Stryker makes the mutants, all in one copy of src with a switch for each. Nothing else of it is used.
async function makeMutants({ dir, paths }) {
  const { Instrumenter } = await import('@stryker-mutator/instrumenter');
  const silent = new Proxy(
    {},
    { get: (_, name) => String(name).startsWith('is') ? () => false : () => {} },
  );
  const sources = paths.filter(p => isSource(p) && isTypeScript(p)).sort().map(name => ({
    name,
    content: readFileSync(join(dir, name), 'utf8'),
    mutate: true,
  }));
  const parsed = new Map(sources.map(({ name, content }) => [
    name,
    ts.createSourceFile(name, content, ts.ScriptTarget.ES2022, true),
  ]));
  const wording = findWording(parsed);
  const { files, mutants } = await new Instrumenter(silent)
    .instrument(sources, { ignorers: [], excludedMutations: [], plugins: null });
  const short = text => {
    const line = text.replace(/\s+/g, ' ');
    return line.length > 80 ? line.slice(0, 77) + '...' : line;
  };
  return {
    code: new Map(files.map(({ name, content }) => [name, countOnlyWhenAsked(content)])),
    mutants: mutants.flatMap(({ id, fileName: file, mutatorName: kind, replacement, location }) => {
      const source = parsed.get(file);
      const [from, to] = [location.start, location.end].map(({ line, column }) =>
        source.getPositionOfLineAndCharacter(line, column)
      );
      const words = kind === 'StringLiteral'
        && wording.get(file).some(([start, end]) => start <= from && to <= end);
      const line = location.start.line + 1;
      const change = {
        file,
        line,
        from: short(source.text.slice(from, to)),
        to: short(replacement),
      };
      return words ? [] : [{ id: String(id), ...change }];
    }),
  };
}

// The mutated code counts every mutant that it reaches, which makes the slowest tests many times slower. Only the
// runs with no mutant need the counts.
function countOnlyWhenAsked(code) {
  const start = 'function cover() {';
  if (!code.includes('stryCov_')) return code; // It has no mutants.
  if (code.split(start).length !== 2) throw Error('Stryker no longer counts as this check expects');
  return code.replace(start, start + ' if (!ns.counting) return;');
}

// Compiles the tests of one version, and what they import, beside the given code for src.
function compile({ dir, tests }, name, code) {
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

// ---- Running tests

// Runs each job in a process that is used again, and returns what it reported or where it stopped.
async function runOnce(jobs, attempt, processes) {
  const outcomes = [];
  let next = 0;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('PROPERTY_')),
  );
  await Promise.all(Array.from({ length: Math.min(processes, jobs.length) }, async (_, n) => {
    const progress = join(temp, `progress-${attempt}-${n}`);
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
        await new Promise(done => child.once('message', done).once('exit', done));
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
    const ranOut = outcome.results?.find(r => r.ranOut >= 0 && (r.failed ?? r.ranOut) === r.ranOut);
    return ranOut ? { stopped: `${ranOut.file} ${ranOut.ranOut}` } : outcome;
  });
}

// A crash or a time limit alone says little, because a busy machine can cause one. So such a job runs again by
// itself. If it stops at the same test, an ordinary run of the tests would fail there too.
async function run(jobs) {
  const outcomes = await runOnce(jobs, 0, availableParallelism());
  const again = [...outcomes.keys()].filter(i => outcomes[i].stopped);
  const second = await runOnce(again.map(i => jobs[i]), 1, 1);
  again.forEach((i, n) => {
    const { stopped } = second[n];
    if (stopped && stopped !== outcomes[i].stopped) {
      const what = jobs[i].mutant === undefined ? 'no mutant' : `mutant ${jobs[i].mutant}`;
      throw Error(
        `With ${what}, a run stopped at "${outcomes[i].stopped}" and then at "${stopped}". `
          + 'The result is unknown, so run this check again.',
      );
    }
    outcomes[i] = second[n];
  });
  if (again.length) log(`${again.length} runs stopped early, and ran again by themselves`);
  return outcomes;
}

// With no mutant: which tests pass, how long each takes, and which mutants each one reaches.
async function baseline({ dir }, files) {
  const measured = new Map();
  let left = files.map(file => ({ file, without: [] }));
  while (left.length) {
    const jobs = left.map(entry => ({
      root: dir,
      cover: true,
      // How long its slowest test takes is not known yet.
      files: [{ dir: 'dist', longest: 10_000, ...entry }],
    }));
    const outcomes = await run(jobs);
    left = left.flatMap((entry, i) => {
      const { results, stopped } = outcomes[i];
      if (results) {
        measured.set(entry.file, { ...results[0], stopped: entry.without });
        return [];
      }
      const place = Number(stopped.split(' ').at(-1));
      if (Number.isNaN(place) || entry.without.length > 2) {
        measured.set(entry.file, { file: entry.file, error: 'it stops early', tests: [] });
        return [];
      }
      return [{ ...entry, without: [...entry.without, place] }];
    });
  }
  return files.map(file => measured.get(file));
}

// The same for the slow file, with a process for each test. Counting what its tests reach would make them many
// times slower, so they count as reaching everything.
async function baselineSlow({ dir, tests }) {
  if (!tests.has(slowFile)) return [];
  const file = { dir: 'dist', file: slowFile };
  const [{ results: [{ tests: listed, error }] }] = await run([
    { root: dir, files: [{ ...file, namesOnly: true }] },
  ]);
  if (error !== undefined) return [{ file: slowFile, error, tests: [] }];
  const outcomes = await run(listed.map((_, place) => ({
    root: dir,
    files: [{ ...file, only: [place], longest: 60_000 }],
  })));
  return [{
    file: slowFile,
    stopped: [...listed.keys()].filter(place => outcomes[place].stopped),
    error: outcomes.map(o => o.results?.[0].error).find(e => e !== undefined),
    tests: listed.map((t, place) => ({
      ...t,
      ...outcomes[place].results?.[0].tests[place],
      reach: undefined,
    })),
  }];
}

// The mutants that some test catches, and the first test that catches each. `testsFor` gives the files, with their
// tests, to ask about a mutant.
async function caughtBy(dir, ids, testsFor) {
  const jobs = ids.map(mutant => ({
    root: dir,
    mutant,
    bail: true,
    files: testsFor(mutant).flatMap(({ file, tests }) => {
      const chosen = tests.filter(t => !t.reach || t.reach.has(mutant));
      if (!chosen.length) return [];
      const times = chosen.map(t => t.ms);
      const [longest, total] = [Math.max(...times), times.reduce((a, b) => a + b)];
      return [{ dir: 'dist', file, only: chosen.map(t => t.place), longest, total }];
    }).sort((a, b) => a.total - b.total),
  })).filter(job => job.files.length);
  const outcomes = await run(jobs);
  return new Map(jobs.flatMap(({ mutant }, i) => {
    const { results, stopped } = outcomes[i];
    const last = results?.at(-1);
    if (last && last.failed === undefined && last.error === undefined) return [];
    const [file, place] = stopped?.split(' ') ?? [last.file, last.failed];
    const test = testsFor(mutant).find(f => f.file === file).tests.find(t =>
      t.place === Number(place)
    );
    return [[mutant, { file, name: '(outside its tests)', ...test }]];
  }));
}

// ---- The comparison

// Two tests are the same if their code and the arguments that it uses are. So one that moved or changed its
// name is not new. A table often gives the name of a test as an argument that the code never uses.
function identify({ name, body }) {
  if (!body) return name;
  const source = ts.createSourceFile('test.js', `(${body.code})`, ts.ScriptTarget.ES2022, true);
  const words = body.code.match(/[\w$]+/g);
  const { parameters = [] } = source.statements[0]?.expression?.expression ?? {};
  const used = body.args.filter((_, i) => {
    const parameter = parameters[i]?.name;
    return !parameter || !ts.isIdentifier(parameter)
      || words.filter(word => word === parameter.text).length > 1;
  });
  const code = body.code
    .replace(/\(0, \w+_\d+\.([\w$]+)\)/g, '$1') // An imported name, which depends on the file it is in.
    .replace(/\b\w+_\d+\.([\w$]+)/g, '$1')
    .replace(/\s+/g, '')
    .replace(/,(?=[)\]}])/g, '');
  return JSON.stringify([code, used]);
}

async function comparePart({ base, old, now }, changed, part, parts) {
  ts = await load('typescript');
  const { code, mutants } = await makeMutants(now);
  for (const version of [old, now]) {
    symlinkSync(join(root, 'node_modules'), join(version.dir, 'node_modules'));
    compile(version, 'dist', code);
  }
  log(`Made ${mutants.length} mutants`);

  const toCompare = changed.old.filter(file => file !== slowFile);
  // This runs beside the rest, and nothing counts until it passes.
  const slow = baselineSlow(now).then(requirePassing);
  slow.catch(() => {}); // It is awaited below.
  const newFiles = requirePassing(
    await baseline(now, [...now.tests.keys()].filter(file => file !== slowFile)),
  );
  const hidden = newFiles.flatMap(({ file, read }) =>
    read.filter(path =>
      !/^(\.\.|dist|node_modules|src)(\/|$)/.test(path)
      && ![...now.tests.get(file).keys()].some(known => (known + '/').startsWith(path + '/'))
    ).map(path => `${file} reads ${path || 'the root'}`)
  );
  if (hidden.length) {
    throw Error(
      'This check cannot see in the code that these tests read these files, so it would not run when one '
        + 'changes. Write the start of each path as one string:\n  - ' + hidden.join('\n  - '),
    );
  }
  const oldFiles = await baseline(old, toCompare);
  log(`Ran ${newFiles.length} new and ${oldFiles.length} old test files with no mutant`);

  const known = new Set(mutants.map(m => m.id));
  const passing = files =>
    files.map(({ file, tests, always = [], error }) => ({
      file,
      tests: tests.map((t, place) => ({ ...t, file, place, key: identify(t) }))
        .filter(t => t.status === 'passed' && error === undefined)
        .map(t => ({
          ...t,
          reach: t.reach && new Set([...always, ...t.reach].filter(id => known.has(id))),
        })),
    }));
  const pick = (files, keep) => {
    const picked = files.map(({ file, tests }) => ({ file, tests: tests.filter(keep) }));
    return () => picked;
  };
  const [before, after] = [passing(oldFiles), passing(newFiles)];
  const isQuick = t => t.ms < quick;
  const isSlow = t => t.ms >= quick;
  const mine = mutants.map(m => m.id).filter((_, i) => i % parts === part - 1);

  const reached = new Set(before.flatMap(f => f.tests.flatMap(t => [...t.reach])));
  let open = mine.filter(id => reached.has(id));
  log(`The old tests to compare reach ${open.length} of ${mine.length} mutants`);
  const caught = await caughtBy(old.dir, open, pick(before, isQuick));
  open = open.filter(id => !caught.has(id));
  for (const [id, test] of await caughtBy(old.dir, open, pick(before, isSlow))) {
    caught.set(id, test);
  }
  open = [...caught.keys()];
  log(`They catch ${open.length} of those`);
  const ask = async (who, testsFor) => {
    const found = await caughtBy(now.dir, open, testsFor);
    open = open.filter(id => !found.has(id));
    log(`${open.length} of those are not caught now by ${who}`);
  };
  // Most tests are as they were, and then the same one catches the same mutant.
  const same = new Map(after.flatMap(f => f.tests).map(t => [t.key, t]));
  await ask('the same test', id => {
    const test = same.get(caught.get(id).key);
    return test ? [{ file: test.file, tests: [test] }] : [];
  });
  await ask('any other quick test', pick(after, isQuick));
  await ask('any slower test', pick(after, isSlow));
  await ask(slowFile, pick(passing(await slow), () => true));

  return {
    base,
    part,
    parts,
    mutants: mine.length,
    lost: mutants.filter(m => open.includes(m.id))
      .map(({ id, ...mutant }) => {
        const { file, name } = caught.get(id);
        return { ...mutant, caughtBefore: { file, name } };
      }),
    unbroken: await findUnbroken(now.dir, newTests(oldFiles, after, changed.now), mine),
    notCompared: await listNotCompared(old, oldFiles, changed.old),
  };
}

function requirePassing(files) {
  const broken = files.flatMap(({ file, tests, error, stopped }) => [
    ...(error === undefined ? [] : [`${file}: ${error}`]),
    ...(stopped ?? []).map(place => `${file}: ${tests[place]?.name} hangs or crashes`),
    ...tests.filter(t => t.status === 'failed').map(t => `${file}: ${t.name}: ${t.reason}`),
  ]);
  if (broken.length) {
    throw Error(
      'These tests do not pass here with no mutant, so nothing can be compared. If they pass with `just test`, '
        + 'change what they use of Jest to what the other tests use:\n  - ' + broken.join('\n  - '),
    );
  }
  return files;
}

// The tests in the changed files that no old test in those files is the same as.
function newTests(oldFiles, after, changed) {
  const left = new Map();
  for (const key of oldFiles.flatMap(f => f.tests).map(identify)) {
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  return after.filter(({ file }) => changed.includes(file)).flatMap(f => f.tests).filter(
    ({ key }) => {
      const count = left.get(key) ?? 0;
      if (count) left.set(key, count - 1);
      return !count;
    },
  );
}

// The new tests that none of these mutants breaks. Most are broken by the first few, so it tries more only
// for those that are not.
async function findUnbroken(dir, tests, mine) {
  const ids = new Set(mine);
  let left = tests.map(test => ({ test, mutants: [...test.reach].filter(id => ids.has(id)) }));
  const unbroken = [];
  for (let from = 0, size = 1; left.length; from += size, size *= 4) {
    const jobs = left.flatMap(({ test, mutants }) =>
      mutants.slice(from, from + size).map(mutant => ({
        root: dir,
        mutant,
        bail: true,
        test,
        files: [{ dir: 'dist', file: test.file, only: [test.place], longest: test.ms }],
      }))
    );
    const outcomes = await run(jobs.map(({ test: _, ...job }) => job));
    const broken = new Set(
      jobs.filter((_, i) => {
        const [result] = outcomes[i].results ?? [];
        return !result || result.failed !== undefined || result.error !== undefined;
      }).map(({ test }) => test),
    );
    left = left.filter(({ test }) => !broken.has(test));
    unbroken.push(...left.filter(({ mutants }) => mutants.length <= from + size));
    left = left.filter(({ mutants }) => mutants.length > from + size);
  }
  log(`Tried ${tests.length} new tests. ${unbroken.length} pass with every mutant here`);
  return unbroken.map(({ test: { file, place, name } }) => ({ file, place, name }));
}

// Every old test that says nothing about the new src, by name. A file that cannot load is asked for its names
// with the src that it was written for.
async function listNotCompared(old, oldFiles, changed) {
  const unread = oldFiles.filter(f => f.error !== undefined);
  const list = [
    ...unread.map(({ file, error }) => ({
      file,
      reason: `the file fails on the new src: ${error}`,
    })),
    ...changed.filter(file => file === slowFile)
      .map(file => ({
        file,
        reason: 'it is too slow to compare, and the owner reads its changes',
      })),
  ];
  const named = [];
  if (list.length) {
    // `old.dir` still holds the old src. Only the compiled code is new.
    const src = old.paths.filter(p => isSource(p) && isTypeScript(p))
      .map(path => [path, readFileSync(join(old.dir, path), 'utf8')]);
    compile(old, 'was', src);
    const outcomes = await run(list.map(({ file }) => ({
      root: old.dir,
      files: [{ dir: 'was', file, namesOnly: true }],
    })));
    list.forEach(({ file, reason }, i) => {
      const tests = outcomes[i].results?.[0].tests ?? [];
      const names = tests.length ? tests.map(t => t.name) : ['(every test in the file)'];
      named.push(...names.map(name => ({ file, name, reason })));
    });
  }
  const failed = oldFiles.filter(f => f.error === undefined).flatMap(({ file, tests, stopped }) =>
    tests.flatMap(({ name, status, reason }, place) => {
      if (stopped.includes(place)) {
        return [{ file, name, reason: 'it hangs or crashes on the new src' }];
      }
      return status === 'failed'
        ? [{ file, name, reason: `it fails on the new src: ${reason}` }]
        : [];
    })
  );
  return [...named, ...failed];
}

// ---- The result

function writeResult(result) {
  // Another job reads this file, so it names the exact commits that it is about.
  const commit = process.env.PR_HEAD_SHA || git('rev-parse', 'HEAD').trim();
  const baseBranch = process.env.GITHUB_BASE_REF || undefined;
  if (options.out) {
    writeFileSync(options.out, JSON.stringify({ commit, baseBranch, ...result }, null, 2) + '\n');
  }
}

function finish(parts) {
  const count = parts[0]?.parts;
  const places = parts.map(p => p.part).sort((a, b) => a - b);
  if (!count || places.length !== count || places.some((place, i) => place !== i + 1)) {
    throw Error(`expected the result of each part, and got parts ${places.join(', ') || 'none'}`);
  }
  if (new Set(parts.map(p => p.base)).size !== 1) throw Error('the parts compared different bases');
  const key = ({ file, place, name }) => JSON.stringify([file, place, name]);
  const unique = list => [...new Map(list.map(item => [key(item), item])).values()];
  const result = {
    base: parts[0].base,
    compared: true,
    mutants: parts.reduce((n, p) => n + p.mutants, 0),
    lost: parts.flatMap(p => p.lost),
    // Each part tried its own mutants, so a test counts only if every part lists it.
    newTestsNoMutantBreaks: unique(parts[0].unbroken)
      .filter(t => parts.every(p => p.unbroken.some(u => key(u) === key(t))))
      .map(({ file, name }) => ({ file, name })),
    oldTestsNotCompared: unique(parts.flatMap(p => p.notCompared)),
  };
  writeResult(result);
  const { lost, newTestsNoMutantBreaks: unbroken, oldTestsNotCompared: notCompared } = result;
  const lines = [
    lost.length
      ? `**Lost: ${lost.length}.** The old tests catch each of these mutants, and no test catches it now:`
      : `**No lost check** in ${result.mutants} mutants.`,
    ...groupBy(lost, m => `${m.caughtBefore.file}: ${m.caughtBefore.name}`).flatMap((
      [by, list],
    ) => [
      `- Caught before by \`${by}\``,
      ...list.map(m =>
        `  - \`${m.file}:${m.line}\` with \`${m.from}\` changed to \`${m.to || '(nothing)'}\``
      ),
    ]),
    ...(lost.length
      ? [
        '',
        'Put back what each of those tests checked, or add a test that fails with the same change to `src`. '
        + 'The old tests, with the shared code and data they used, still pass on this `src`. See "When '
        + '`lost-checks` fails" in `dev_docs/verification.md`.',
      ]
      : []),
    ...section('New tests that no mutant breaks', unbroken.map(t => `\`${t.file}: ${t.name}\``)),
    ...section(
      'Old tests that could not be compared',
      groupBy(notCompared, t => `${t.file}: ${t.reason}`).map(([why, tests]) =>
        `\`${why}\`: ${tests.map(t => `\`${t.name}\``).join(', ')}`
      ),
    ),
  ];
  console.log('\n' + lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  if (lost.length) process.exitCode = 1;
}
function section(title, items) {
  return items.length
    ? ['', `**${title}.** This does not fail the check:`, ...items.map(i => '- ' + i)]
    : [];
}

try {
  if (command === 'finish') {
    finish(inputs.map(path => JSON.parse(readFileSync(path, 'utf8'))));
  } else if (!['all', 'plan', 'part'].includes(command) || !options.base) {
    throw Error('usage: see the top of scripts/lost-checks.mjs');
  } else {
    const versions = readVersions();
    const changed = changedTests(versions);
    // A new test file has nothing to compare, but its tests must still each notice some mutant.
    const files = [...new Set([...changed.old, ...changed.now])];
    if (command !== 'part') {
      console.log(
        files.length
          ? `The tests in these files changed, or something that they read did:\n  - ${
            files.join('\n  - ')
          }`
          : 'Nothing to compare. No test changed, and nothing that a test reads did, apart from src.',
      );
    }
    if (command === 'plan' && process.env.GITHUB_OUTPUT) {
      const itself = changedPaths(versions).filter(path => ownFiles.test(path));
      const outputs = [`compare=${files.length > 0}`, `itself=${itself.length > 0}`];
      appendFileSync(process.env.GITHUB_OUTPUT, outputs.join('\n') + '\n');
    }
    if (!files.length) {
      writeResult({
        base: versions.base,
        compared: false,
        lost: [],
        newTestsNoMutantBreaks: [],
        oldTestsNotCompared: [],
      });
    } else if (command !== 'plan') {
      const [part, parts] = options.part.split('/').map(Number);
      const result = await comparePart(versions, changed, part, parts);
      if (command === 'part') writeFileSync(options.out, JSON.stringify(result));
      else finish([result]);
    }
  }
} catch (error) {
  console.error(`\nlost-checks could not finish.\n\n${error.stack}`);
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
