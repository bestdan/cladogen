// Checks the prototype on random contracts and replies. The README in the folder above says how to build it.
//
//   node check-random.mjs <prototype> <seed> <seconds>
//
// `expected` states the proposed rules again, without the library's code. It works out from the contract and
// the reply whether a read returns, and what. Every value in a reply is different, except a repeated key, so a
// value from another row or another list cannot pass. Refusals are compared only as refusals, not by code.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [folder, seed, seconds] = process.argv.slice(2);
const { session, ReadError } = createRequire(import.meta.url)(resolve(folder, 'index.js'));

// mulberry32
let state = Math.imul(Number(seed), 2654435761) >>> 0;
function random() {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(state ^ (state >>> 15), state | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (...choices) => choices[Math.floor(random() * choices.length)];
const chance = share => random() < share;

// The contract.
const labels = ['Rain', 'Rain', 'Snow', 'Month', 'Month'];
function field() {
  const title = pick(...labels);
  const node = { title, 'x-unit': title === 'Month' ? 'months' : pick('mm', 'mm', 'mm', 'in') };
  if (chance(0.1)) node['x-scope'] = 'S';
  if (chance(0.1)) node['x-identity'] = { id: pick('i', 'j'), version: '1' };
  if (chance(0.2)) return { ...node, anyOf: [{ type: 'number' }, { type: 'null' }] };
  // Its `anyOf` could contradict its type, so it is not read.
  if (chance(0.05)) return { ...node, type: 'number', anyOf: [{ minimum: 0 }] };
  return { ...node, type: 'integer' };
}
function object(depth) {
  const names = ['a', 'b', 'c', 'd'].filter(() => chance(0.7));
  const node = {
    type: 'object',
    properties: Object.fromEntries(names.map(name => [name, schema(depth - 1)])),
  };
  if (chance(0.1)) node.if = { properties: { a: { const: 1 } } };
  if (chance(0.03)) node.additionalProperties = field();
  return node;
}
function schema(depth) {
  if (depth <= 0 || chance(0.5)) return field();
  if (chance(0.3)) return object(depth);
  const list = { type: 'array', items: chance(0.1) ? field() : object(depth) };
  if (chance(0.15)) list.title = pick(...labels);
  if (chance(0.05)) return { ...list, prefixItems: [field()] };
  if (chance(0.1)) return { ...list, type: ['array', 'null'] };
  if (chance(0.05)) {
    const { title, ...untitled } = list;
    const either = pick(
      { title, anyOf: [untitled, { type: 'null' }] },
      { anyOf: [list, { type: 'null' }] },
    );
    // A schema has no `title` rather than an undefined one.
    return JSON.parse(JSON.stringify(either));
  }
  return list;
}

// Every labelled place, by the proposed rules: how many lists it is in, which list, and whether it can be read.
const isObject = node => node.type === 'object' && node.properties !== undefined;
// A list may also be null, in two spellings. It then counts as a list, but can't be read.
const isList = node => [node.type].flat().includes('array');
const listOf = node => [node, ...node.anyOf ?? []].find(isList);
function places(root) {
  const found = [];
  function visit(node, at) {
    const { path, holder, lists, readable } = at;
    const name = path.at(-1) ?? holder;
    const plain = node.type === 'integer' && !node.anyOf
      || node.type === undefined && node.anyOf?.some(({ type }) => type === 'number');
    const inner = listOf(node);
    const ofRows = inner !== undefined && isObject(inner.items);
    found.push({
      ...at,
      label: isObject(node) || ofRows ? undefined : node.title,
      unit: node['x-unit'],
      scope: node['x-scope'],
      id: node['x-identity']?.id,
      lists: inner ? lists + 1 : lists,
      readable: readable && plain && path.length > 0,
      nullable: node.anyOf !== undefined,
    });
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      visit(child, {
        ...at,
        path: [...path, key],
        holder: name,
        readable: readable && isObject(node),
      });
    }
    const blind = { ...at, holder: name, readable: false };
    if (node.additionalProperties) visit(node.additionalProperties, blind);
    for (const key of ['prefixItems', 'items']) {
      for (const child of [node[key] ?? []].flat()) {
        const first = node.type === 'array' && ofRows && lists === 0 && !node.prefixItems
          && key === 'items';
        visit(child, {
          path: [],
          holder: name,
          lists: lists + 1,
          list: at.list ?? path,
          readable: readable && first,
        });
      }
    }
    for (const child of node.anyOf ?? []) {
      if (isList(child)) visit(child, { ...blind, holder });
    }
  }
  visit(root, { path: [], lists: 0, readable: true });
  return found;
}

// A reply, with every number different.
let last = 100;
const damage = { value: 0 };
function reply(node) {
  if (isObject(node)) {
    const entries = Object.entries(node.properties).filter(() => !chance(damage.value));
    return Object.fromEntries(entries.map(([key, child]) => [key, reply(child)]));
  }
  if (node.type === 'array') {
    if (chance(damage.value)) return pick(null, 7, {});
    const rows = Array.from({ length: pick(0, 1, 2, 3, 4) }, () => reply(node.items));
    if (chance(damage.value)) rows.push(pick(null, 7, []));
    // Two rows with a value in common.
    if (rows.length > 1 && damage.value && chance(0.3)) {
      const [first, second] = rows.map(row => Object(row));
      const name = pick(...Object.keys(first), 'a');
      if (Object.hasOwn(first, name) && Object.hasOwn(second, name)) second[name] = first[name];
    }
    return rows;
  }
  if (chance(damage.value)) return pick(null, 'x', 1.5, 3, 3);
  if (node.anyOf && node.type === undefined && chance(0.2)) return null;
  return ++last;
}

const refusal = Symbol('refusal');
const get = (body, path) =>
  path.reduce(
    (at, key) =>
      at !== null && typeof at === 'object' && !Array.isArray(at) && Object.hasOwn(at, key)
        ? at[key]
        : refusal,
    body,
  );
function expected(root, body, { contexts = {}, outputs: [output] }) {
  const all = places(root);
  const scopeOf = ({ scope, holder }) => {
    const said = new Set(scope === undefined ? [] : [scope]);
    for (const [name, words] of Object.entries(contexts)) {
      if (words.includes(holder)) said.add(name);
    }
    return said.size > 1 ? undefined : [...said][0] ?? null;
  };
  // The one place that fits, or a refusal.
  function only(wanted, lists, within) {
    const fits = all.filter(place =>
      place.label === wanted.label && place.lists === lists && scopeOf(place) === wanted.scope
      && (!within || place.list === within) && (!place.readable || place.unit === wanted.unit)
    );
    if (fits.length !== 1 || !fits[0].readable) return refusal;
    const [{ id }] = fits;
    const repeated = id
      && all.some(place => place !== fits[0] && place.id === id && scopeOf(place) === wanted.scope);
    return repeated ? refusal : fits[0];
  }
  function cell(from, { path, nullable }) {
    const value = get(from, path);
    // Only a nullable number is a `number`. The rest are integers.
    return (nullable ? value === null || Number.isFinite(value) : Number.isInteger(value))
      ? value
      : refusal;
  }
  if (!output.columns) {
    const place = only(output, 0);
    return place === refusal ? refusal : cell(body, place);
  }
  const { key, columns } = output;
  const values = columns.filter(({ name }) => name !== key).map(column => only(column, 1));
  if (values.includes(refusal) || values.some(({ list }) => list !== values[0].list)) {
    return refusal;
  }
  const { list } = values[0];
  const chosen = columns.map(column => [column.name, only(column, 1, column.name === key && list)]);
  if (chosen.some(([, place]) => place === refusal)) return refusal;
  if (new Set(chosen.map(([, place]) => place)).size < chosen.length) return refusal;
  const items = get(body, list);
  if (!Array.isArray(items)) return refusal;
  const rows = items.map(row => chosen.map(([name, place]) => [name, cell(row, place)]));
  if (rows.flat().some(([, value]) => value === refusal)) return refusal;
  const table = rows.map(row => Object.fromEntries(row));
  const keys = table.map(row => row[key]);
  if (key && (keys.includes(null) || new Set(keys).size < keys.length)) return refusal;
  return table;
}

const amount = (name, label, scope) => ({
  name,
  label,
  scope,
  type: 'number',
  unit: label === 'Month' ? 'months' : 'mm',
});
function request() {
  const scope = pick(null, null, null, 'S');
  const contexts = pick(undefined, undefined, { S: ['a'] }, { S: ['b'] });
  const [rain, snow, month] = ['Rain', 'Snow', 'Month'].map((label, i) =>
    amount(['rain', 'snow', 'month'][i], label, scope)
  );
  const output = pick(
    { ...rain, name: 'v' },
    { name: 'v', key: 'month', columns: [month, rain] },
    { name: 'v', key: 'month', columns: [rain, month] },
    { name: 'v', key: 'month', columns: [month, rain, snow] },
    { name: 'v', key: null, columns: [rain] },
    { name: 'v', key: null, columns: [rain, month] },
  );
  return { operationId: 'r', contexts, outputs: [output] };
}
const report = {
  seed: Number(seed),
  reads: 0,
  singles: 0,
  tables: 0,
  rows: 0,
  refusals: 0,
  badReplies: 0,
};
const end = performance.now() + 1000 * Number(seconds);
while (performance.now() < end) {
  const root = object(3);
  const doc = {
    info: { title: 'W', version: '1' },
    paths: {
      '/r': {
        get: {
          operationId: 'r',
          responses: { 200: { content: { 'application/json': { schema: root } } } },
        },
      },
    },
  };
  damage.value = 0;
  const good = reply(root);
  damage.value = 0.03;
  const bad = reply(root);
  for (let i = 0; i < 12; i++) {
    const wanted = request();
    const body = pick(good, bad);
    const right = expected(root, body, wanted);
    let found = refusal;
    try {
      found = session().readReply('W', doc, wanted, { contractVersion: '1', body }).v;
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
    }
    report.reads++;
    if (right === refusal) report.refusals++;
    else if (Array.isArray(right)) report.tables++, report.rows += right.length;
    else report.singles++;
    if (right === refusal && body === bad && expected(root, good, wanted) !== refusal) {
      report.badReplies++;
    }
    const same = found === refusal || right === refusal
      ? found === right
      : JSON.stringify(found) === JSON.stringify(right);
    if (!same) {
      const show = value => value === refusal ? 'a refusal' : value;
      console.log(JSON.stringify({ root, wanted, body, right: show(right), found: show(found) }));
      process.exit(1);
    }
  }
}
console.log(JSON.stringify(report));
