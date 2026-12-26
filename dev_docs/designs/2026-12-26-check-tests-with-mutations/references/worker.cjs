// Runs one test file in this process, with one mutant or planted bug switched on. measure.mjs starts it.
// It uses Jest's own expect, mocks and table tests, without Jest's start-up time for each file.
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

process.on('message', async ({ file, mutant, bug, only, hitLimit = 1e6 }) => {
  for (const key of Object.keys(require.cache)) if (key.startsWith(dist)) delete require.cache[key];
  // Stryker's instrumented code reads this, and throws once a mutant has looped too often.
  globalThis.__stryker__ = { activeMutant: mutant, hitCount: 0, hitLimit };
  globalThis.__bug__ = bug;
  [tests, scope, before, after] = [[], [], [], []];
  const result = { failed: [], names: [], empty: 0 };
  try {
    require(join(dist, 'tests', file + '.js'));
    for (const run of before) await run();
    for (const [name, run] of tests) {
      result.names.push(name);
      if (only && !only.includes(name)) continue;
      expect.setState({ assertionCalls: 0 });
      try {
        await run();
        if (!expect.getState().assertionCalls) result.empty++;
      } catch {
        result.failed.push(name);
      }
    }
    for (const run of after) await run();
  } catch (error) {
    result.error = String(error?.stack ?? error).slice(0, 300);
  }
  process.send(result);
});
