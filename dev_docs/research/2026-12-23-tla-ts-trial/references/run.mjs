// Checks `session` with tla-ts, then checks that a pass means something.
//
//   node dev_docs/research/2026-12-23-tla-ts-trial/references/run.mjs [version]
//
// Run from the repository root. Installs `tla` into a temporary directory without running its
// install scripts, so it needs network. The repository is only read. Each case also runs in plain
// Node, which replays every sequence of the same actions and shares nothing with tla-ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const version = process.argv[2] ?? '0.0.24';
const workers = process.env.WORKERS ?? '1';
const depth = Number(process.env.DEPTH ?? 4);
const learn = 'for (const [id, meaning] of checked.identities) prior.set(id, meaning);';
const drift = 'if (reply?.revision !== doc.info.version) {';
const decode = 'const values = checked.decode(reply.body);';

// [case, text appended to the model, [text in session.ts, replacement]...]
const cases = [
  ['no change', ''],
  ['control: two reads succeed', '\nexport const unreachable = () => reads < 2;\n'],
  ['control: a read of twin succeeds', '\nexport const unreachable = () => !readTwin;\n'],
  ['a hit resends the first request', '', [
    '...checked.request,',
    '...((parts[0][1] as any).request ??= checked.request),',
  ]],
  ['any reply that names a revision is accepted', '', [drift, 'if (!reply?.revision) {']],
  ['history is updated before the revision is compared', '', [learn, ''], [drift, learn + drift]],
  ['history is updated before the reply decodes', '', [learn, ''], [decode, learn + decode]],
  ['a failed refresh leaves the old publication usable', '', ['state.doc = undefined;', '']],
  [
    'permission is checked only when the read starts',
    '',
    [
      "if (!caller.allowedProviders.includes(name)) {\n        throw new ReadError('permission_denied', 'validate'",
      "if (false) {\n        throw new ReadError('permission_denied', 'validate'",
    ],
    ['if (JSON.stringify(caller) !== JSON.stringify(c)) {', 'if (false) {'],
    ['checked: validate(caller, doc,', 'checked: validate(c, doc,'],
  ],
  ['history is never updated', '', [learn, '']],
  ['a request is sent twice', '', [
    'counts.dispatches++;',
    'counts.dispatches++;\n    source.dispatch({ ...checked.request, provider: name, expectedRevision: doc.info.version });',
  ]],
  ['the first reply is decoded for every read', '', [
    decode,
    'const values = checked.decode((state as any).body ??= reply.body);',
  ]],
];

const root = mkdtempSync(join(tmpdir(), 'tla-trial-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, 'package.json'), '{ "type": "module", "private": true }');
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', 'tla@' + version], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});

// Every sequence of the model's actions. Stops at the first that breaks an invariant.
async function replay(file) {
  const actions = [
    ...['base', 'twin', 'moved'].map(c => ['publish', c]),
    ...['S1', 'S2'].flatMap(s =>
      ['none', 'garbled', 'denied', 'revoked', 'outage'].map(t => ['read', s, t])
    ),
  ];
  for (let i = 0; i < actions.length ** depth; i++) {
    const model = await import(pathToFileURL(file) + '?' + i);
    for (let k = 0, rest = i; k < depth; k++, rest = Math.floor(rest / actions.length)) {
      const [name, ...args] = actions[rest % actions.length];
      model[name](...args);
      if (!model.safe() || model.unreachable?.() === false) return 'violated';
    }
  }
  return 'passed';
}

let wrong = 0;
console.log(`tla ${version}, depth ${depth}, workers ${workers}`);
console.log('case | tla-ts | states | seconds | plain replay');
for (const [index, [name, extra, ...edits]] of cases.entries()) {
  const dir = join(root, 'case' + index);
  cpSync('src', join(dir, 'src'), { recursive: true });
  for (const file of readdirSync(join(dir, 'src'))) {
    const path = join(dir, 'src', file);
    let code = readFileSync(path, 'utf8');
    if (file === 'session.ts') {
      for (const [text, replacement] of edits) {
        if (code.split(text).length !== 2) throw Error('expected exactly one: ' + text);
        code = code.replace(text, () => replacement);
      }
    }
    // tla-ts resolves imports as Node does.
    writeFileSync(path, code.replace(/from '(\.\/[\w-]+)'/g, "from '$1.ts'"));
  }
  const model = join(dir, 'session.tla.ts');
  const source = readFileSync(new URL('./session.tla.ts', import.meta.url), 'utf8');
  const bound = 'const depth = 4;';
  if (source.split(bound).length !== 2) throw Error('expected exactly one: ' + bound);
  writeFileSync(model, source.replace(bound, `const depth = ${depth};`) + extra);

  const start = performance.now();
  const { status, stdout, stderr } = spawnSync(
    join(root, 'node_modules/.bin/tla'),
    [model, '-workers', workers, '-noGenerateSpecTE'],
    { cwd: dir, encoding: 'utf8', maxBuffer: 2 ** 28 },
  );
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  const states = Number(
    stdout.match(/, ([\d,]+) distinct states found, \d+ states left/)?.[1] ?? 0,
  );
  // An exit status of 0 is not enough. tla-ts also exits 0 when it explored nothing.
  const result = status === 0 && states > 1
    ? 'passed'
    : status === 12
    ? 'violated'
    : 'error ' + status;
  const expected = index === 0 ? 'passed' : 'violated';
  const plain = await replay(model);
  // A skipped action does not change the exit status, so a pass could have missed it.
  const skipped = (stdout + stderr).match(/^tla-ts (calls no|checks \d+ of the) .*$/gm) ?? [];
  if (result !== expected || plain !== expected || skipped.length) wrong++;
  console.log([name, result, states, seconds, plain].join(' | '));
  for (const notice of skipped) console.log(notice);
  if (result.startsWith('error')) {
    console.log((stdout + stderr).trim().split('\n').slice(-3).join('\n'));
  }
}
process.exitCode = wrong ? 1 : 0;
