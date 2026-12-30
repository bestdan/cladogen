// Checks `session` with tla-ts, then checks that a pass means something.
//
//   node dev_docs/research/2026-12-30-late-reply-model-check/references/run.mjs [version]
//
// Run from the repository root. Installs `tla` into a temporary directory without running its
// install scripts, so it needs network. The repository is only read. ONLY runs the cases whose name contains it. Each case also runs in plain
// Node, which replays every sequence of the same actions and shares nothing with tla-ts. JOBS processes run at once.
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const replaying = process.argv[2] === '--replay';
const version = process.argv[2] ?? '0.0.24';
const jobs = Number(process.env.JOBS ?? 4);
const depth = Number(process.env.DEPTH ?? 4);

// Every sequence of the model's actions, or one part of them. Stops at the first that breaks an invariant.
async function replay(file, part, parts) {
  const actions = [
    ...['base', 'twin', 'moved', 'rerouted'].map(c => ['publish', c]),
    ...['S1', 'S2'].flatMap(s =>
      ['none', 'garbled', 'outage', 'bodiless', 'replaced', 'withdrawn'].map(t => ['read', s, t])
    ),
  ];
  for (let i = part; i < actions.length ** depth; i += parts) {
    const model = await import(pathToFileURL(file) + '?' + i);
    for (let k = 0, rest = i; k < depth; k++, rest = Math.floor(rest / actions.length)) {
      const [name, ...args] = actions[rest % actions.length];
      model[name](...args);
      if (!model.safe() || model.unreachable?.() === false) return 'violated';
    }
  }
  return 'passed';
}
if (replaying) {
  console.log(await replay(process.argv[3], Number(process.argv[4]), Number(process.argv[5])));
  process.exit();
}

const learn = 'for (const [id, meaning] of checked.identities) prior.set(id, meaning);';
const again = 'return select(true);\n      } catch';

// [case, text appended to the model, [text in session.ts, replacement]...]
const cases = [
  ['no change', ''],
  ['control: two late replies are read', '\nexport const unreachable = () => late < 2;\n'],
  [
    'control: a late reply is read from a new field',
    '\nexport const unreachable = () => !lateMoved;\n',
  ],
  ['a late reply is read with a contract of another version', '', [
    'named === doc.info.version && hasBody(reply)',
    'hasBody(reply)',
  ]],
  ['a late reply is read although the request changed', '', [
    ' || JSON.stringify(current.checked.request) !== sent',
    '',
  ]],
  ['a late reply is read from the old places', '', ['selected = current;', '']],
  ['a late reply with no body is read', '', [' && hasBody(reply)', '']],
  ['a late reply is never read', '', ['if (!current || ', 'if (true || !current || ']],
  ['a late reply that is withheld teaches', '', [
    again,
    `const found = select(true);
     for (const [id, meaning] of found.checked.identities) prior.set(id, meaning);
     return found;\n      } catch`,
  ]],
  ['a late reply teaches nothing', '', [learn, 'if (named === JSON.stringify(sent)) ' + learn]],
  ['another version downloads the contract again', '', [
    "doc = refresh(name, state, source, 'refresh');",
    `doc = refresh(name, state, source, 'refresh');
     if (named !== doc.info.version) doc = refresh(name, state, source, 'refresh');`,
  ]],
  ['a withheld late reply is asked for again', '', [
    "throw new ReadError('stale_reply', 'dispatch', 'stale contract version');",
    // Once more only. Without a limit, a contract that is replaced each time never lets the read end.
    `if (!('again' in caller)) return read(name, source, { ...caller, again: true } as any);
     throw new ReadError('stale_reply', 'dispatch', 'stale contract version');`,
  ]],
  [
    'permission is not checked again after the download',
    '',
    [
      "if (!caller.allowedProviders.includes(name)) {\n        throw new ReadError('permission_denied', 'validate'",
      "if (false) {\n        throw new ReadError('permission_denied', 'validate'",
    ],
    ['if (JSON.stringify(caller) !== JSON.stringify(c)) {', 'if (false) {'],
    ['checked: validate(caller, doc,', 'checked: validate(c, doc,'],
  ],
];

const root = mkdtempSync(join(tmpdir(), 'tla-late-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
writeFileSync(join(root, 'package.json'), '{ "type": "module", "private": true }');
execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', 'tla@' + version], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'inherit'],
});
// Runs at most JOBS processes at once.
let free = jobs;
const waiting = [];
async function start(file, args, cwd) {
  if (free > 0) free--;
  else await new Promise(go => waiting.push(go));
  const began = performance.now();
  const outcome = await new Promise(done =>
    execFile(
      file,
      args,
      { cwd, encoding: 'utf8', maxBuffer: 2 ** 28 },
      (error, stdout, stderr) => done({ status: error ? error.code : 0, stdout, stderr }),
    )
  );
  if (waiting.length) waiting.shift()();
  else free++;
  return { ...outcome, seconds: ((performance.now() - began) / 1000).toFixed(1) };
}

async function check([name, extra, ...edits], index) {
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

  const parts = index === 0 ? jobs : 1; // Only this case has to try every sequence.
  const replays = Array.from({ length: parts }, (_, part) =>
    start(process.execPath, [
      '--no-warnings',
      import.meta.filename,
      ...['--replay', model, part, parts].map(String),
    ]));
  // One worker, because more crash it.
  const { status, stdout, stderr, seconds } = await start(
    join(root, 'node_modules/.bin/tla'),
    [model, '-workers', '1', '-noGenerateSpecTE'],
    dir,
  );
  const states = Number(
    stdout.match(/, ([\d,]+) distinct states found, \d+ states left/)?.[1].replaceAll(',', '') ?? 0,
  );
  // An exit status of 0 is not enough. tla-ts also exits 0 when it explored nothing.
  const result = status === 0 && states > 1
    ? 'passed'
    : status === 12
    ? 'violated'
    : 'error ' + status;
  const expected = index === 0 ? 'passed' : 'violated';
  const replayed = (await Promise.all(replays)).map(r =>
    r.stdout.trim() || 'error ' + r.stderr.trim().split('\n').at(-1)
  );
  const plain = replayed.find(found => found !== 'passed') ?? 'passed';
  // A skipped action does not change the exit status, so a pass could have missed it.
  const skipped = (stdout + stderr).match(/^tla-ts (calls no|checks \d+ of the) .*$/gm) ?? [];
  if (result !== expected || plain !== expected || skipped.length) process.exitCode = 1;
  const notes = result.startsWith('error')
    ? (stdout + stderr).trim().split('\n').slice(-3)
    : [];
  console.log(
    [[name, result, states, seconds, plain].join(' | '), ...skipped, ...notes].join('\n'),
  );
}

console.log(`tla ${version}, depth ${depth}, ${jobs} processes at once`);
console.log('case | tla-ts | states | seconds | plain replay');
await Promise.all(
  cases.map((found, i) => found[0].includes(process.env.ONLY ?? '') ? check(found, i) : undefined),
);
