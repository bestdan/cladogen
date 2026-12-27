// Runs tests of one file in this process, with one mutant or bug switched on. lost-checks.mjs starts it.
// It uses Jest's own expect, mocks and table tests, without Jest's start-up time for each mutant.
const { join } = require('node:path');
const Module = require('node:module');

const modules = join(process.cwd(), 'node_modules/.pnpm/node_modules');
const fromJest = name => require(require.resolve(name, { paths: [modules] }));
const { expect } = fromJest('expect');
const { ModuleMocker } = fromJest('jest-mock');
const { bind } = fromJest('jest-each');
const mocker = new ModuleMocker(globalThis);
const dist = join(process.cwd(), 'dist');

let tests, scope, before, after;
const it = (name, run) => tests.push([[...scope, name].join(' '), run]);
it.each = (...table) => bind(it)(...table);
const describe = (name, run) => {
  scope.push(name);
  run();
  scope.pop();
};
describe.each = (...table) => bind(describe, false)(...table);
const globals = {
  expect,
  it,
  test: it,
  describe,
  beforeAll: run => before.push(run),
  afterAll: run => after.push(run),
  jest: { fn: mocker.fn.bind(mocker), spyOn: mocker.spyOn.bind(mocker) },
};
const load = Module._load;
Module._load = function(request, ...rest) {
  return request === '@jest/globals' ? globals : load.call(this, request, ...rest);
};

const run1 = async ({ file, only, bail, cover }, stryker, result) => {
  for (const key of Object.keys(require.cache)) if (key.startsWith(dist)) delete require.cache[key];
  [tests, scope, before, after] = [[], [], [], []];
  require(join(dist, file + '.js'));
  for (const run of before) await run();
  result.names = tests.map(([name]) => name);
  for (const i of only ?? tests.keys()) {
    const start = performance.now();
    if (cover) stryker.currentTestId = String(i);
    expect.setState({ assertionCalls: 0 });
    try {
      await tests[i][1]();
      if (!expect.getState().assertionCalls) result.empty.push(i);
    } catch {
      result.failed.push(i);
      if (bail) break;
    }
    result.ms[i] = performance.now() - start;
  }
  if (!only) { for (const run of after) await run(); }
};

// Runs the files in turn, and stops at the first failure if `bail` is set. `only` holds the places of the tests
// to run in a file, in order. Two tests can share a name, so names are not enough.
process.on('message', async ({ mutants, ...job }) => {
  // With a list of mutants, finds the first that the tests notice.
  for (const mutant of mutants ?? [job.mutant]) {
    const result = await runAll({ ...job, mutant });
    if (!mutants || result.error || result.failed.length || mutant === mutants.at(-1)) {
      return process.send({ ...result, mutant });
    }
  }
});
async function runAll({ files, mutant, bug, bail, cover, hitLimit = 1e6 }) {
  const stryker = globalThis.__stryker__ = { activeMutant: mutant, hitCount: 0, hitLimit };
  globalThis.__bug__ = bug;
  const result = { failed: [], names: [], empty: [], ms: [] };
  try {
    for (const { file, only } of files) {
      await run1({ file, only, bail, cover }, stryker, result);
      if (bail && result.failed.length) break;
    }
  } catch (error) {
    result.error = String(error?.stack ?? error).slice(0, 300);
  }
  if (cover) {
    const { static: always, perTest } = stryker.mutantCoverage ?? { static: {}, perTest: {} };
    result.always = Object.keys(always);
    result.covered = Object.entries(perTest).map(([i, ids]) => [Number(i), Object.keys(ids)]);
  }
  return result;
}
