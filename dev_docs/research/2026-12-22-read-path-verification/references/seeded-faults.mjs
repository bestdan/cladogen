// Applies each plausible mistake to a throwaway copy of the compiled library, then runs
// tests/reuse.test.ts against it. src is never edited.
//
//   pnpm test && node dev_docs/research/2026-12-22-read-path-verification/references/seeded-faults.mjs
//
// Run from the repository root. PROPERTY_SEED and PROPERTY_RUNS pass through to the test.
// Needs only the repository's installed dependencies. It edits the text of dist/src/session.js as
// compiled on the record's date, so a later change to src/session.ts can stop an edit applying.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const key = 'const key = JSON.stringify(single);';
const valueFree = `const key = JSON.stringify({ ...single, inputs: Object.fromEntries(
  Object.entries(c.inputs).map(([role, { value, ...rest }]) => [role, rest])) });`;
// The body of the loop that updates history, moved whole by the learning mistakes.
const learn = `for (const [id, meaning] of checked.identities)
            prior.set(id, meaning);`;
const decode = 'const values = checked.decode(reply.body);';

// [invariant, mistake, [text, replacement]...]. The controls must pass.
const cases = [
  ['control', 'no change'],
  ['control', 'the intended change: the key omits input values', [key, valueFree]],
  [
    'reuse',
    'the key omits input values and a hit resends the first request',
    [key, valueFree],
    [
      '...checked.request,',
      '...(parts[0][1].request ??= checked.request),',
    ],
  ],
  [
    'reuse',
    'the key is the output label alone',
    [key, 'const key = JSON.stringify(wanted.label);'],
  ],
  [
    'reuse',
    'a refresh restamps entries without revalidating them',
    [
      'const checked = (0, engine_1.validate)(entry.caller, doc, state.prior, binding);',
      'const checked = { identities: entry.meanings };',
    ],
  ],
  [
    'reuse',
    'a hit skips the validation before dispatch',
    [
      'meanings: checked.identities,\n                    };',
      'meanings: checked.identities, checked };',
    ],
    [
      'checked = (0, engine_1.validate)(caller, doc, prior, binding);',
      'checked = parts.length === 1 ? parts[0][1].checked : (0, engine_1.validate)(caller, doc, prior, binding);',
    ],
  ],
  [
    'authorization',
    'permission is checked only when the read starts',
    [
      "if (!caller.allowedProviders.includes(name)) {\n                throw new errors_1.ReadError('permission_denied', 'validate'",
      "if (false) {\n                throw new errors_1.ReadError('permission_denied', 'validate'",
    ],
    ['if (JSON.stringify(caller) !== JSON.stringify(c)) {', 'if (false) {'],
    [
      'checked = (0, engine_1.validate)(caller, doc, prior, binding);',
      'checked = (0, engine_1.validate)(c, doc, prior, binding);',
    ],
  ],
  [
    'authorization',
    'a failed refresh leaves the old publication usable',
    ['state.doc = undefined;', ''],
  ],
  [
    'drift',
    'any reply that names a revision is accepted',
    ['reply?.revision !== doc.info.version', '!reply?.revision'],
  ],
  [
    'learning',
    'history is updated before the revision is compared',
    [learn, ''],
    [
      'if (reply?.revision !== doc.info.version) {',
      learn + 'if (reply?.revision !== doc.info.version) {',
    ],
  ],
  [
    'learning',
    'history is updated before the reply decodes',
    [learn, ''],
    [decode, learn + decode],
  ],
  [
    'isolation',
    'every provider shares one history',
    ['const providers = new Map();', 'const providers = new Map(); const shared = new Map();'],
    ['prior: new Map(), entries', 'prior: shared, entries'],
  ],
];

const root = resolve('.');
let wrong = 0;
for (const [invariant, mistake, ...edits] of cases) {
  const copy = mkdtempSync(join(tmpdir(), 'seeded-'));
  cpSync(join(root, 'dist'), join(copy, 'dist'), { recursive: true });
  cpSync(join(root, 'package.json'), join(copy, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
  const file = join(copy, 'dist/src/session.js');
  let code = readFileSync(file, 'utf8');
  for (const [text, replacement] of edits) {
    if (code.split(text).length !== 2) throw Error('expected exactly one: ' + text);
    code = code.replace(text, () => replacement);
  }
  writeFileSync(file, code);
  const { status, stderr } = spawnSync(
    process.execPath,
    [join(copy, 'node_modules/jest/bin/jest.js'), '--runInBand', 'reuse'],
    { cwd: copy, encoding: 'utf8' },
  );
  rmSync(copy, { recursive: true });
  const after = stderr.match(/Property failed after (\d+) tests/)?.[1];
  const passed = status === 0;
  if (passed !== (invariant === 'control')) wrong++;
  console.log(
    [
      invariant,
      mistake,
      passed ? 'passed' : after ? 'caught in world ' + after : 'failed: ' + stderr,
    ]
      .join(' | '),
  );
}
process.exitCode = wrong ? 1 : 0;
