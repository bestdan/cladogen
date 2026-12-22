// Applies each plausible mistake to a throwaway copy of the compiled library, then runs the tests
// that guard the binding cache. Prints what caught it. src is never edited.
//
//   pnpm test && node dev_docs/research/2026-12-22-value-free-binding-reuse/references/seeded-faults.mjs
//
// Run from the repository root. PROPERTY_SEED and PROPERTY_RUNS pass through to the property.
// Needs only the repository's installed dependencies. It edits the text of dist/src/session.js as
// compiled on the record's date, so a later change to src/session.ts can stop an edit applying.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const key = 'proposer === propose_1.propose ? general : single';
const final = 'return { parts, checked: (0, engine_1.validate)(caller, doc, prior, binding) };';
const made = 'meanings: checked.identities,\n                    };';
const learn = `for (const [id, meaning] of checked.identities)
            prior.set(id, meaning);`;
const store = `for (const [key, entry] of parts)
            entries.set(key, entry);`;
const decode = 'const values = checked.decode(reply.body);';

// [mistake, [text, replacement]...]. Only the first, a control, may pass.
const cases = [
  ['no change'],
  ['a hit resends the first request', [
    '...checked.request,',
    '...(parts[0][1].request ??= checked.request),',
  ]],
  [
    'a hit is checked against the evidence it was proposed from',
    [made, 'meanings: checked.identities, doc, prior: copyPrior(prior) };'],
    [
      '{ ...entry, binding, meanings: checked.identities }',
      '{ ...entry, binding, meanings: checked.identities, doc, prior: copyPrior(state.prior) }',
    ],
    [
      final,
      `const { doc: then = doc, prior: known = prior } = parts[0][1];
       return { parts, checked: (0, engine_1.validate)(caller, then, known, binding) };`,
    ],
  ],
  ['a hit fills in the live values without checking them', [
    final,
    `if (!reused) ${final}
     const roles = Object.entries(caller.inputs);
     const inputs = Object.fromEntries(roles.map(([role, i]) => [role, { ...i, value: '~' + role }]));
     const checked = (0, engine_1.validate)({ ...caller, inputs }, doc, prior, binding);
     const fill = (text, encode) =>
       roles.reduce((t, [role, i]) => t.replace('~' + role, () => encode(i.value)), text);
     const path = fill(checked.request.path, encodeURIComponent);
     const query = Object.fromEntries(
       Object.entries(checked.request.query).map(([name, v]) => [name, fill(v, String)]));
     return { parts, checked: { ...checked, request: { ...checked.request, path, query } } };`,
  ]],
  [
    'a hit is trusted for any requirement with the same output label',
    [`JSON.stringify(${key})`, 'wanted.label'],
    [made, 'meanings: checked.identities, doc, prior: copyPrior(prior) };'],
    [
      'const checked = (0, engine_1.validate)(entry.caller, doc, state.prior, binding);',
      'const checked = { identities: entry.meanings };',
    ],
    [
      final,
      `if (!reused || parts.length > 1) ${final}
       const { caller: made, doc: then, prior: known } = parts[0][1];
       return { parts, checked: (0, engine_1.validate)(
         { ...made, inputs: caller.inputs }, { ...then, info: doc.info }, known, binding) };`,
    ],
  ],
  ['the key is the output label alone', [`JSON.stringify(${key})`, 'wanted.label']],
  ['the key omits values for a custom proposer too', [key, 'general']],
  ['the key keeps values for the built-in proposer', [key, 'single']],
  ['an entry displaced by a learned ID is refused', ['if (reused && error', 'if (false && error']],
  ['the placeholder value is unsafe in a path', ["value: 'any'", "value: '..'"]],
  ['a refresh restamps entries without revalidating them', [
    'const checked = (0, engine_1.validate)(entry.caller, doc, state.prior, binding);',
    'const checked = { identities: entry.meanings };',
  ]],
  ['a refused read is remembered without its values', [
    'const lookup = JSON.stringify(c);',
    'const lookup = JSON.stringify(withoutValues(c));',
  ]],
  ['refused reads are remembered without limit', ['state.rejected.size < maxRejected && ', '']],
  [
    'permission is checked only when the read starts',
    [
      "if (!caller.allowedProviders.includes(name)) {\n                throw new errors_1.ReadError('permission_denied', 'validate'",
      "if (false) {\n                throw new errors_1.ReadError('permission_denied', 'validate'",
    ],
    ['if (JSON.stringify(caller) !== JSON.stringify(c)) {', 'if (false) {'],
    [final, final.replace('(caller,', '(c,')],
  ],
  ['a failed refresh leaves the old publication usable', ['state.doc = undefined;', '']],
  ['any reply that names a revision is accepted', [
    'reply?.revision !== doc.info.version',
    '!reply?.revision',
  ]],
  ['history is updated before the reply decodes', [learn, ''], [decode, learn + decode]],
  ['a binding is cached before the reply decodes', [store, ''], [decode, store + decode]],
  [
    'every provider shares one history',
    ['const providers = new Map();', 'const providers = new Map(); const shared = new Map();'],
    ['prior: new Map(), entries', 'prior: shared, entries'],
  ],
];

const root = resolve('.');
let wrong = 0;
console.log('mistake | default proposer | wrapped proposer | example tests that failed');
for (const [mistake, ...edits] of cases) {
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
  const { stderr } = spawnSync(
    process.execPath,
    [
      join(copy, 'node_modules/jest/bin/jest.js'),
      '--runInBand',
      '--json',
      '--outputFile=' + join(copy, 'result.json'),
      'reuse',
      'session',
      'errors',
      'overhead',
    ],
    { cwd: copy, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let result;
  try {
    result = JSON.parse(readFileSync(join(copy, 'result.json'), 'utf8'));
  } catch {
    throw Error('no result for: ' + mistake + '\n' + stderr);
  }
  rmSync(copy, { recursive: true });
  const tests = result.testResults.flatMap(suite => suite.assertionResults);
  if (!tests.length) throw Error('no tests ran for: ' + mistake);
  const property = proposer => {
    const test = tests.find(t => t.title.endsWith(`(${proposer} proposer)`));
    if (test.status === 'passed') return 'passed';
    const world = test.failureMessages.join().match(/Property failed after (\d+) tests/)?.[1];
    return world ? 'world ' + world : 'state not reached';
  };
  const failed = tests.filter(t => t.status === 'failed' && !t.title.endsWith(' proposer)'));
  if (result.success !== (edits.length === 0)) wrong++;
  console.log([mistake, property('default'), property('wrapped'), failed.length].join(' | '));
  if (process.env.VERBOSE) { for (const { title } of failed) console.log('    ' + title); }
}
process.exitCode = wrong ? 1 : 0;
