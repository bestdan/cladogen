// Checks the prototype on public OpenAPI documents. The README in the folder above says how to build
// the two libraries. Makes no network calls.
//
//   node check-public.mjs <main> <prototype> <document.json>...
//
// <main> and <prototype> are folders of compiled `src`. Each GET reply is written out, so that it has no
// `$ref`. One that holds itself is written out twice. These documents have almost no labels and no units,
// so both are added, in two passes:
//   place  every field gets its own label. Each list of rows is read, with all its columns that hold a
//          number or listed text, from a reply of three rows with a different value in every cell. The
//          rows must be the ones put there.
//   name   each field is labelled with its own name. Each name outside every list is read as one value, by
//          both libraries. What `main` returns, the prototype must return. What only the prototype returns
//          must be the value at the one place outside every list that has the name.
//
// It also checks `count-lists.mjs`: the fields and lists that it says can be read must be the ones that the
// prototype finds, one by one.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { count } from './count-lists.mjs';

const [main, prototype, ...files] = process.argv.slice(2);
const load = folder => createRequire(import.meta.url)(resolve(folder, 'index.js'));
const { replyFields } = createRequire(import.meta.url)(resolve(prototype, 'document.js'));
const libraries = { main: load(main), prototype: load(prototype) };
const maxNodes = 20_000;
const isSchema = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isExample = key => key === 'example' || key === 'examples';

function writtenOut(doc, schema) {
  let nodes = 0;
  function visit(node, inside) {
    if (++nodes > maxNodes) throw new RangeError('too large');
    if (Array.isArray(node)) return node.map(item => visit(item, inside));
    if (!isSchema(node)) return node;
    if (typeof node.$ref === 'string') {
      if (inside.filter(ref => ref === node.$ref).length === 2) return {};
      const found = node.$ref.slice(2).split('/').reduce(
        (at, key) => at?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
        doc,
      );
      const copy = visit(found, [...inside, node.$ref]);
      return node['x-tag'] ? { ...copy, 'x-tag': node['x-tag'] } : copy;
    }
    const entries = Object.entries(node).filter(([key]) => !isExample(key));
    return Object.fromEntries(entries.map(([key, value]) => [key, visit(value, inside)]));
  }
  try {
    return visit(schema, []);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}
const isNumber = ({ type }) => type === 'number' || type === 'integer';
const isText = ({ type, enum: listed }) =>
  type === 'string' && Array.isArray(listed) && listed.length > 0
  && listed.every(value => typeof value === 'string');
const isRow = node => isSchema(node) && node.type === 'object' && isSchema(node.properties);

function label(schema, pass) {
  let last = 0;
  (function visit(node) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isSchema(node)) return;
    if (isSchema(node.properties)) {
      for (const [name, field] of Object.entries(node.properties)) {
        if (!isSchema(field)) continue;
        field.title = pass === 'name' ? name : `place ${++last}`;
        if (isNumber(field)) field['x-unit'] = 'u';
        if (String(field.description).startsWith('Unit: ')) delete field.description;
      }
    }
    for (const [key, value] of Object.entries(node)) if (key !== 'enum') visit(value);
  })(schema);
}
// The fields of an object, through objects alone, and the lists of rows among them.
function inside(node, path = [], found = { fields: [], lists: [] }) {
  for (const [name, field] of Object.entries(node.properties)) {
    if (!isSchema(field)) continue;
    const at = [...path, name];
    if (isNumber(field) && !field.anyOf || isText(field)) found.fields.push({ path: at, field });
    else if (isRow(field)) inside(field, at, found);
    else if (field.type === 'array' && isRow(field.items)) {
      found.lists.push({ path: at, row: field.items });
    }
  }
  return found;
}
let last = 0;
const value = field => isText(field) ? field.enum[++last % field.enum.length] : ++last;
function put(body, path, wanted) {
  let at = body;
  for (const key of path.slice(0, -1)) at = at[key] ??= {};
  at[path.at(-1)] = wanted;
  return body;
}
const request = (name, field) => ({
  name,
  label: field.title,
  scope: null,
  ...(isText(field) ? { type: 'string', values: field.enum } : { type: 'number', unit: 'u' }),
});
function outcome(library, provider, operation, output, body) {
  const info = { title: provider, version: '1' };
  const doc = { openapi: '3.1.0', info, paths: { '/r': { get: operation } } };
  const wanted = { operationId: 'r', outputs: [output] };
  try {
    const reply = { contractVersion: '1', body };
    return { value: library.session().readReply(provider, doc, wanted, reply)[output.name] };
  } catch (error) {
    if (!(error instanceof library.ReadError)) throw error;
    return { code: error.code, refusal: error.message };
  }
}
const operationFor = schema => ({
  operationId: 'r',
  responses: { 200: { content: { 'application/json': { schema } } } },
});

for (const file of files) {
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  const provider = doc.info.title;
  const report = {
    document: provider,
    replies: 0,
    tooLarge: 0,
    lists: { read: 0, cells: 0, noColumn: 0, wrong: [] },
    single: { reads: 0, sameValue: 0, onlyThePrototypeReads: 0, stillRefused: 0, wrong: [] },
  };
  const small = Object.entries(doc.paths).filter(([, { get }]) =>
    get?.responses?.['200'] && writtenOut(doc, get.responses['200'])
  );
  report.tooLarge = Object.values(doc.paths).filter(({ get }) => get?.responses?.['200']).length
    - small.length;
  const { opened, usable } = count({ ...doc, paths: Object.fromEntries(small) });
  [...opened, ...usable].forEach((raw, i) => raw['x-tag'] = `tag ${i}`);
  const wanted = new Set([...opened, ...usable].map(raw => raw['x-tag']));
  const seen = new Set();
  for (const [, { get }] of small) {
    const reply = writtenOut(doc, get.responses['200']);
    const schema = reply?.content?.['application/json']?.schema;
    if (!isSchema(schema)) continue;
    report.replies++;
    label(schema, 'place');
    const operation = operationFor(schema);
    const places = new Map();
    (function visit(node) {
      if (node === null || typeof node !== 'object') return;
      if (node.title && node['x-tag']) places.set(node.title, node['x-tag']);
      Object.values(node).forEach(visit);
    })(schema);
    for (const field of replyFields('validate', { kind: 'operation' }, operation)) {
      const { label, skipped, lists, type, values } = field;
      if (!skipped && lists < 2 && (type || values)) {
        seen.add(places.get(label) ?? `no tag: ${label}`);
      }
    }
    const root = isRow(schema) ? inside(schema) : { fields: [], lists: [] };
    if (schema.type === 'array' && isRow(schema.items)) {
      root.lists.push({ path: [], row: schema.items });
    }
    for (const { path, row } of root.lists) {
      const { fields } = inside(row);
      if (!fields.length) {
        report.lists.noColumn++;
        continue;
      }
      const cells = [1, 2, 3].map(() => fields.map(({ field }) => value(field)));
      const rows = cells.map(row =>
        fields.reduce((body, { path }, i) => put(body, path, row[i]), {})
      );
      const body = path.length ? put({}, path, rows) : rows;
      const columns = fields.map(({ field }, i) => request(`c${i}`, field));
      const wanted = cells.map(row => Object.fromEntries(row.map((cell, i) => [`c${i}`, cell])));
      const key = fields.findIndex(({ field }) => isNumber(field));
      const output = { name: 'v', key: key < 0 || columns.length < 2 ? null : `c${key}`, columns };
      const found = outcome(libraries.prototype, provider, operation, output, body);
      report.lists.read++;
      report.lists.cells += 3 * columns.length;
      if (JSON.stringify(found.value) !== JSON.stringify(wanted)) {
        report.lists.wrong.push({ operation: get.operationId, path, found });
      }
      const list = path.reduce((node, key) => node.properties[key], schema);
      seen.add(list['x-tag'] ?? `no tag: ${get.operationId} ${path}`);
    }
    if (!isRow(schema)) continue;
    label(schema, 'name');
    const { fields } = inside(schema);
    const body = {};
    for (const place of fields) put(body, place.path, place.value = value(place.field));
    for (const [name, places] of Map.groupBy(fields, ({ field }) => field.title)) {
      const [{ field, value: only }] = places;
      const output = request('v', field);
      const [before, after] = ['main', 'prototype'].map(library =>
        outcome(libraries[library], provider, operation, output, body)
      );
      report.single.reads++;
      const note = () =>
        report.single.wrong.push({ operation: get.operationId, name, before, after });
      if (before.code === undefined) {
        report.single.sameValue++;
        if (after.value !== before.value) note();
      } else if (after.code === undefined) {
        report.single.onlyThePrototypeReads++;
        if (before.code !== 'ambiguous_match' || places.length > 1 || after.value !== only) note();
      } else report.single.stillRefused++;
    }
  }
  const missing = [...wanted].filter(tag => !seen.has(tag));
  const extra = [...seen].filter(tag => !wanted.has(tag));
  report.counted = {
    same: wanted.size - missing.length,
    missing: missing.length,
    extra: extra.length,
  };
  if (missing.length || extra.length) process.exitCode = 1;
  report.counted.first = [
    ...extra.slice(0, 3),
    ...[...opened, ...usable].filter(raw => missing.includes(raw['x-tag'])).slice(0, 3),
  ];
  for (const part of [report.lists, report.single]) {
    if (part.wrong.length) process.exitCode = 1;
    part.wrong = { count: part.wrong.length, first: part.wrong.slice(0, 3) };
  }
  console.log(JSON.stringify(report));
}
