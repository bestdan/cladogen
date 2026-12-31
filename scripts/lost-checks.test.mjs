// Runs scripts/lost-checks.mjs on small libraries, each with an old and a new version of its tests.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { startRunner } from './lost-checks-run.mjs';

const script = resolve('scripts/lost-checks.mjs');
const temp = mkdtempSync(join(tmpdir(), 'lost-checks-test-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const library = {
  'src/errors.ts': `
    export class ReadError extends Error {
      readonly code: string;
      readonly stage: string;
      constructor(code: string, stage: string, reason: string) {
        super(reason);
        this.code = code;
        this.stage = stage;
      }
    }`,
  'src/index.ts': `
    import { ReadError } from './errors';
    function refuse(code: string, reason: string): never {
      throw new ReadError(code, 'validate', reason);
    }
    export function pay(price: number, share = 0) {
      if (share > 1) refuse('bad_share', 'excessive');
      return price * (1 - share);
    }
    export const greet = (name: string) => 'dear ' + name;`,
};
const imports = `
  import { expect, it, beforeEach, jest } from '@jest/globals';
  import { greet, pay } from '../src';`;
const pays = `it('pays', () => { expect(pay(10, 0.5)).toBe(5); });`;
const runsOnly = `it('pays', () => { expect(pay(10, 0.5)).toBeDefined(); });`;
const caught = (share, assertion) => `
  it('refuses', () => {
    let error: any;
    try { pay(10, ${share}); } catch (e) { error = e; }
    ${assertion}
  });`;

let count = 0;
const run = (cwd, ...args) =>
  new Promise(done => {
    const env = {
      ...process.env,
      GITHUB_STEP_SUMMARY: '',
      GITHUB_OUTPUT: join(cwd, '.git/output'),
    };
    execFile(process.execPath, [script, ...args], { cwd, env }, (error, stdout, stderr) => {
      done({ status: error ? error.code : 0, log: stdout + stderr });
    });
  });
function repository(old, now) {
  const dir = join(temp, String(count++));
  const write = files => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (content === null) rmSync(join(dir, path));
      else writeFileSync(join(dir, path), content);
    }
  };
  write({ ...library, ...old });
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
    });
  git('init', '--quiet', '--initial-branch=old');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--message=old');
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  write(now);
  return dir;
}
// Compares the old files with the new ones. A null takes a file away.
async function compare(old, now, ...args) {
  const dir = repository(old, now);
  const out = join(dir, 'result.json');
  const { status, log } = await run(dir, 'all', '--base', 'HEAD', '--out', out, ...args);
  return {
    status,
    log,
    result: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : undefined,
  };
}
const passes = ({ status, log, result }) => {
  assert.equal(status, 0, log);
  assert.deepEqual(result.lost, []);
};

describe('lost-checks', { concurrency: 4 }, () => {
  it('fails when an assertion gets weaker, and names the mutant and the old test', async () => {
    const { status, log, result } = await compare(
      { 'tests/pay.test.ts': imports + pays },
      { 'tests/pay.test.ts': imports + runsOnly },
    );
    assert.equal(status, 1, log);
    assert.match(log, /Caught before by `tests\/pay\.test\.ts: pays`/);
    const lost = result.lost.find(m => m.to === 'price / (1 - share)');
    assert.deepEqual(lost, {
      file: 'src/index.ts',
      line: 8,
      from: 'price * (1 - share)',
      to: 'price / (1 - share)',
      caughtBefore: { file: 'tests/pay.test.ts', name: 'pays' },
    });
  });

  it('passes when another file still catches the same mutants', async () => {
    passes(
      await compare(
        { 'tests/pay.test.ts': imports + pays, 'tests/other.test.ts': imports + pays },
        { 'tests/pay.test.ts': imports + runsOnly },
      ),
    );
  });

  it('knows a test that moved or changed its name by its body', async () => {
    const table = name => `
      it.each([['${name}', 4, 2]])('halves %s', (_, price, half) => {
        // A comment and the layout do not matter.
        expect(pay(price, 0.5)).toBe(half);
      });`;
    // Nothing breaks this one, so it would be listed if it counted as new.
    const idle = name => `it('${name}', () => { expect(1).toBe(1); });`;
    const outcome = await compare(
      { 'tests/pay.test.ts': imports + pays + table('four') + idle('idle') },
      {
        'tests/pay.test.ts': null,
        'tests/deep/moved.test.ts': imports.replace('../src', '../../src/index')
          + pays.replace("'pays'", "'pays half'")
          + table('an even price') + idle('renamed'),
      },
    );
    passes(outcome);
    assert.deepEqual(outcome.result.newTestsNoMutantBreaks, []);
  });

  it('counts two tests with one name and one body once each', async () => {
    const idle = `it('idle', () => { expect(1).toBe(1); });`;
    const outcome = await compare(
      { 'tests/pay.test.ts': imports + pays + idle },
      { 'tests/pay.test.ts': imports + pays + idle + idle },
    );
    passes(outcome);
    assert.deepEqual(outcome.result.newTestsNoMutantBreaks, [
      { file: 'tests/pay.test.ts', name: 'idle' },
    ]);
  });

  it('lists a new test that no mutant breaks, and not one that a mutant does', async () => {
    const row = `
      it.each([[4, 2], [0, 0]])('halves %s', (price, half) => {
        let paid;
        try { paid = pay(price, 0.5); } catch {}
        expect(paid === half || half === 0).toBe(true);
      });`;
    const outcome = await compare(
      { 'tests/pay.test.ts': imports + pays },
      { 'tests/pay.test.ts': imports + pays, 'tests/new.test.ts': imports + row },
    );
    passes(outcome);
    assert.deepEqual(outcome.result.newTestsNoMutantBreaks, [
      { file: 'tests/new.test.ts', name: 'halves 0' },
    ]);
  });

  it('has nothing to compare when only src or an unread file changes', async () => {
    const outcome = await compare(
      { 'tests/pay.test.ts': `// See 'dev_docs/a.md'.\n// And dev_docs/b.md.` + imports + pays },
      {
        'src/index.ts': library['src/index.ts'] + '// changed',
        'README.md': 'changed',
        'dev_docs/b.md': 'changed',
      },
    );
    passes(outcome);
    assert.equal(outcome.result.compared, false);
    assert.match(outcome.log, /Nothing to compare/);
  });

  it('plans which jobs CI needs', async () => {
    const plan = async now => {
      const dir = repository({ 'tests/pay.test.ts': imports + pays, 'package.json': '{}' }, now);
      const { status, log } = await run(dir, 'plan', '--base', 'HEAD', '--out', 'result.json');
      assert.equal(status, 0, log);
      const outputs = readFileSync(join(dir, '.git/output'), 'utf8').trim().split('\n');
      return [...outputs, existsSync(join(dir, 'result.json'))];
    };
    const itself = await plan({ 'package.json': '{"private":true}' });
    assert.deepEqual(itself, ['compare=false', 'itself=true', true]);
    const tests = await plan({ 'tests/pay.test.ts': imports + runsOnly });
    assert.deepEqual(tests, ['compare=true', 'itself=false', false]);
  });

  it('runs the old tests with the shared code and data that they had', async () => {
    const test = `${imports}
      import { readFileSync } from 'node:fs';
      import { key } from './shared/keys';
      const read = (name: string) => readFileSync(\`data/prices/\${name}.txt\`, 'utf8');
      it('pays the key', () => { expect(pay(Number(read('one')), key.share)).toEqual(key.half); });`;
    const files = (half, price) => ({
      'tests/pay.test.ts': test,
      'tests/shared/keys.ts': `export { key } from './values';`,
      'tests/shared/values.ts':
        `import { expect } from '@jest/globals'; export const key = { share: 0.5, half: ${half} };`,
      'data/prices/one.txt': price,
    });
    const weaker = await compare(files('5', '10'), files('expect.anything()', '10'));
    assert.equal(weaker.status, 1, weaker.log);
    const moved = await compare(files('5', '10'), files('6', '12'));
    passes(moved);
    assert.equal(moved.result.compared, true);
    assert.deepEqual(moved.result.oldTestsNotCompared, []);
  });

  it('refuses a test that reads a file which the code does not show', async () => {
    const hidden = `${imports}
      import { readFileSync } from 'node:fs';
      it('reads', () => { expect(readFileSync(['data', 'one.txt'].join('/'), 'utf8')).toBe('1'); });`;
    const later = `${imports}
      import { readFile } from 'node:fs/promises';
      it('reads', async () => { expect(await readFile(['data', 'one.txt'].join('/'), 'utf8')).toBe('1'); });`;
    for (const test of [hidden, later]) {
      const { status, log, result } = await compare(
        { 'tests/pay.test.ts': imports + pays, 'data/one.txt': '1' },
        { 'tests/read.test.ts': test },
      );
      assert.equal(status, 1);
      assert.match(log, /tests\/read\.test\.ts reads data\/one\.txt/);
      assert.equal(result, undefined);
    }
    // A file in the root needs a slash too, as the message says.
    const root = path => `${imports}
      import { readFileSync } from 'node:fs';
      it('reads', () => { expect(readFileSync('${path}', 'utf8')).toBe('{}'); });`;
    const reads = path => compare({ 'package.json': '{}' }, { 'tests/read.test.ts': root(path) });
    assert.match((await reads('package.json')).log, /such as '\.\/package\.json'/);
    passes(await reads('./package.json'));
  });

  it('ignores the wording of a message, with or without a space, and nothing else', async () => {
    const old = assertion => ({ 'tests/pay.test.ts': imports + caught(2, assertion) });
    const weak = `expect(error.code).toBe('bad_share');`;
    passes(await compare(old(`${weak} expect(error.message).toBe('excessive');`), old(weak)));
    const stage = await compare(old(`${weak} expect(error.stage).toBe('validate');`), old(weak));
    assert.deepEqual(stage.result.lost.map(m => m.from), ["'validate'"], stage.log);
    // This string has a space, but it is a value and not a message.
    const greets = to => ({ 'tests/greet.test.ts': `${imports} it('greets', () => { ${to} });` });
    const value = await compare(
      greets(`expect(greet('Al')).toBe('dear Al');`),
      greets(`expect(greet('Al')).toContain('Al');`),
    );
    assert.deepEqual(value.result.lost.map(m => m.from), ["'dear '"], value.log);
  });

  it('lists old tests that say nothing about the new src, by name', async () => {
    const outcome = await compare(
      {
        'tests/pay.test.ts': imports + pays,
        // One fails on the new src. The other file cannot load, because it calls greet at once.
        'tests/greet.test.ts': `${imports}
          const all = [greet('Al'), greet('Bo')];
          it.each(all)('greets %s', text => { expect(text).toContain('dear'); });`,
      },
      {
        'src/index.ts': library['src/index.ts'].replace('greet', 'welcome')
          .replace('price *', 'price + 1 *'),
        'tests/pay.test.ts': imports.replace('greet', 'welcome')
          + `it('adds', () => { expect(pay(10, 0.5)).toBe(10.5); });`,
        'tests/greet.test.ts': null,
      },
    );
    passes(outcome);
    const listed = outcome.result.oldTestsNotCompared;
    assert.deepEqual(listed.map(t => `${t.file}: ${t.name}`), [
      'tests/greet.test.ts: greets dear Al',
      'tests/greet.test.ts: greets dear Bo',
      'tests/pay.test.ts: pays',
    ]);
    assert.match(listed[0].reason, /the file fails on the new src: .*greet/);
    assert.match(listed[2].reason, /it fails on the new src: /);
  });

  it('compares the other tests in a file when one hangs on the new src', async () => {
    const waits = `it('waits', () => { while (greet('Al') !== 'dear Al'); });`;
    const { status, log, result } = await compare(
      { 'tests/pay.test.ts': imports + waits + pays },
      {
        'src/index.ts': library['src/index.ts'].replace('dear ', 'hello '),
        'tests/pay.test.ts': imports + runsOnly,
      },
      '--patience=500,1000',
    );
    assert.equal(status, 1, log);
    assert.ok(result.lost.some(m => m.to === 'price / (1 - share)'), log);
    assert.deepEqual(result.oldTestsNotCompared, [
      { file: 'tests/pay.test.ts', name: 'waits', reason: 'it hangs or crashes on the new src' },
    ]);
  });

  it('gives the reason last when it stops while other tests still run', async () => {
    const wrong = `it('is wrong later', async () => {
      await new Promise(done => setTimeout(done, 3000));
      expect(1).toBe(2);
    });`;
    const { status, log, result } = await compare(
      { 'tests/pay.test.ts': imports + pays, 'tests/reuse-default.test.ts': imports + pays },
      {
        'tests/pay.test.ts': imports + pays + wrong,
        'tests/reuse-default.test.ts': `${imports} it('loops', () => { for (;;); });`,
      },
    );
    assert.equal(status, 1);
    assert.match(log.split('lost-checks could not finish')[1], /pay\.test\.ts: is wrong later/);
    assert.doesNotMatch(log, /ENOENT/);
    assert.equal(result, undefined);
  });

  it('fails unless every new test passes with no mutant, with each slow file too', async () => {
    const files = [
      'tests/pay.test.ts',
      'tests/reuse-default.test.ts',
      'tests/reuse-wrapped.test.ts',
    ];
    const old = Object.fromEntries(files.map(file => [file, imports + pays]));
    const wrong = imports + pays.replace('toBe(5)', 'toBe(6)');
    for (const file of files) {
      const { status, log, result } = await compare(old, { [file]: wrong });
      assert.equal(status, 1);
      assert.match(log, /do not pass here with no mutant/);
      assert.ok(log.includes(`${file}: pays: `), log);
      assert.equal(result, undefined);
    }
  });

  it('asks each slow file last, and never compares an old version', async () => {
    const halves = ['tests/reuse-default.test.ts', 'tests/reuse-wrapped.test.ts'];
    const both = code => Object.fromEntries(halves.map(file => [file, imports + code]));
    for (const half of halves) {
      passes(
        await compare(
          { 'tests/pay.test.ts': imports + pays, ...both(runsOnly), [half]: imports + pays },
          { 'tests/pay.test.ts': imports + runsOnly },
        ),
      );
    }
    const changed = await compare(both(pays), both(runsOnly));
    passes(changed);
    const { oldTestsNotCompared } = changed.result;
    assert.deepEqual(oldTestsNotCompared.map(t => [t.file, t.name]), halves.map(f => [f, 'pays']));
    for (const { reason } of oldTestsNotCompared) assert.match(reason, /too slow/);
  });

  it('counts a hang or a crash only if the same test stops again', async () => {
    const loops = {
      'src/index.ts': `
        export function pay(price: number, share: number) {
          let paid = 0;
          while (paid < price) paid += share;
          return paid;
        }
        export const greet = String;`,
    };
    const hang = `it('pays in steps', () => { expect(pay(2, 1)).toBeGreaterThan(0); });`;
    // With -= the loop never ends. No assertion fails, but an ordinary run would never finish.
    const lost = await compare(
      { ...loops, 'tests/pay.test.ts': imports + hang },
      {
        'tests/pay.test.ts': `${imports} it('is a number', () => { expect(pay(0, 1)).toBe(0); });`,
      },
      '--patience=500,1000',
    );
    assert.ok(lost.result.lost.some(m => m.to === 'paid -= share'), lost.log);
    assert.match(lost.log, /stopped early, and ran again/);

    // These stop their process, but only with a mutant, and only as often as the marks allow.
    const crash = (name, times) => `
      it('${name}', () => {
        const mark = process.env.TMPDIR_MARKS + (globalThis as any).__stryker__.activeMutant + '${name}';
        const made = existsSync(mark) ? readFileSync(mark, 'utf8').length : 0;
        if ((globalThis as any).__stryker__.activeMutant !== undefined && made < ${times}) {
          appendFileSync(mark, 'x');
          process.abort();
        }
        pay(10, 0.5);
        expect(1).toBe(1);
      });`;
    const files = 'import { appendFileSync, existsSync, readFileSync } from "node:fs";';
    const marks = mkdtempSync(join(temp, 'marks-'));
    process.env.TMPDIR_MARKS = marks + '/a';
    const once = await compare(
      { 'tests/pay.test.ts': files + imports + crash('stops', 1) },
      { 'tests/pay.test.ts': imports + runsOnly },
    );
    passes(once);
    assert.match(once.log, /stopped early, and ran again/);
    process.env.TMPDIR_MARKS = marks + '/b';
    const twice = await compare(
      { 'tests/pay.test.ts': files + imports + crash('stops', 2) },
      { 'tests/pay.test.ts': imports + `it('idle', () => { expect(1).toBe(1); });` },
    );
    assert.equal(twice.status, 1, twice.log);
    assert.equal(twice.result.lost[0].caughtBefore.name, 'stops');
    process.env.TMPDIR_MARKS = marks + '/c';
    const unknown = await compare(
      { 'tests/pay.test.ts': files + imports + crash('stops', 1) + crash('then this', 1) },
      { 'tests/pay.test.ts': imports + runsOnly },
    );
    assert.equal(unknown.status, 1);
    assert.match(unknown.log, /The result is unknown, so run this check again/);
    assert.equal(unknown.result, undefined);
  });

  it('knows where each of two runs at once stopped', async () => {
    const root = mkdtempSync(join(temp, 'runner-'));
    const body = place => `const { it } = require('@jest/globals');
      it('first', () => { ${place === 0 ? 'for (;;);' : ''} });
      it('second', () => { for (;;); });`;
    [0, 1].forEach(place => writeFileSync(join(root, `${place}.js`), body(place)));
    const { run: runJobs, stop } = startRunner({ temp: root, patience: [1000, 1000], log() {} });
    try {
      const both = await Promise.all(
        [0, 1].map(place => runJobs([{ root, files: [{ dir: '.', file: `${place}.ts` }] }])),
      );
      assert.deepEqual(both.flat(), [{ stopped: '0.ts 0' }, { stopped: '1.ts 1' }]);
    } finally {
      stop();
    }
  });

  it('runs hooks, skipped tests and mocks as Jest does', async () => {
    const outcome = await compare(
      { 'tests/pay.test.ts': imports + pays },
      {
        'tests/pay.test.ts': `${imports}
          let price: number;
          beforeEach(() => { price = 10; });
          it('changes the price', () => { price = 1; expect(pay(price)).toBe(1); });
          it('starts again', async () => { expect(pay(await price, 0.5)).toBe(5); });
          it.skip('is off', () => { throw Error(); });
          it('calls', () => {
            const call = jest.fn(pay);
            call(4, 0.5);
            expect(call).toHaveReturnedWith(2);
          });`,
      },
    );
    passes(outcome);
    assert.deepEqual(outcome.result.newTestsNoMutantBreaks, []);
  });

  it('gives the same result in parts, and only from all of them', async () => {
    const idle = `it('idle', () => { try { pay(1); } catch {} expect(1).toBe(1); });`;
    const dir = repository(
      { 'tests/pay.test.ts': imports + pays },
      { 'tests/pay.test.ts': imports + runsOnly + idle },
    );
    const parts = ['1.json', '2.json'];
    const made = await Promise.all(
      parts.map((out, i) => run(dir, 'part', '--base', 'HEAD', `--part=${i + 1}/2`, '--out', out)),
    );
    // A part that finds a loss still finished.
    assert.deepEqual(made.map(m => m.status), [0, 0], made.map(m => m.log).join('\n'));
    const joined = await run(dir, 'finish', '--out', 'joined.json', ...parts);
    const whole = await run(dir, 'all', '--base', 'HEAD', '--out', 'whole.json');
    assert.deepEqual([joined.status, whole.status], [1, 1]);
    const read = name => JSON.parse(readFileSync(join(dir, name), 'utf8'));
    const sort = result => ({ ...result, lost: result.lost.map(m => JSON.stringify(m)).sort() });
    assert.deepEqual(sort(read('joined.json')), sort(read('whole.json')));
    assert.ok(read('joined.json').lost.length > 1);
    assert.deepEqual(read('joined.json').newTestsNoMutantBreaks.map(t => t.name), ['idle']);

    const missing = await run(dir, 'finish', '--out', 'missing.json', '1.json');
    assert.equal(missing.status, 1);
    assert.match(missing.log, /expected the result of each part/);
    assert.equal(existsSync(join(dir, 'missing.json')), false);
  });
});
