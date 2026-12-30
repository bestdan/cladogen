// Compares three ways to check the rule for overlapping reads: a random search and tla-ts, which both run a prototype of
// `readAsync`, and Quint, which checks a model of the rule. Each one gets the same planted mistakes.
//
//   node dev_docs/research/experiments/overlapping-reads/run.mjs [search] [tla] [quint] [http]
//
// `http` plants nothing. It runs the prototype with `fetch` against a server on this machine.
//
// Run from the repository root. Needs network, and Java 21 or later for Quint. It installs the tools into a temporary
// directory, and only reads the repository.
import { execFile, execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = '0d267a7'; // The commit that prototype.patch applies to.
const tools = { tla: '0.0.37', '@informalsystems/quint': '0.35.1' };
const jobs = Number(process.env.JOBS ?? 4);
const seconds = 400; // The limit for each case. A busy machine can need several times the usual time.
const chosen = process.argv.length > 2 ? process.argv.slice(2) : ['search', 'tla', 'quint', 'http'];

// The checks of the prototype that the mistakes take away.
const unusable = '      state.doc = undefined;\n      await download(';
const learn =
  '    for (const [id, meaning] of selected.checked.identities) state.prior.set(id, meaning);\n';
const decode = '    const values = selected.checked.decode(reply.body);\n';
const judged = 'if (named !== state.held!.info.version || !permitted())';

// `edits` plant the mistake in the prototype. `model` says that overlap.qnt has it too. `tla` changes the world that
// tla-ts searches, because a mistake about a failure needs one.
const cases = [
  { name: 'none', edits: [], model: true },
  {
    name: 'none, with a cancel',
    edits: [],
    tla: { faults: ['none', 'none'], teaches: false, cancels: true },
  },
  {
    name: 'a late reply is read with the contract it was asked for',
    edits: [
      [
        judged,
        'if ((named !== doc.info.version && named !== state.held!.info.version) || !permitted())',
      ],
      ['if (state.changes !== changes) {', 'if (named !== doc.info.version) {'],
    ],
    model: true,
  },
  {
    name: 'IDs learned during the wait are ignored',
    edits: [['if (state.changes !== changes) {', 'if (state.held !== doc) {']],
    model: true,
  },
  {
    name: 'a changed request is not noticed',
    edits: [['if (JSON.stringify(selected.checked.request) !== sent) throw stale();', '']],
    model: true,
  },
  {
    name: 'reads keep using a contract known to be old',
    edits: [[unusable, '      await download(']],
    model: true,
  },
  {
    name: 'a failed download leaves the old contract usable',
    edits: [
      ['if (wanted()) state.doc = undefined;', ''],
      [unusable, '      await download('],
    ],
    model: true,
    tla: { faults: ['none', 'outage', 'none'], teaches: false },
  },
  { name: 'each read downloads for itself', edits: [['if (!shared) {', 'if (true) {']] },
  {
    name: 'a failed download is never forgotten',
    edits: [
      ['if (state.download === shared) state.download = undefined;\n    }\n  }', '}\n  }'],
      ['if (!shared.waiting && state.download === shared) state.download = undefined;', ''],
    ],
    tla: { faults: ['outage', 'none'], teaches: false },
  },
  {
    name: 'the session learns before it decodes',
    edits: [[decode + learn, learn + decode]],
    tla: { faults: ['garbled', 'none'], teaches: false },
  },
  {
    name: 'permission withdrawn during the wait is not noticed',
    edits: [[judged, 'if (named !== state.held!.info.version)']],
    tla: { faults: ['withdrawn', 'none'], teaches: false },
  },
  {
    name: 'a download that fails at once is never forgotten',
    // The prototype had this bug. A reviewer found it, because no provider here failed without waiting.
    edits: [
      [
        '      shared = state.download = { waiting: 0 };\n      shared.result = downloadOnce(name, state, source, shared);\n',
        '      shared = { waiting: 0 };\n      shared.result = downloadOnce(name, state, source, shared);\n      state.download = shared;\n',
      ],
      ['if (!shared.waiting && state.download === shared) state.download = undefined;', ''],
    ],
    tla: { faults: ['thrown', 'none'], teaches: false },
  },
  {
    name: 'a cancelled read still teaches',
    edits: [
      ['reply = await until(work, signal);', 'reply = await work;'],
      ["'refresh', signal);\n    }\n    stopIfCancelled();", "'refresh', signal);\n    }"],
    ],
    tla: { faults: ['none', 'none'], teaches: false, cancels: true },
  },
  {
    name: 'one cancelled read drops the download for the others',
    edits: [[
      'if (!shared.waiting && state.download === shared)',
      'if (state.download === shared)',
    ]],
    tla: { faults: ['none', 'none'], teaches: false, cancels: true },
  },
  {
    name: 'a dropped download still counts when it arrives',
    edits: [['state.download === shared && state.held === before;', 'state.held === before;']],
    tla: { faults: ['none', 'none'], teaches: false, cancels: true },
  },
];

const here = new URL('.', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'overlapping-reads-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, 'package.json'), '{ "type": "module", "private": true }');
const versions = Object.entries(tools).map(([name, version]) => name + '@' + version);
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', ...versions], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});
const archive = execFileSync('git', ['archive', base, 'src'], { maxBuffer: 1 << 28 });
execFileSync('tar', ['x', '-C', root], { input: archive });
execFileSync('patch', ['-p1', '-s', '-i', join(here, 'prototype.patch')], { cwd: root });

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw Error('expected exactly one: ' + from);
  return text.replace(from, () => to);
}
// Node and tla-ts both need the name of the file in an import.
const withNames = text =>
  text.replaceAll("'../../../../src'", "'./src/index.ts'")
    .replace(/from '(\.\/[\w-]+)'/g, "from '$1.ts'");

function run(command, args, cwd, env = {}) {
  const started = performance.now();
  return new Promise(resolve => {
    execFile(
      command,
      args,
      {
        cwd,
        env: { ...process.env, HOME: root, ...env },
        timeout: seconds * 1000,
        killSignal: 'SIGKILL',
        maxBuffer: 1 << 28,
      },
      (error, stdout, stderr) =>
        resolve({
          status: error ? error.code ?? 'stopped' : 0,
          text: stdout + stderr,
          time: ((performance.now() - started) / 1000).toFixed(0) + ' s',
        }),
    );
  });
}
const states = text => text.match(/([\d,]+) distinct states found, 0 states left/)?.[1];

const checks = {
  async search(dir) {
    const { status, text, time } = await run(process.execPath, ['search.ts', '3000', '1'], dir);
    if (status !== 0) return { result: 'error: ' + text.trim().slice(-300) };
    const { broken, reached } = JSON.parse(text);
    const found = Object.entries(broken).map(([what, times]) => `${what} (${times})`);
    return found.length
      ? { result: 'caught', detail: found.join(', '), time }
      : { result: 'passed', detail: JSON.stringify(reached), time };
  },
  async tla(dir, _index, extra = '') {
    if (extra) {
      writeFileSync(
        join(dir, 'overlap.tla.ts'),
        readFileSync(join(dir, 'overlap.tla.ts'), 'utf8') + extra,
      );
    }
    const args = ['overlap.tla.ts', '-workers', '1', '-noGenerateSpecTE'];
    const { status, text, time } = await run(join(root, 'node_modules/.bin/tla'), args, dir);
    // It can exit 0 after it skipped an action or explored nothing.
    const skipped = text.match(/^tla-ts (calls no|checks \d+ of the) .*$/m)?.[0];
    if (skipped) return { result: 'error: ' + skipped };
    if (status === 12) {
      const detail = text.match(/Invariant \w+/)?.[0];
      // A control must fail because its own state was reached.
      const meant = !extra || detail === 'Invariant never';
      return { result: meant ? 'caught' : 'error: ' + detail, detail, time };
    }
    if (status === 0 && states(text)) {
      return { result: 'passed', detail: states(text) + ' states', time };
    }
    return {
      result: status === 'stopped' ? 'no answer in time' : 'error: ' + text.trim().slice(-300),
      time,
    };
  },
  async http(dir) {
    const { status, text, time } = await run(process.execPath, ['http.ts'], dir);
    const passed = text.match(/^ok: /gm)?.length;
    if (status !== 0) return { result: 'error: ' + text.trim().slice(-300), time };
    return { result: 'passed', detail: passed + ' checks', time };
  },
  async quint(dir, index, invariant = 'safe') {
    const args = ['verify', 'overlap.qnt', '--invariant', invariant, '--backend', 'tlc'];
    args.push('--server-endpoint', 'localhost:' + (18822 + index));
    const { status, text, time } = await run(join(root, 'node_modules/.bin/quint'), args, dir);
    if (/\[violation\]/.test(text)) return { result: 'caught', detail: invariant, time };
    if (status === 0 && states(text)) {
      return { result: 'passed', detail: states(text) + ' states', time };
    }
    return {
      result: status === 'stopped' ? 'no answer in time' : 'error: ' + text.trim().slice(-300),
      time,
    };
  },
};

let next = 0;
function prepare({ name, edits, tla }) {
  const dir = join(root, 'case' + next++);
  mkdirSync(dir);
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  for (const file of readdirSync(join(dir, 'src'))) {
    const path = join(dir, 'src', file);
    let code = readFileSync(path, 'utf8');
    if (file === 'session.ts') {
      for (const [from, to] of edits) code = replaceOnce(code, from, to);
    }
    writeFileSync(path, withNames(code));
  }
  for (const file of ['world.ts', 'search.ts', 'http.ts', 'overlap.tla.ts', 'overlap.qnt']) {
    let code = withNames(readFileSync(join(here, file), 'utf8'));
    if (file === 'overlap.tla.ts' && tla) {
      code = replaceOnce(code, "['none', 'none']", JSON.stringify(tla.faults));
      code = replaceOnce(code, 'teaches = true', 'teaches = ' + tla.teaches);
      code = replaceOnce(code, 'cancels = false', 'cancels = ' + !!tla.cancels);
    }
    if (file === 'overlap.qnt') code = replaceOnce(code, 'MISTAKE = "none"', `MISTAKE = "${name}"`);
    writeFileSync(join(dir, file), code);
  }
  return dir;
}

// A control says that a useful state is never reached, so it must fail.
const controls = {
  tla: [
    ['control: both reads give a value', '\nexport const never = () => w.seen.values < 2;\n'],
    [
      'control: a read follows a changed contract',
      '\nexport const never = () => w.seen.followed < 1;\n',
    ],
  ],
  quint: [
    ['control: both reads give a value', 'neverTwoValues'],
    ['control: a read follows a changed contract', 'neverFollows'],
  ],
};
// The random search always has cancels, and Quint never does.
const fits = (tool, { name }) =>
  tool === 'http' ? name === 'none' : tool === 'tla' || name !== 'none, with a cancel';
const work = chosen.flatMap(tool => [
  ...cases.filter(c => fits(tool, c)).map(c => ({
    tool,
    ...c,
    expected: c.name.startsWith('none') ? 'passed' : 'caught',
  })),
  ...(controls[tool] ?? []).map(([name, argument]) => (
    { tool, ...cases[0], name, argument, expected: 'caught' }
  )),
]);
let wrong = 0;
const lines = [];
await Promise.all(Array.from({ length: jobs }, async (_, lane) => {
  for (let item = work.shift(); item; item = work.shift()) {
    const { tool, name, model, argument, expected } = item;
    if (tool === 'quint' && !model) {
      lines.push([tool, name, 'not in the model']);
      continue;
    }
    const dir = prepare(argument === undefined ? item : { ...item, name: 'none' });
    const { result, detail = '', time = '' } = await checks[tool](dir, lane, argument);
    if (result !== expected) wrong++;
    lines.push([tool, name, result, time, detail]);
  }
}));
for (const line of lines.sort()) console.log(line.join(' | '));
if (wrong) console.log(`${wrong} results were not the expected ones`);
process.exitCode = wrong ? 1 : 0;
