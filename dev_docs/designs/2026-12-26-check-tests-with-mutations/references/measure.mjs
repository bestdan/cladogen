// Weakens a sample of assertions and counts what planted bugs and mutants notice.
//
//   node <copy of this directory>/measure.mjs <empty directory>
//
// The commit that the design names does not hold this script. So copy this directory out of the repository,
// check out that commit, and run the copy from the repository root. It needs network access for npm, copies the
// repository into the directory and changes nothing else. It takes about an hour on 12 cores. Each step
// saves its result there, so a run that stops can be started again. It writes results.csv, with every weakened
// assertion, and results-ten.csv, with up to ten at once. output.txt holds the totals that it prints.
//
// It leans on Stryker for the mutants, and on ci-status.json for which files catch each one. That file holds
// one letter for each mutant, in order, from the runs in ci-times.csv. Both runs of a file gave the same letters.
import { execFile, execFileSync, fork } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const dir = resolve(process.argv[2]);
const fast = ['catalog', 'engine', 'errors', 'fixtures', 'overhead', 'removed', 'reply'];
fast.push('representation', 'scope', 'session', 'text', 'unmodelled');
const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
async function step(name, make) {
  const file = name + '.json';
  if (!existsSync(join(dir, file))) {
    const start = Date.now();
    writeFileSync(join(dir, file), JSON.stringify(await make()));
    console.log(`${name}: ${Math.round((Date.now() - start) / 1000)} s`);
  }
  return read(file);
}
const sh = (command, ...args) =>
  execFileSync(command, args, { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });

async function run(jobs, limit = 300_000) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: availableParallelism() - 1 }, async () => {
    let child;
    while (next < jobs.length) {
      const i = next++;
      child ??= fork(join(here, 'worker.cjs'), { cwd: dir });
      results[i] = await new Promise(done => {
        const stop = () => child.kill('SIGKILL');
        const timer = setTimeout(stop, limit);
        const finish = result => {
          clearTimeout(timer);
          child.removeAllListeners();
          if (!result.failed) child = undefined;
          done({ failed: [], names: [], ...result });
        };
        child.once('message', finish).once('exit', () => finish({ error: 'stopped' }));
        child.send(jobs[i]);
      });
    }
    child?.kill();
  }));
  return results;
}
const noticed = result => result.failed.length > 0 || result.error !== undefined;

// One build in which either a Stryker mutant or a planted bug can be switched on.
const { mutants, bugs } = await step('setup', async () => {
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['archive', '--output=' + join(dir, 'repo.tar'), 'HEAD']);
  sh('tar', '-xf', 'repo.tar');
  sh('pnpm', 'install', '--frozen-lockfile');
  sh('pnpm', 'add', '-D', '@stryker-mutator/core@10.2.0', '@stryker-mutator/jest-runner@10.2.0');
  const config = JSON.parse(readFileSync(join(here, 'stryker.json'), 'utf8'));
  config.jest.config.testMatch = ['<rootDir>/dist/tests/catalog.test.js'];
  Object.assign(config, { cleanTempDir: false, tempDirName: 'stryker-tmp' });
  writeFileSync(join(dir, 'stryker.config.json'), JSON.stringify(config));
  sh('node', 'node_modules/@stryker-mutator/core/bin/stryker.js', 'run');
  const [sandbox] = readdirSync(join(dir, 'stryker-tmp'));
  cpSync(join(dir, 'stryker-tmp', sandbox, 'dist'), join(dir, 'dist'), { recursive: true });
  const ts = createRequire(join(dir, 'package.json'))('typescript');
  const compilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS };
  const { plantedBugs } = await import(pathToFileURL(join(dir, 'scripts/planted-bugs.mjs')).href);
  const bugs = plantedBugs.flatMap(rule => rule.bugs).map(([name, file, ...edits], n) => {
    let source = readFileSync(join(dir, 'src', file), 'utf8');
    for (const [text, replacement] of edits) source = source.replace(text, () => replacement);
    const { outputText } = ts.transpileModule(source, { compilerOptions });
    writeFileSync(join(dir, 'dist/src', `bug-${n}.js`), outputText);
    return { name, file: file.replace(/ts$/, 'js'), n };
  });
  for (const file of readdirSync(join(dir, 'dist/src')).filter(f => /^[a-z]+\.js$/.test(f))) {
    const path = join(dir, 'dist/src', file);
    cpSync(path, join(dir, 'dist/src', 'mutated-' + file));
    writeFileSync(
      path,
      `const bug = globalThis.__bug__;
module.exports = require(bug?.file === '${file}' ? './bug-' + bug.n : './mutated-${file}');`,
    );
  }
  const report = read('reports/mutation/mutation.json');
  const mutants = Object.entries(report.files).flatMap(([file, { mutants }]) =>
    mutants.map(m => ({
      id: m.id,
      at: `${file}:${m.location.start.line}`,
      kind: m.mutatorName,
      to: m.replacement.replace(/\s+/g, ' ').slice(0, 40),
    }))
  ).sort((a, b) => a.id - b.id);
  return { mutants, bugs };
});
const mutantById = new Map(mutants.map(m => [m.id, m]));
// The mutants that change only the wording of a message. A host can read every other part of an error.
const wording = new Set(
  Object.values(read('reports/mutation/mutation.json').files).flatMap(({ source, mutants }) =>
    mutants.filter(({ mutatorName, location: { start, end } }) =>
      mutatorName === 'StringLiteral'
      && /[a-z] /.test(
        source.split('\n').slice(start.line - 1, end.line).join(' ')
          .slice(start.column - 1, start.line === end.line ? end.column - 1 : undefined),
      )
    ).map(m => 'mutant ' + m.id)
  ),
);

// Every weakening edit, then two rounds of up to 48 of each kind, spread over the files.
const kinds = [
  'any value',
  'any error',
  'any number of calls',
  'any arguments',
  'one field unchecked',
];
kinds.push('assertion deleted', 'error detail unchecked', 'setup line deleted');
const sample = await step('sample', async () => {
  const ts = createRequire(join(dir, 'package.json'))('typescript');
  const list = [];
  for (const file of fast) {
    const source = readFileSync(join(dir, `tests/${file}.test.ts`), 'utf8');
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
    const textOf = node => node.getText(tree);
    const add = (kind, node, text) => {
      let title = null;
      for (let up = node; up && title === null; up = up.parent) {
        if (
          ts.isCallExpression(up) && /^(it|test)(\.each)?(\(|<|$)/.test(textOf(up.expression))
          && up.arguments.length >= 2 && ts.isStringLiteralLike(up.arguments[0])
        ) title = up.arguments[0].text;
      }
      const start = node.getStart(tree);
      const line = tree.getLineAndCharacterOfPosition(start).line + 1;
      const weaker = source.slice(0, start) + text + source.slice(node.end);
      const before = textOf(node).replace(/\s+/g, ' ').slice(0, 100);
      list.push({
        id: list.length,
        file,
        kind,
        line,
        title,
        before,
        weaker,
        start,
        end: node.end,
        text,
      });
    };
    const inFunction = node => {
      for (let up = node.parent; up; up = up.parent) if (ts.isFunctionLike(up)) return true;
      return false;
    };
    const visit = node => {
      if (
        ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
        && /^to[A-Z]/.test(node.expression.name.text) && textOf(node).startsWith('expect(')
      ) {
        const matcher = node.expression.name.text;
        const object = node.expression.expression;
        const not = ts.isPropertyAccessExpression(object) && object.name.text === 'not';
        const actual = textOf(not ? object.expression : object);
        const [wanted] = node.arguments;
        const loose =
          /^(toEqual|toStrictEqual|toBe|toMatchObject|toContainEqual|toContain|toHaveLength|toBeNull)$/;
        if (not ? matcher === 'toHaveProperty' : loose.test(matcher)) {
          add('any value', node, `${actual}.toBeDefined()`);
        }
        if (!not && matcher === 'toThrow' && wanted) add('any error', node, `${actual}.toThrow()`);
        if (matcher === 'toHaveBeenCalledTimes' && textOf(wanted) !== '0') {
          add('any number of calls', node, `${actual}.toHaveBeenCalled()`);
        }
        if (!not && /^toHaveBeen(Last)?CalledWith$/.test(matcher)) {
          add('any arguments', node, `${actual}.toHaveBeenCalled()`);
        }
        if (
          !not && /^(toEqual|toStrictEqual|toMatchObject)$/.test(matcher)
          && wanted && ts.isObjectLiteralExpression(wanted) && wanted.properties.length > 1
        ) {
          const drop = (node.getStart(tree) * 7919) % wanted.properties.length;
          const rest = wanted.properties.filter((_, i) => i !== drop).map(textOf);
          add('one field unchecked', node, `${actual}.toMatchObject({${rest.join(',')}})`);
        }
        if (ts.isExpressionStatement(node.parent)) {
          const alone = !ts.isBlock(node.parent.parent) && !ts.isSourceFile(node.parent.parent);
          add('assertion deleted', node.parent, alone ? '{}' : '');
        }
      }
      if (
        ts.isCallExpression(node) && textOf(node.expression) === 'refusal'
        && node.arguments.length === 2
      ) add('error detail unchecked', node, `refusal(${textOf(node.arguments[0])})`);
      if (
        ts.isExpressionStatement(node) && inFunction(node)
        && !/expect\(|^(it|test|describe)\b|^refuse|^returns/.test(textOf(node))
      ) add('setup line deleted', node, '');
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  const picked = new Set();
  for (let seed of [20261226, 777001]) {
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const round = [];
    for (const kind of kinds) {
      const queues = fast.map(file =>
        list.filter(v => v.kind === kind && v.file === file && !picked.has(v))
          .map(v => [random(), v]).sort(([a], [b]) => a - b).map(([, v]) => v)
      );
      for (let taken = 0; taken < 48 && queues.some(q => q.length);) {
        for (const queue of queues) {
          if (queue.length && taken < 48 && ++taken) round.push(queue.pop());
        }
      }
    }
    for (const v of round) picked.add(v);
  }
  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
  };
  for (const v of picked) {
    const { outputText } = ts.transpileModule(v.weaker, { compilerOptions });
    writeFileSync(join(dir, 'dist/tests', `weak-${v.id}.js`), outputText);
    delete v.weaker;
  }
  console.log(`${picked.size} of ${list.length} possible weakenings`);
  return [...picked];
});

const base = await step('base', () => run(fast.map(f => ({ file: f + '.test' }))));
if (base.some(noticed)) throw Error('a test fails with nothing changed');
const names = Object.fromEntries(fast.map((f, i) => [f, base[i].names]));
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const passes = await step('passes', () => run(sample.map(v => ({ file: 'weak-' + v.id }))));
const weak = sample.filter((_, i) => !noticed(passes[i]) && !passes[i].empty).map(v => {
  const title = v.title === null ? null : new RegExp(
    `(^| )${escape(v.title).replace(/%[a-z]/g, '.*').replace(/\\\$\w+/g, '.*')}$`,
    's',
  );
  return { ...v, only: names[v.file].filter(name => !title || title.test(name)) };
});

// What only one file catches, and with which tests. Nothing else can be lost by changing one file.
const files = [...fast, 'independent'];
const bugRuns = bugs.flatMap(bug => files.map(f => ({ bug, file: f + '.test' })));
const byBug = await step('bugs', () => run(bugRuns));
const status = JSON.parse(readFileSync(join(here, 'ci-status.json'), 'utf8'));
const catchers = i => Object.keys(status).filter(f => 'KT'.includes(status[f][i]));
const mutantRuns = mutants.flatMap(({ id }, i) => {
  const by = catchers(i);
  return by.length > 1 ? [] : [{ mutant: id, file: (by[0] ?? 'unmodelled') + '.test' }];
});
const byMutant = await step('mutants', () => run(mutantRuns));
const caught = new Map();
const note = (key, { file }, { failed }) => {
  for (const name of failed) caught.set(key, [...(caught.get(key) ?? []), [file, name]]);
};
bugRuns.forEach((job, i) => note('bug ' + job.bug.n, job, byBug[i]));
mutantRuns.forEach((job, i) => note('mutant ' + job.mutant, job, byMutant[i]));

const pairs = weak.flatMap(v =>
  [...caught].filter(([, by]) => by.every(([f, n]) => f === v.file + '.test' && v.only.includes(n)))
    .map(([key]) => ({ v: v.id, key }))
);
const active = key => {
  const [kind, id] = key.split(' ');
  return kind === 'bug' ? { bug: bugs[id] } : { mutant: id };
};
const only = new Map(weak.map(v => [v.id, v.only]));
const scored = await step(
  'scored',
  () => run(pairs.map(({ v, key }) => ({ ...active(key), file: 'weak-' + v, only: only.get(v) }))),
);
const missed = pairs.filter((_, i) => !noticed(scored[i]));

// A miss counts only if no other file catches it.
const fileOf = new Map(weak.map(v => [v.id, v.file]));
const others = [...new Set(missed.map(m => m.key))].flatMap(key => {
  const own = fileOf.get(missed.find(m => m.key === key).v);
  return ['reuse', 'independent', 'unmodelled']
    .filter(f => f !== own && (f === 'reuse' || key.startsWith('mutant')))
    .map(f => ({ key, ...active(key), file: f + '.test', hitLimit: 1e9 }));
});
const rest = await step('others', () => run(others));
const elsewhere = new Set(others.filter((_, i) => noticed(rest[i])).map(o => o.key));
const lost = missed.filter(m => !elsewhere.has(m.key));

// The simplest check compares only the edited file, so it also reports what another file still catches.
// Leaves out unmodelled, which is slow and has no result from CI.
const quick = fast.filter(f => status[f]);
const inOwnFile = mutants.flatMap(({ id }, i) =>
  wording.has('mutant ' + id)
    ? []
    : quick.filter(f => 'KT'.includes(status[f][i])).map(f => ({ mutant: id, file: f + '.test' }))
);
const byOwnFile = await step('own', () => run(inOwnFile));
const ownPairs = weak.flatMap(v =>
  inOwnFile.filter((job, i) =>
    job.file === v.file + '.test' && byOwnFile[i].failed.length
    && byOwnFile[i].failed.every(name => v.only.includes(name))
  ).map(({ mutant }) => ({ v: v.id, key: 'mutant ' + mutant }))
);
const ownScored = await step(
  'own-scored',
  () =>
    run(ownPairs.map(({ v, key }) => ({ ...active(key), file: 'weak-' + v, only: only.get(v) }))),
);
const lostHere = new Set(ownPairs.filter((_, i) => !noticed(ownScored[i])).map(m => m.v));
const perEdit = Object.values(
  Object.groupBy(ownPairs.filter((_, i) => !noticed(ownScored[i])), m => m.v),
).map(list => list.length).sort((a, b) => a - b);
console.log('mutants lost by each edit that is held:', {
  half: perEdit[Math.floor(perEdit.length / 2)],
  'nine in ten': perEdit[Math.floor(perEdit.length * 0.9)],
  most: perEdit.at(-1),
});
const reallyLost = new Set(
  lost.filter(m => m.key.startsWith('mutant') && !wording.has(m.key)).map(m => m.v),
);
const judged = weak.filter(v => quick.includes(v.file));
console.log('Comparing only the edited file, without message wording:', {
  edits: judged.length,
  'held, and protection was lost': judged.filter(v => lostHere.has(v.id) && reallyLost.has(v.id))
    .length,
  'held, but another file still catches it':
    judged.filter(v => lostHere.has(v.id) && !reallyLost.has(v.id)).length,
  'missed': judged.filter(v => !lostHere.has(v.id) && reallyLost.has(v.id)).length,
});

// Ten of the edits in one file at once, five times for each file that alone catches something.
const caughtOnlyBy = file =>
  [...caught].filter(([, by]) => by.every(([f]) => f === file + '.test'));
const many = await step('many', async () => {
  const ts = createRequire(join(dir, 'package.json'))('typescript');
  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
  };
  let seed = 10;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const sets = fast.flatMap(file =>
    Array.from({ length: 5 }, (_, n) => {
      const chosen = [];
      const queue = weak.filter(v => v.file === file).map(v => [random(), v])
        .sort(([a], [b]) => a - b).map(([, v]) => v);
      for (const v of queue) {
        const apart = chosen.every(c => c.end <= v.start || v.end <= c.start);
        if (apart && chosen.length < 10) chosen.push(v);
      }
      let source = readFileSync(join(dir, `tests/${file}.test.ts`), 'utf8');
      for (const v of chosen.toSorted((a, b) => b.start - a.start)) {
        source = source.slice(0, v.start) + v.text + source.slice(v.end);
      }
      const { outputText } = ts.transpileModule(source, { compilerOptions });
      writeFileSync(join(dir, 'dist/tests', `many-${file}-${n}.js`), outputText);
      return { file, n, ids: chosen.map(v => v.id) };
    })
  ).filter(({ file }) => caughtOnlyBy(file).length);
  const plain = await run(sets.map(({ file, n }) => ({ file: `many-${file}-${n}` })));
  const usable = sets.filter((_, i) => !noticed(plain[i]) && !plain[i].empty);
  const jobs = usable.flatMap(({ file, n }) =>
    caughtOnlyBy(file).map(([key]) => ({ key, ...active(key), file: `many-${file}-${n}` }))
  );
  const results = await run(jobs);
  return usable.map(set => ({
    ...set,
    lost: jobs.filter((job, i) => job.file === `many-${set.file}-${set.n}` && !noticed(results[i]))
      .map(job => job.key),
  }));
});
const unsettled = [...new Set(many.flatMap(set => set.lost))]
  .flatMap(key => ['reuse', 'independent', 'unmodelled'].map(f => ({ key, f })))
  .filter(({ key, f }) => f === 'reuse' || key.startsWith('mutant'));
const settled = await step(
  'many-others',
  () => run(unsettled.map(({ key, f }) => ({ ...active(key), file: f + '.test', hitLimit: 1e9 }))),
);
const rescued = new Map();
unsettled.forEach(({ key, f }, i) => {
  if (noticed(settled[i])) rescued.set(key, [...(rescued.get(key) ?? []), f]);
});
for (const set of many) {
  set.lost = set.lost.filter(key => !(rescued.get(key) ?? []).some(f => f !== set.file));
}

const clean = join(dir, 'clean');
// The rest of what test-integrity does today: compile, then compare which code the tests run.
async function coverage(name, file, source) {
  const copy = join(dir, 'copies', name);
  mkdirSync(copy, { recursive: true });
  for (const entry of readdirSync(clean)) {
    if (!['dist', 'tests', 'node_modules'].includes(entry)) {
      cpSync(join(clean, entry), join(copy, entry), { recursive: true });
    }
  }
  cpSync(join(clean, 'tests'), join(copy, 'tests'), { recursive: true });
  symlinkSync(join(dir, 'node_modules'), join(copy, 'node_modules'));
  if (file) writeFileSync(join(copy, `tests/${file}.test.ts`), source);
  const node = (...args) =>
    new Promise(done =>
      execFile(process.execPath, args, { cwd: copy, maxBuffer: 1 << 28 }, error => done(!error))
    );
  const tsc = join(dir, 'node_modules/typescript/bin/tsc');
  if (!await node(tsc, '-p', 'tsconfig.test.json', '--inlineSourceMap')) return 'does not compile';
  const flags = ['--coverage', '--coverageProvider=babel', '--coverageReporters=json'];
  flags.push('--collectCoverageFrom=<rootDir>/dist/src/**/*.js', '--coverageDirectory=coverage');
  if (!await node(join(dir, 'node_modules/jest/bin/jest.js'), '--runInBand', ...flags)) {
    return 'a test fails';
  }
  const report = JSON.parse(readFileSync(join(copy, 'coverage/coverage-final.json'), 'utf8'));
  rmSync(copy, { recursive: true });
  return Object.values(report).flatMap(({ path, s, b, statementMap, branchMap }) => [
    ...Object.keys(s).filter(i => s[i]).map(i =>
      `${relative(copy, path)}:${statementMap[i].start.line} statement ${i}`
    ),
    ...Object.entries(b).flatMap(([i, counts]) =>
      counts.flatMap((count, n) =>
        count ? [`${relative(copy, path)}:${branchMap[i].loc.start.line} branch ${i}.${n}`] : []
      )
    ),
  ]);
}
const today = await step('today', async () => {
  mkdirSync(clean, { recursive: true });
  sh('tar', '-xf', 'repo.tar', '-C', 'clean');
  const edited = (file, edits) => {
    let source = readFileSync(join(clean, `tests/${file}.test.ts`), 'utf8');
    for (const { start, end, text } of edits.toSorted((a, b) => b.start - a.start)) {
      source = source.slice(0, start) + text + source.slice(end);
    }
    return source;
  };
  const jobs = [
    ...weak.filter(v => lost.some(m => m.v === v.id)).map(v => [`one-${v.id}`, v.file, [v]]),
    ...many.filter(set => set.lost.length).map(({ file, n, ids }) => [
      `ten-${file}-${n}`,
      file,
      ids.map(id => weak.find(v => v.id === id)),
    ]),
  ];
  const before = await coverage('base');
  const results = {};
  await Promise.all(Array.from({ length: Math.ceil(availableParallelism() / 3) }, async () => {
    for (let job; (job = jobs.shift());) {
      const [name, file, edits] = job;
      const after = await coverage(name, file, edited(file, edits));
      const now = new Set(after);
      results[name] = typeof after === 'string' ? [after] : before.filter(key => !now.has(key));
    }
  }));
  return results;
});

const quote = text => `"${String(text).replaceAll('"', '""')}"`;
const lines = ['file,line,edit,noticed by,planted bugs,coverage lost,mutants,assertion'];
const totals = {};
for (const v of weak) {
  const keys = lost.filter(m => m.v === v.id).map(m => m.key);
  const planted = keys.filter(k => k.startsWith('bug')).map(k => active(k).bug.name);
  const mutated = keys.filter(k => k.startsWith('mutant')).map(k => mutantById.get(k.slice(7)));
  const text = keys.every(k => wording.has(k));
  const uncovered = today[`one-${v.id}`] ?? [];
  const by = !keys.length
    ? 'nothing'
    : planted.length || uncovered.length
    ? 'today'
    : `mutants only (${text ? 'text' : 'behaviour'})`;
  totals[by] = (totals[by] ?? 0) + 1;
  const list = mutated.map(m => `${m.at} ${m.kind} to ${m.to}`).join('; ');
  lines.push(
    [
      v.file,
      v.line,
      v.kind,
      by,
      quote(planted.join('; ')),
      quote(uncovered.join('; ')),
      quote(list),
      quote(v.before),
    ].join(),
  );
}
writeFileSync(join(dir, 'results.csv'), lines.join('\n') + '\n');
console.log(weak.length, 'weakenings that still pass', totals);

const tens = {};
const tenLines = ['file,set,edited lines,noticed by,planted bugs,coverage lost,mutants'];
for (const { file, n, ids, lost: keys } of many) {
  const planted = keys.filter(k => k.startsWith('bug')).map(k => active(k).bug.name);
  const mutated = keys.filter(k => k.startsWith('mutant'));
  const uncovered = today[`ten-${file}-${n}`] ?? [];
  const by = !keys.length
    ? 'nothing'
    : planted.length || uncovered.length
    ? 'today'
    : `mutants only (${mutated.every(k => wording.has(k)) ? 'text' : 'behaviour'})`;
  tens[by] = (tens[by] ?? 0) + 1;
  const at = ids.map(id => weak.find(v => v.id === id).line).join(' ');
  const list = mutated.map(k => mutantById.get(k.slice(7))).map(m =>
    `${m.at} ${m.kind} to ${m.to}`
  );
  const cells = [planted, uncovered, list].map(cell => quote(cell.join('; ')));
  tenLines.push([file, n, at, by, ...cells].join());
}
writeFileSync(join(dir, 'results-ten.csv'), tenLines.join('\n') + '\n');
console.log(many.length, 'sets of up to ten edits to one file', tens);
