// Checks the prototype on public OpenAPI documents, as their publishers wrote them. The README in the
// folder above says how to build the two libraries. Makes no network calls.
//
//   node check-public.mjs <main> <prototype> <document.json or .json.gz> [<shard>/<shards>]
//
// <main> and <prototype> are folders of compiled `src`. These documents have almost no labels and no
// units, so both are added to a copy: a different label for each definition of a number, then the
// field's own name. Each label is read twice over:
//   written out  main reads a copy in which every definition is written out. One that holds itself is
//                written out twice, which is enough to show a tie. The prototype reads the document
//                itself. Both must do the same.
//   ways in      a search that shares no code with the prototype says whether the label can be reached
//                in exactly one way. It also covers the replies that are too large to write out.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const [main, prototype, file, shard = '0/1'] = process.argv.slice(2);
const load = (folder, name) => createRequire(import.meta.url)(resolve(folder, name));
const libraries = { main: load(main, 'index.js'), prototype: load(prototype, 'index.js') };
const { replyFields } = load(prototype, 'document.js');
const [index, shards] = shard.split('/').map(Number);
const maxNodes = 60_000;

const isObject = value => value !== null && typeof value === 'object';
const isSchema = value => isObject(value) && !Array.isArray(value);
const isExample = key => key === 'example' || key === 'examples';
function isNumber({ type }) {
  const types = [type].flat();
  const numeric = types.filter(name => name === 'number' || name === 'integer');
  return numeric.length === 1 && types.every(name => numeric.includes(name) || name === 'null');
}

const bytes = readFileSync(file);
const published = JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);

function withLabels(pass) {
  const doc = structuredClone(published);
  const done = new Set();
  (function visit(node) {
    if (!isObject(node)) return;
    if (isSchema(node.properties)) {
      for (const [name, field] of Object.entries(node.properties)) {
        if (!isSchema(field) || !isNumber(field) || done.has(field)) continue;
        done.add(field);
        field.title = pass === 'name' ? field.title ?? name : `definition ${done.size}`;
        field['x-unit'] = 'u';
        if (String(field.description).startsWith('Unit: ')) delete field.description;
      }
    }
    for (const [key, value] of Object.entries(node)) if (!isExample(key)) visit(value);
  })(doc);
  return doc;
}
function definition(doc, node) {
  while (typeof node?.$ref === 'string') {
    node = node.$ref.slice(2).split('/').reduce(
      (at, key) => at?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
      doc,
    );
  }
  return node;
}

// Undefined if the result would be too large.
function writtenOut(doc, schema) {
  let nodes = 0;
  function visit(node, inside) {
    if (++nodes > maxNodes) throw new RangeError('too large');
    if (Array.isArray(node)) return node.map(item => visit(item, inside));
    if (!isObject(node)) return node;
    if (typeof node.$ref === 'string') {
      return inside.filter(ref => ref === node.$ref).length === 2
        ? {}
        : visit(definition(doc, node), [...inside, node.$ref]);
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
// A reply with a different number in each place that is reached through plain objects alone.
function replyFor(schema, next = { value: 1000 }) {
  if (schema.type === 'object' && isSchema(schema.properties)) {
    const entries = Object.entries(schema.properties).filter(([, field]) => isSchema(field));
    return Object.fromEntries(entries.map(([key, field]) => [key, replyFor(field, next)]));
  }
  return ++next.value;
}

// Every schema below a reply, with what leads to it. `plain` is a step that Cladogen can read through.
function graph(doc, root) {
  const steps = new Map();
  const into = new Map([[root, []]]);
  for (const node of into.keys()) {
    const found = [];
    const add = (value, plain) => {
      const child = definition(doc, value);
      if (isSchema(child)) found.push({ child, plain });
    };
    for (const field of Object.values(node.properties ?? {})) add(field, node.type === 'object');
    for (const key of ['items', 'additionalProperties']) add(node[key], false);
    for (const key of ['allOf', 'anyOf', 'oneOf']) {
      for (const part of node[key] ?? []) add(part, false);
    }
    steps.set(node, found);
    for (const { child, plain } of found) {
      if (!into.has(child)) into.set(child, []);
      into.get(child).push({ parent: node, plain });
    }
  }
  const kept = new Map();
  // Whether every way from the reply to `inner` passes through `outer`.
  function encloses(outer, inner) {
    if (!kept.has(outer)) {
      const reached = new Set(outer === root ? [] : [root]);
      for (const node of reached) {
        for (const { child } of steps.get(node)) if (child !== outer) reached.add(child);
      }
      kept.set(outer, reached);
    }
    return !kept.get(outer).has(inner);
  }
  return { into, encloses };
}
function waysIn({ into, encloses }, root, fields) {
  // Back from the fields through plain steps. None of them can be read unless this gets to the reply.
  const plain = new Set(fields);
  for (const node of plain) for (const way of into.get(node)) if (way.plain) plain.add(way.parent);
  if (!plain.has(root)) return 'not in a plain object';
  // Whether there is one way back to the reply, among the ways that count.
  function single(counts) {
    const passed = new Set();
    let [node, ...others] = fields;
    if (others.length) return false;
    for (;;) {
      const ways = into.get(node).filter(({ parent }) => counts(node, parent));
      if (node === root) return !ways.length;
      if (ways.length !== 1 || passed.has(node)) return false;
      passed.add(node);
      node = ways[0].parent;
    }
  }
  if (single(() => true)) return 'one place';
  const apart = single((node, parent) => !encloses(node, parent));
  return apart ? 'tie, only because a definition holds itself' : 'tie';
}

const report = { replies: 0, writtenOut: 0, waysIn: 0, differences: [], fields: {} };
const walks = [];
function outcome(library, doc, operationId, label, body) {
  const { title, version: contractVersion } = doc.info;
  const outputs = [{ name: 'v', label, scope: null, type: 'number', unit: 'u' }];
  try {
    return library.session().readReply(
      title,
      doc,
      { operationId, outputs },
      { contractVersion, body },
    ).v;
  } catch (error) {
    return error instanceof library.ReadError ? error.message : `crash: ${error.stack}`;
  }
}
for (const pass of ['definition', 'name']) {
  const doc = withLabels(pass);
  const replies = Object.entries(doc.paths).flatMap(([route, { get }]) => {
    const response = definition(doc, get?.responses?.['200']);
    const schema = response?.content?.['application/json']?.schema;
    return schema && get.operationId ? [{ route, get, response, schema }] : [];
  }).filter((_, i) => i % shards === index);
  for (const { route, get, response, schema } of replies) {
    const { operationId } = get;
    const only = operation => ({ ...doc, paths: { [route]: { get: operation } } });
    const root = definition(doc, schema);
    const links = graph(doc, root);
    const labels = new Map();
    for (const node of links.into.keys()) {
      for (const field of Object.values(node.properties ?? {})) {
        if (!isSchema(field) || field.title === undefined || field['x-unit'] !== 'u') continue;
        labels.set(field.title, (labels.get(field.title) ?? new Set()).add(field));
      }
    }
    const start = performance.now();
    const listed = replyFields('validate', { kind: 'output' }, { doc, responses: get.responses });
    walks.push({ ms: performance.now() - start, size: listed.length });
    const byLabel = Map.groupBy(listed, field => field.label);
    if (pass === 'definition') report.replies++;
    const copy = writtenOut(doc, schema);
    const body = copy && replyFor(copy);
    const content = { 'application/json': { schema: copy } };
    const expanded = copy && only({ ...get, responses: { 200: { ...response, content } } });
    for (const [label, fields] of labels) {
      const note = (check, wanted, found) =>
        report.differences.push({ check, operationId, label, wanted, found });
      if (copy) {
        report.writtenOut++;
        const wanted = outcome(libraries.main, expanded, operationId, label, body);
        const found = outcome(libraries.prototype, only(get), operationId, label, body);
        if (found !== wanted) note('written out', wanted, found);
      }
      report.waysIn++;
      const verdict = waysIn(links, root, fields);
      const found = byLabel.get(label) ?? [];
      const readable = found.some(field => !field.skipped);
      const said = !readable ? 'not in a plain object' : found.length > 1 ? 'tie' : 'one place';
      if (!verdict.startsWith(said)) note('ways in', verdict, said);
      if (pass === 'definition') report.fields[verdict] = (report.fields[verdict] ?? 0) + 1;
    }
  }
}
const at = (key, part) => {
  const sorted = walks.map(walk => walk[key]).sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] * 10)
    / 10;
};
report.walk = {
  medianMs: at('ms', 0.5),
  maxMs: at('ms', 1),
  medianSize: at('size', 0.5),
  maxSize: at('size', 1),
};
report.differences = { count: report.differences.length, first: report.differences.slice(0, 5) };
console.log(JSON.stringify(report, null, 2));
if (report.differences.count) process.exitCode = 1;
