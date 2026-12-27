// Prepares one public document for `read.mjs` and `lists.mjs`, without using the library: adds labels
// and units to a copy, and copies in what each `$ref` names.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

// A reply is left out if copying in every reference makes it larger than this. Raising it to a
// million changes nothing for these documents.
const maxNodes = Number(process.env.MAX_NODES ?? 60_000);
const numeric = ['number', 'integer'];
const isExample = key => key === 'example' || key === 'examples';
export const isObject = value => value !== null && typeof value === 'object';

export function isNumber({ type }) {
  if (!Array.isArray(type)) return numeric.includes(type);
  return type.length === 2 && type.includes('null') && type.some(name => numeric.includes(name));
}
export function isListedText({ type, enum: listed }) {
  return type === 'string' && Array.isArray(listed) && listed.length > 0
    && listed.every(value => typeof value === 'string');
}

export function load(file) {
  const bytes = readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
}

// Labels every field under `properties` that `isWanted` accepts, and gives each number a unit.
export function withLabels(published, pass, isWanted = isNumber) {
  const doc = structuredClone(published);
  const labelled = new Set();
  (function visit(node) {
    if (!isObject(node)) return;
    if (!Array.isArray(node) && isObject(node.properties)) {
      for (const [name, field] of Object.entries(node.properties)) {
        if (!isObject(field) || !isWanted(field) || labelled.has(field)) continue;
        labelled.add(field);
        field.title = pass === 'name' ? field.title ?? name : `definition ${labelled.size}`;
        if (isNumber(field)) field['x-unit'] = 'u';
        if (String(field.description).startsWith('Unit: ')) delete field.description;
      }
    }
    for (const [key, value] of Object.entries(node)) if (!isExample(key)) visit(value);
  })(doc);
  return doc;
}

// Copies in what each `$ref` names. A schema that refers to itself keeps its `$ref`.
export function withoutReferences(doc, part) {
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
