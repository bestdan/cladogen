// Reads one public document with a compiled copy of the library, and prints what happened as JSON.
// `run.mjs` starts one of these for each document.
//
//   node read.mjs <compiled src/index.js> <document.json or .json.gz>
//
// These documents hold almost no labels and no units, so both are added to a copy by rule. Every
// number listed under `properties` gets one, in two passes:
//   definition  a different label for each definition, so a tie means the definition is shared
//   name        its published title, or else the field's own name, so fields that share one compete
//
// `places` finds where each label sits without using the library. A value is right only if its label
// sits in one place outside lists, and it is the value put there. Returning any other is wrong.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const [library, file] = process.argv.slice(2);
const { session, ReadError } = createRequire(import.meta.url)(resolve(library));

// A reply is left out if copying in every reference makes it larger than this. Raising it to a
// million changes nothing for these documents.
const maxNodes = Number(process.env.MAX_NODES ?? 60_000);
const numeric = ['number', 'integer'];
const isObject = value => value !== null && typeof value === 'object';
const isExample = key => key === 'example' || key === 'examples';

function isNumber({ type }) {
  if (!Array.isArray(type)) return numeric.includes(type);
  return type.length === 2 && type.includes('null') && type.some(name => numeric.includes(name));
}

function withLabels(published, pass) {
  const doc = structuredClone(published);
  const labelled = new Set();
  (function visit(node) {
    if (!isObject(node)) return;
    if (!Array.isArray(node) && isObject(node.properties)) {
      for (const [name, field] of Object.entries(node.properties)) {
        if (!isObject(field) || !isNumber(field) || labelled.has(field)) continue;
        labelled.add(field);
        field.title = pass === 'name' ? field.title ?? name : `definition ${labelled.size}`;
        field['x-unit'] = 'u';
        if (String(field.description).startsWith('Unit: ')) delete field.description;
      }
    }
    for (const [key, value] of Object.entries(node)) if (!isExample(key)) visit(value);
  })(doc);
  return doc;
}

// Copies in what each `$ref` names. A schema that refers to itself keeps its `$ref`.
function withoutReferences(doc, part) {
  let nodes = 0;
  function named(ref) {
    return ref.slice(2).split('/').reduce(
      (node, key) => node?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
      doc,
    );
  }
  function visit(node, inside) {
    if (++nodes > maxNodes) throw new RangeError('too large');
    if (!isObject(node)) return node;
    if (Array.isArray(node)) return node.map(item => visit(item, inside));
    if (typeof node.$ref === 'string') {
      if (inside.includes(node.$ref)) return { $ref: node.$ref };
      return visit(named(node.$ref), [...inside, node.$ref]);
    }
    return Object.fromEntries(
      Object.entries(node).filter(([key]) => !isExample(key))
        .map(([key, value]) => [key, visit(value, inside)]),
    );
  }
  try {
    return visit(part, []);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

function places(schema) {
  const found = [];
  (function visit(node, path, where, untyped) {
    if (!isObject(node)) return;
    const here = untyped || (isObject(node.properties) && node.type === undefined);
    for (const [name, field] of Object.entries(node.properties ?? {})) {
      const at = [...path, name];
      if (isObject(field) && isNumber(field) && field.title !== undefined) {
        found.push({ path: at, holder: path.at(-1), where, untyped: here, label: field.title });
      }
      visit(field, at, where, here);
    }
    visit(node.items, path, 'list', here);
    visit(node.additionalProperties, path, where === 'list' ? where : 'map', here);
    for (const key of ['allOf', 'anyOf', 'oneOf']) {
      for (const part of node[key] ?? []) {
        visit(part, path, where === 'object' ? 'combined schema' : where, here);
      }
    }
  })(schema, [], 'object', false);
  return found;
}

// Puts a different number in each plain object, and notes it on the place.
function replyFor(found) {
  const body = {};
  let last = 1000;
  for (const place of found) {
    if (place.where !== 'object') continue;
    let at = body;
    for (const key of place.path.slice(0, -1)) at = at[key] = isObject(at[key]) ? at[key] : {};
    at[place.path.at(-1)] = place.value = ++last;
  }
  return body;
}

const bytes = readFileSync(file);
const published = JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
const { title: provider, version: contractVersion } = published.info;
const report = { reads: 0, crashes: [], wrong: [], counts: {} };
function count(group, result) {
  const results = report.counts[group] ??= {};
  results[result] = (results[result] ?? 0) + 1;
}

// The library also matches a scope's own name against the parent, so this must be no field's name.
const scopeName = 'the parent asked for';

// `sharing` is every place that has the label, and the parent asked for if there is one.
function read(group, doc, operationId, label, sharing, body, parent) {
  report.reads++;
  const wanted = { name: 'v', label, scope: parent ? scopeName : null, type: 'number', unit: 'u' };
  const request = {
    operationId,
    contexts: parent && { [scopeName]: [parent] },
    outputs: [wanted],
  };
  const single = sharing.filter(place => place.where !== 'list');
  const [only, ...others] = single.length ? single : sharing;
  try {
    const { v } = session().readReply(provider, doc, request, { contractVersion, body });
    const right = others.length ? undefined : only?.value;
    // With no right answer, any return is wrong, even an empty one.
    if (right === undefined || v !== right) {
      report.wrong.push({ group, operationId, label, returned: v, right });
    }
    count(group, 'value');
    return undefined;
  } catch (error) {
    if (!(error instanceof ReadError)) {
      report.crashes.push({ group, operationId, label, error: String(error) });
      return undefined;
    }
    const refusal = `${error.code}, ${error.message.replace(/: v$/, '')}`;
    count(group, refusal);
    // Refusing is safe. This records a shape that the library does not read.
    if (only?.where === 'object' && !others.length) {
      const why = only.untyped ? 'an object around it has no type' : refusal;
      count(`${group}, refused though in one plain object`, why);
    }
    return error.code;
  }
}

for (const pass of ['definition', 'name']) {
  const doc = withLabels(published, pass);
  const first = pass === 'definition';
  for (const [route, { get }] of Object.entries(doc.paths)) {
    if (!get?.operationId) continue;
    const { operationId } = get;
    // Looks only for a crash or a value on the untouched document. It cannot show what is readable.
    if (first) read('as published', published, operationId, 'no field has this label', [], {});
    const success = get.responses?.['200'];
    const reply = success && withoutReferences(doc, success);
    const schema = reply?.content?.['application/json']?.schema;
    if (!schema) {
      const why = !success ? 'no 200 reply' : reply ? 'no application/json reply' : 'too large';
      if (first) count('operations left out', why);
      continue;
    }
    const found = places(schema);
    const body = replyFor(found);
    // The first read gave the library every path. Doing that for each label takes most of the time.
    const paths = { [route]: { get: { ...get, responses: { 200: reply } } } };
    const expanded = { ...doc, paths };
    if (!first) {
      for (const label of new Set(found.map(place => place.label))) {
        const sharing = found.filter(place => place.label === label);
        const group = sharing.length > 1 ? 'name in several places' : 'name in one place';
        read(group, expanded, operationId, label, sharing, body);
      }
      continue;
    }
    for (const { where, label, holder } of found) {
      count('where numbers sit', where);
      if (where !== 'object') continue;
      const sharing = found.filter(place => place.label === label);
      const refused = read('definition', expanded, operationId, label, sharing, body);
      if (refused !== 'ambiguous_match' || !holder) continue;
      const held = sharing.filter(place => place.holder === holder);
      read('tie with the parent as scope', expanded, operationId, label, held, body, holder);
    }
  }
}
console.log(JSON.stringify(report));
