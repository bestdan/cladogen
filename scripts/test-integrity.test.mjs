// Checks that test-integrity.mjs lists a missing test without failing over it, and still fails if code no longer runs.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'test-integrity-test-')));
after(() => rmSync(temp, { recursive: true, force: true }));

const half = `it('halves', () => { expect(half(4)).toBe(2); });\n`;
const double = `it('doubles', () => { expect(double(2)).toBe(4); });\n`;
const testFile = (...tests) =>
  `import { expect, it } from '@jest/globals';\nimport { double, half } from '../src';\n`
  + `void [double, half];\n` + tests.join('');
const shared = {
  'package.json': JSON.stringify({ jest: JSON.parse(readFileSync('package.json', 'utf8')).jest }),
  '.gitignore': 'node_modules\ndist\nout.json\n',
  'dev_docs/promises.md': '## one\n\nIt halves.\n\nPlanted bugs:\n\n- it adds\n',
  'scripts/planted-bugs.mjs':
    `export const plantedBugs = [{ rule: 'one', bugs: [['it adds', 'index.ts', ['n / 2', 'n + 2']]] }];\n`,
  'src/index.ts':
    'export const half = (n: number) => n / 2;\nexport const double = (n: number) => n * 2;\n',
  // The check needs a test from each of these.
  'tests/reuse-default.test.ts': testFile(half.replace('halves', 'halves by default')),
  'tests/reuse-wrapped.test.ts': testFile(half.replace('halves', 'halves when wrapped')),
};

// Commits both tests in a small repository with one planted bug, and runs the whole check on these tests instead.
async function check(name, ...tests) {
  const dir = join(temp, name);
  mkdirSync(dir);
  cpSync('scripts', join(dir, 'scripts'), { recursive: true });
  for (const path of ['tsconfig.test.json', 'tsconfig.json']) cpSync(path, join(dir, path));
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  for (const [path, text] of Object.entries(shared)) write(path, text);
  write('tests/price.test.ts', testFile(half, double));
  const git = (...args) =>
    execFileSync('git', [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      ...args,
    ], {
      cwd: dir,
    });
  git('init', '--quiet', '--initial-branch=base');
  git('add', '.');
  git('commit', '--quiet', '--no-gpg-sign', '--message=base');

  write('tests/price.test.ts', testFile(...tests));
  const args = ['scripts/test-integrity.mjs', '--base', 'HEAD', '--out', 'out.json'];
  const { passed, log } = await new Promise(done =>
    execFile(
      process.execPath,
      args,
      { cwd: dir },
      (error, stdout, stderr) => done({ passed: !error, log: stdout + stderr }),
    )
  );
  const { finished, missing, failures } = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
  return { log, result: { passed, finished, missing, failures } };
}

describe('a test that passed on the base and is missing', { concurrency: true }, () => {
  it('is listed, and does not fail the check by itself', async () => {
    const { log, result } = await check('rename', half.replace('halves', 'divides'), double);
    assert.deepEqual(result, {
      passed: true,
      finished: true,
      missing: [{ file: 'tests/price.test.ts', name: 'halves' }],
      failures: [],
    }, log);
    assert.match(log, /are missing, renamed or not passing here:\n {2}- halves\n/);
  });

  it('fails the check if no other test runs the same code', async () => {
    const { log, result } = await check('remove', half);
    assert.deepEqual(result, {
      passed: false,
      finished: true,
      missing: [{ file: 'tests/price.test.ts', name: 'doubles' }],
      failures: ['Tests on the base ran this code and tests here do not'],
    }, log);
  });
});
