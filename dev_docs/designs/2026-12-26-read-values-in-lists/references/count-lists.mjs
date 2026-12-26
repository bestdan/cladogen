// Counts the lists in public OpenAPI documents, and the fields that reading them would open.
//
//   node count-lists.mjs <document.json>...
//
// A field is a schema that describes one value, at the place where the publisher wrote it. It counts once
// for each document, however many replies share it. Only the `application/json` schema of a GET's 200 reply is
// followed, with every `$ref` filled in. Percentages are of all fields, as in the stage record, and take
// for granted that each field has a label and each number a unit.
//
// `check()` runs first, on a small document whose counts are known.
import { readFileSync } from 'node:fs';

const isSchema = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function definition(doc, node) {
  while (typeof node?.$ref === 'string') {
    node = node.$ref.slice(2).split('/').reduce(
      (at, key) => at?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
      doc,
    );
  }
  return node;
}
function kind({ type, format, enum: listed }) {
  if (type === 'number' || type === 'integer') return 'number';
  if (type === 'string' && Array.isArray(listed)) {
    return listed.every(value => typeof value === 'string') ? 'listed text' : 'other';
  }
  if (type === 'boolean') return 'boolean';
  if (type === 'string') return format === 'date' || format === 'date-time' ? 'date' : 'free text';
  return 'other';
}
const combined = ['allOf', 'anyOf', 'oneOf'];
const readable = ['number', 'listed text'];

// What a list holds.
function content(doc, list) {
  const item = definition(doc, list.items);
  if (!isSchema(item)) return 'not said';
  if (item.type === 'object' && isSchema(item.properties)) return 'rows';
  if (item.type === 'array') return 'lists';
  if (kind(item) !== 'other' && !combined.some(key => item[key])) return 'plain values';
  return 'maps, combined schemas or untyped objects';
}

// Whether a row holds a number or listed text, in plain objects.
function hasColumn(doc, node, inside = []) {
  if (node.type !== 'object' || !isSchema(node.properties) || inside.includes(node)) return false;
  return Object.values(node.properties).map(field => definition(doc, field)).filter(isSchema).some(
    field =>
      readable.includes(kind(field)) && !combined.some(key => field[key])
      || hasColumn(doc, field, [...inside, node]),
  );
}

export function count(doc) {
  // For each field and list, every kind of way there. A way is how many lists it passes (2 is two or
  // more), and whether the rest is plain objects.
  const [fields, lists] = [new Map(), new Map()];
  const note = (map, key, node, way) => {
    if (!map.has(key)) map.set(key, { node, ways: new Set() });
    map.get(key).ways.add(way);
  };
  const seen = new Map();
  const todo = [];
  for (const { get } of Object.values(doc.paths)) {
    const schema = definition(doc, get?.responses?.['200'])?.content?.['application/json']?.schema;
    if (schema) todo.push([schema, 0, true]);
  }
  while (todo.length) {
    const [raw, depth, plain] = todo.pop();
    const way = `${depth} ${plain ? 'plain' : 'other'}`;
    if (!seen.has(raw)) seen.set(raw, new Set());
    if (seen.get(raw).has(way)) continue;
    seen.get(raw).add(way);
    const node = definition(doc, raw);
    if (!isSchema(node)) continue;
    const parts = combined.flatMap(key => node[key] ?? []);
    for (const part of parts) todo.push([part, depth, false]);
    if (isSchema(node.additionalProperties)) todo.push([node.additionalProperties, depth, false]);
    if (isSchema(node.properties)) {
      const listed = plain && node.type === 'object';
      for (const field of Object.values(node.properties)) todo.push([field, depth, listed]);
    } else if (node.type === 'array' || node.items) {
      note(lists, raw, node, way);
      // Only an object that lists its fields is a row.
      const rows = node.type === 'array' && content(doc, node) === 'rows';
      if (isSchema(node.items)) todo.push([node.items, Math.min(depth + 1, 2), plain && rows]);
    } else if (!parts.length && node.type !== 'object' && !isSchema(node.additionalProperties)) {
      note(fields, raw, node, way);
    }
  }
  const share = (kinds, ways) => {
    const found = [...fields.values()].filter(({ node, ways: had }) =>
      kinds.includes(kind(node)) && ways.some(way => had.has(way))
    );
    return Math.round(1000 * found.length / fields.size) / 10;
  };
  const stages = { 'numbers and listed text': readable };
  stages['and dates and booleans'] = [...Object.values(stages)[0], 'date', 'boolean'];
  stages['and free text'] = [...stages['and dates and booleans'], 'free text'];
  const percent = {};
  for (const [stage, kinds] of Object.entries(stages)) {
    const ways = [['0 plain'], ['0 plain', '1 plain'], ['0 plain', '1 plain', '2 plain']];
    const [without, withRows, withListsInRows] = ways.map(way => share(kinds, way));
    percent[stage] = { without, withRows, withListsInRows };
  }
  const listed = {};
  const usable = [];
  let [rows, numericId, textId] = [0, 0, 0];
  for (const [raw, { node, ways }] of lists) {
    const place = ways.has('0 plain')
      ? 'reached plainly'
      : ways.has('1 plain')
      ? 'in a row'
      : 'elsewhere';
    const what = content(doc, node);
    ((listed[what] ??= {})[place] ??= 0, listed[what][place]++);
    if (what !== 'rows' || place !== 'reached plainly') continue;
    rows++;
    const row = definition(doc, node.items);
    const { properties } = row;
    if (hasColumn(doc, row)) usable.push(raw);
    const id = isSchema(properties.id) && kind(definition(doc, properties.id));
    numericId += id === 'number';
    textId += id === 'free text';
  }
  // What `check-public.mjs` compares with what the prototype reads.
  const opened = [...fields].filter(([, { node, ways }]) =>
    readable.includes(kind(node)) && (ways.has('0 plain') || ways.has('1 plain'))
  ).map(([raw]) => raw);
  const report = {
    fields: fields.size,
    percent,
    lists: listed,
    'lists of rows, reached plainly': {
      all: rows,
      'with a number or listed text': usable.length,
      'with a number called id': numericId,
      'with free text called id': textId,
    },
  };
  return { report, opened, usable };
}

function check() {
  const rain = { type: 'number' };
  const reply = {
    type: 'object',
    properties: {
      total: rain, // 0 lists
      state: { type: 'string', enum: ['wet', 'dry'] }, // 0 lists
      months: { type: 'array', items: { $ref: '#/components/schemas/Row' } }, // rows
      amounts: { type: 'array', items: { type: 'number' } }, // plain values
      either: { anyOf: [{ type: 'number' }, { type: 'string' }] }, // two fields, combined
      byStation: { type: 'object', additionalProperties: { type: 'number' } }, // map
    },
  };
  const row = {
    type: 'object',
    properties: {
      month: { type: 'integer' }, // 1 list
      note: { type: 'string' }, // 1 list, free text
      place: { type: 'object', properties: { height: { type: 'number' } } }, // 1 list
      gauges: {
        type: 'array',
        items: { type: 'object', properties: { depth: { type: 'number' } } },
      },
    },
  };
  const get = { responses: { 200: { content: { 'application/json': { schema: reply } } } } };
  const doc = { paths: { '/a': { get }, '/b': { get } }, components: { schemas: { Row: row } } };
  const { fields, percent, lists } = count(doc).report;
  const found = JSON.stringify([
    fields,
    percent['numbers and listed text'],
    percent['and free text'],
    lists,
  ]);
  // 10 fields: total, state, one amount, two in `either`, one in the map, month, note, height, depth.
  const wanted = JSON.stringify([
    10,
    { without: 20, withRows: 40, withListsInRows: 50 },
    { without: 20, withRows: 50, withListsInRows: 60 },
    { 'plain values': { 'reached plainly': 1 }, rows: { 'reached plainly': 1, 'in a row': 1 } },
  ]);
  if (found !== wanted) throw Error(`the count is wrong:\n${found}\n${wanted}`);
}
check();
for (const file of import.meta.main ? process.argv.slice(2) : []) {
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  console.log(JSON.stringify({ document: doc.info.title, ...count(doc).report }, null, 1));
}
