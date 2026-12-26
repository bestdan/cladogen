// Checks the prototype on random documents with shared definitions. The README in the folder above says
// how to build the two libraries.
//
//   node check-random.mjs <main> <prototype> <seed> <seconds> <loops: 0 or 1>
//
// The prototype reads the document as written, and main reads a copy with every definition written out.
// Both must return the same value, or both must refuse with the same code. The one exception is a tie
// that also repeats an ID: a read looks for that only in the first match, and the two libraries go through
// the fields in different orders. Then the document gets one reference that cannot be followed, and the
// prototype must refuse it as `invalid_publication`.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [mainFolder, prototypeFolder, ...numbers] = process.argv.slice(2);
const load = folder => createRequire(import.meta.url)(resolve(folder, 'index.js'));
const main = load(mainFolder);
const prototype = load(prototypeFolder);
const [seed, seconds, loops] = numbers.map(Number);

// mulberry32
let state = Math.imul(seed, 2654435761) >>> 0;
function random() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), state | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (...choices) => choices[Math.floor(random() * choices.length)];

const words = ['wet', 'dry'];
function bare() {
  return random() < 0.7
    ? { type: pick('number', 'number', 'integer'), 'x-unit': pick('mm', 'mm', 'mm', 'in') }
    : { type: 'string', enum: words };
}
function field() {
  const node = { ...bare(), title: pick('L', 'L', 'K', 'J') };
  if (random() < 0.2) node['x-scope'] = 'S';
  if (random() < 0.2) node['x-identity'] = { id: pick('i', 'j'), version: '1' };
  return node;
}
function schema(depth, names) {
  const roll = random();
  if (roll < 0.45) {
    const name = pick(...names);
    const node = { $ref: `#/components/schemas/${name}` };
    // Only where the definition has no title, so that writing it out has one meaning.
    if (name === 'Bare') node.title = pick('L', 'K', 'J');
    return node;
  }
  if (depth <= 0 || roll < 0.6) return field();
  if (roll < 0.88) {
    const kept = ['a', 'b', 'c'].filter(() => random() < 0.6);
    return {
      type: 'object',
      properties: Object.fromEntries(kept.map(name => [name, schema(depth - 1, names)])),
    };
  }
  if (roll < 0.94) return { type: 'array', items: schema(depth - 1, names) };
  const first = pick({ type: 'number', 'x-unit': 'mm' }, schema(depth - 1, names));
  return { title: pick('L', 'K'), anyOf: [first, { type: 'null' }] };
}
// Four times inside itself is more than the two that show a tie.
function writtenOut(node, schemas, inside = []) {
  if (Array.isArray(node)) return node.map(item => writtenOut(item, schemas, inside));
  if (!node || typeof node !== 'object') return node;
  if (node.$ref) {
    const { $ref, ...beside } = node;
    const name = $ref.split('/').pop();
    if (inside.filter(outer => outer === name).length === 4) return {};
    return { ...writtenOut(schemas[name], schemas, [...inside, name]), ...beside };
  }
  const entries = Object.entries(node);
  return Object.fromEntries(
    entries.map(([key, value]) => [key, writtenOut(value, schemas, inside)]),
  );
}

const document = (version, root, schemas) => ({
  openapi: '3.1.0',
  info: { title: 'W', version },
  paths: {
    '/r': {
      get: {
        operationId: 'r',
        responses: { 200: { content: { 'application/json': { schema: root } } } },
      },
    },
  },
  components: { schemas },
});
function replyFor(node, next = { value: 0 }) {
  if (node.type === 'object') {
    const entries = Object.entries(node.properties);
    return Object.fromEntries(entries.map(([key, value]) => [key, replyFor(value, next)]));
  }
  next.value++;
  return node.type === 'string' ? words[next.value % 2] : next.value;
}
// The IDs that an earlier contract version taught.
const taught = document('0', {
  type: 'object',
  properties: {
    q: { type: 'number', title: 'L', 'x-unit': 'mm', 'x-identity': { id: 'i', version: '1' } },
  },
});
const number = { type: 'number', unit: 'mm' };
function outcome(library, doc, body, { contexts, known, ...output }) {
  const client = library.session();
  const read = (from, wanted, contractVersion, held, vocabulary) =>
    client.readReply(
      'W',
      from,
      { operationId: 'r', contexts: vocabulary, outputs: [{ name: 'v', ...wanted }] },
      { contractVersion, body: held },
    ).v;
  if (known) read(taught, { label: 'L', scope: null, ...number }, '0', { q: 1 });
  try {
    return { value: read(doc, output, '1', body, contexts) };
  } catch (error) {
    if (!(error instanceof library.ReadError)) throw error;
    return { code: error.code, refusal: error.message };
  }
}

const scopes = [[null], ['S'], ['S', { S: ['a'] }], [null, { S: ['b'] }]];
const requests = ['L', 'K'].flatMap(label =>
  scopes.flatMap(([scope, contexts]) =>
    [number, { type: 'string', values: words }].flatMap(form =>
      [false, true].map(known => ({ label, scope, contexts, known, ...form }))
    )
  )
);
const isRepeat = ({ refusal }) => refusal?.startsWith('duplicate identity');
const isTie = ({ code }) => code === 'ambiguous_match';
const report = {
  seed,
  documents: 0,
  reads: 0,
  values: 0,
  tieNotRepeat: 0,
  repeatNotTie: 0,
  wrong: [],
};
const end = Date.now() + seconds * 1000;
while (Date.now() < end) {
  const names = ['D0', 'D1', 'D2'];
  const schemas = { Bare: bare() };
  names.forEach((name, i) => {
    const made = schema(2, loops ? [...names, 'Bare'] : [...names.slice(0, i), 'Bare']);
    // A definition that is only a reference may lead back to itself, and has nothing to write out.
    schemas[name] = made.$ref ? { type: 'object', properties: { a: made } } : made;
  });
  const all = [...names, 'Bare'];
  const root = { type: 'object', properties: { a: schema(2, all), b: schema(1, all) } };
  const copy = writtenOut(root, schemas);
  if (JSON.stringify(copy).length > 200_000) continue;
  report.documents++;
  const body = replyFor(copy);
  const lost = pick(
    { $ref: 'other.yaml#/F' },
    { $ref: '#/components/schemas/Gone' },
    { $dynamicRef: '#f' },
  );
  const hiding = { ...root, properties: { ...root.properties, lost } };
  for (const request of requests) {
    const wanted = outcome(main, document('1', copy, {}), body, request);
    const found = outcome(prototype, document('1', root, schemas), body, request);
    const hidden = outcome(prototype, document('1', hiding, schemas), body, request);
    report.reads++;
    if (wanted.value !== undefined) report.values++;
    if (isRepeat(wanted) && isTie(found)) report.tieNotRepeat++;
    else if (isTie(wanted) && isRepeat(found)) report.repeatNotTie++;
    else if (found.value !== wanted.value || found.code !== wanted.code) {
      report.wrong.push({ root, schemas, request, wanted, found });
    }
    if (hidden.code !== 'invalid_publication') {
      report.wrong.push({ root: hiding, schemas, request, hidden });
    }
  }
}
report.wrong = { count: report.wrong.length, first: report.wrong.slice(0, 2) };
console.log(JSON.stringify(report));
if (report.wrong.count) process.exitCode = 1;
