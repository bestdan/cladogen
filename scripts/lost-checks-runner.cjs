// Runs test files in this process, with at most one mutant switched on. scripts/lost-checks-run.mjs starts it and
// sends it jobs. It uses the parts that Jest runs tests with, but starts none of the rest for each mutant.
const fs = require('node:fs');
const { dirname, join, relative, resolve } = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { inspect } = require('node:util');
const { compileFunction } = require('node:vm');
const circus = require('jest-circus');
const { ModuleMocker } = require('jest-mock');
const { jestExpect } = require(
  require.resolve('@jest/expect', { paths: [dirname(require.resolve('jest-circus'))] }),
);

// The mutated code reads which mutant is on from here, and counts each time it reaches one.
const stryker = globalThis.__stryker__ = {};
const progress = fs.openSync(process.argv[2], 'w');
const mocker = new ModuleMocker(globalThis);
const supported = ['fn', 'spyOn', 'mocked', 'isMockFunction', 'replaceProperty'];
const all = ['clearAllMocks', 'resetAllMocks', 'restoreAllMocks'];
const jest = new Proxy({
  ...Object.fromEntries(supported.map(name => [name, mocker[name].bind(mocker)])),
  ...Object.fromEntries(all.map(name => [name, () => void mocker[name]()])),
}, {
  get(target, name) {
    if (name in target || typeof name === 'symbol') return target[name];
    throw Error(`lost-checks cannot run a test that uses jest.${name}`);
  },
});

let test; // The place of the running test in its file, or undefined outside one.
let steps = 0;
let bodies;
let stopAtFailure;

// Written at once, so that it is there to read if a test never ends.
function report(at) {
  fs.writeSync(progress, `${at} ${++steps}`.padEnd(24), 0);
}

// Notes the code of each test and the arguments that it gets from a table, because a name is not enough to
// recognise a test.
function noting(add) {
  return new Proxy(add, {
    get: (target, name) =>
      typeof target[name] === 'function' && name !== 'bind' ? noting(target[name]) : target[name],
    apply(target, self, args) {
      const i = args.findLastIndex(arg => typeof arg === 'function');
      const result = target.apply(self, i < 1 ? args : args.with(i, noted(args[i])));
      return typeof result === 'function' ? noting(result) : result;
    },
  });
}
function noted(body) {
  function run(...args) {
    if (bodies && test !== undefined) {
      bodies[test] = { code: String(body), args: args.map(describeValue) };
    }
    return body.apply(this, args);
  }
  return Object.defineProperty(run, 'length', { value: body.length });
}
function describeValue(value) {
  const code = [];
  const collect = (_, v) => {
    if (typeof v === 'function') code.push(String(v));
    return typeof v === 'bigint' ? String(v) : v;
  };
  try {
    JSON.stringify(value, collect);
  } catch {
    // A value that refers to itself. What inspect shows is enough.
  }
  return [inspect(value, { depth: 20, maxArrayLength: null, maxStringLength: null }), ...code]
    .join('\n');
}

const globals = {
  ...circus,
  it: noting(circus.it),
  test: noting(circus.test),
  expect: jestExpect,
  jest,
};

// Every run needs fresh modules, and compiling them is most of the work. So this keeps the compiled code.
const compiled = new Map();
let loaded;
function load(file) {
  const known = loaded.get(file);
  if (known) return known.exports;
  if (!compiled.has(file)) {
    const names = ['exports', 'require', 'module', '__filename', '__dirname'];
    compiled.set(file, compileFunction(fs.readFileSync(file, 'utf8'), names, { filename: file }));
  }
  const module = { exports: {} };
  loaded.set(file, module);
  const at = dirname(file);
  const requireFrom = request => {
    if (request === '@jest/globals') return globals;
    if (!request.startsWith('.')) return require(require.resolve(request, { paths: [at] }));
    const path = resolve(at, request);
    const found = [path, path + '.js', join(path, 'index.js')]
      .find(f => compiled.has(f) || fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    if (!found) throw Error(`cannot find ${request} from ${file}`);
    return found.endsWith('.js') ? load(found) : require(found);
  };
  compiled.get(file).call(module.exports, module.exports, requireFrom, module, file, at);
  return module.exports;
}

// Which files of the repository the tests read, so that the check knows when one of them changes.
const read = new Set();
const later = ['readFile', 'open', 'readdir'];
for (
  const [from, name] of [
    ...['readFileSync', 'openSync', 'readdirSync', 'createReadStream', ...later].map(n => [fs, n]),
    ...later.map(n => [fs.promises, n]),
  ]
) {
  const original = from[name];
  from[name] = function(path, ...rest) {
    if (bodies && (typeof path === 'string' || path instanceof URL)) {
      read.add(relative(process.cwd(), typeof path === 'string' ? resolve(path) : path.pathname));
    }
    return original.call(this, path, ...rest);
  };
}

// Jest gives each file its own copy of these. Here a mutant could change them for the files that follow.
const shared = [Object, Array, Function, String, Number, Map, Set, Promise, Error]
  .flatMap(type => [type, type.prototype]).concat(globalThis);
const own = shared.map(target => new Set(Reflect.ownKeys(target)));
function removeLeftovers() {
  shared.forEach((target, i) => {
    for (const key of Reflect.ownKeys(target)) if (!own[i].has(key)) delete target[key];
  });
}

const collect = block =>
  block.children.flatMap(child => child.type === 'test' ? [child] : collect(child));
const nameOf = t => t.parent?.parent ? `${nameOf(t.parent)} ${t.name}` : t.name;
let tests;
let startedAt;
let running = false;

circus.addEventHandler(event => {
  if (event.name === 'test_started') {
    test = tests.indexOf(event.test);
    report(test);
    stryker.currentTestId = String(test);
    stryker.hitCount = 0;
    startedAt = performance.now();
    jestExpect.setState({ assertionCalls: 0, numPassingAsserts: 0 });
  } else if (event.name === 'test_done') {
    event.test.errors.push(...jestExpect.extractExpectedAssertionsErrors().map(e => e.error));
    // The mutated code gives up after reaching the mutant too often. Only a longer run can say what that means.
    event.test.ranOut = stryker.hitCount > stryker.hitLimit
      || event.test.errors.some(e => /^Exceeded timeout of/.test([e].flat()[0]?.message));
    event.test.ms = performance.now() - startedAt;
    if (stopAtFailure && event.test.errors.length) { for (const t of tests) t.mode = 'skip'; }
    test = stryker.currentTestId = undefined;
    report('outside');
  }
});
for (const name of ['unhandledRejection', 'uncaughtException']) {
  process.on(name, error => {
    if (running) return circus.getState().unhandledErrors.push(error);
    // A fault in this file, not in a test. The check reports a process that stops.
    console.error(error);
    process.exit(1);
  });
}

const firstLine = error => String([error].flat()[0]?.message ?? error).split('\n')[0].slice(0, 300);

// `only` holds the places of the tests to run, and `without` those to leave out. Two tests can share a name, so
// names are not enough.
async function runFile({ dir, file, only, without = [], namesOnly }) {
  loaded = new Map();
  tests = [];
  circus.resetState();
  report('outside');
  try {
    load(join(process.cwd(), dir, file.replace(/tsx?$/, 'js')));
  } catch (error) {
    return { tests, error: firstLine(error) };
  }
  tests = collect(circus.getState().rootDescribeBlock);
  if (namesOnly) return { tests };
  const wanted = new Set(only ?? tests.keys());
  tests.forEach((t, i) => {
    if (!wanted.has(i) || without.includes(i)) t.mode = 'skip';
  });
  running = true;
  await circus.run();
  // A rejected promise that nobody waits for is reported only now.
  await nextTurn();
  running = false;
  mocker.restoreAllMocks();
  const [error] = circus.getState().unhandledErrors;
  return { tests, error: error && firstLine(error) };
}

process.on('message', async ({ root, files, mutant, cover, bail, hitLimit = Infinity }) => {
  process.chdir(root);
  const results = [];
  for (const [i, job] of files.entries()) {
    Object.assign(stryker, {
      activeMutant: mutant,
      counting: cover,
      mutantCoverage: { static: {}, perTest: {} },
      hitCount: 0,
      hitLimit,
      currentTestId: undefined,
    });
    bodies = cover ? [] : undefined;
    read.clear();
    stopAtFailure = bail;
    test = undefined;
    fs.writeSync(progress, String(i).padEnd(8), 24);
    const { tests: ran, error } = await runFile(job);
    removeLeftovers();
    const failed = ran.findIndex(t => t.errors.length);
    const result = {
      file: job.file,
      error,
      count: ran.length,
      failed: failed < 0 ? undefined : failed,
      ranOut: ran.findIndex(t => t.ranOut),
    };
    if (!bail) {
      const { static: always, perTest } = stryker.mutantCoverage;
      result.always = Object.keys(always);
      result.read = [...read];
      result.tests = ran.map((t, place) => ({
        name: nameOf(t),
        status: t.errors.length ? 'failed' : t.status === 'done' ? 'passed' : 'skipped',
        reason: t.errors.length ? firstLine(t.errors[0]) : undefined,
        ms: t.ms,
        body: bodies?.[place],
        reach: Object.keys(perTest[place] ?? {}),
      }));
    }
    results.push(result);
    if (bail && (error !== undefined || failed >= 0)) break;
  }
  process.send(results);
});
process.on('disconnect', () => process.exit());
process.send('ready');
