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

// Finds the part of a document that a `$ref` names.
function named(doc, ref) {
  return ref.slice(2).split('/').reduce(
    (node, key) => node?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
    doc,
  );
}

// Labels every field under `properties` that `isWanted` accepts, and gives each number a unit. A field
// can also be a `$ref` to its definition. It then becomes a copy, and shares its definition's label in
// the definition pass.
export function withLabels(published, pass, isWanted = isNumber) {
  const doc = structuredClone(published);
  const definitions = new Map();
  (function visit(node) {
    if (!isObject(node)) return;
    if (!Array.isArray(node) && isObject(node.properties)) {
      for (const [name, field] of Object.entries(node.properties)) {
        let definition = field;
        while (typeof definition?.$ref === 'string') definition = named(doc, definition.$ref);
        if (!isObject(definition) || !isWanted(definition)) continue;
        if (!definitions.has(definition)) {
          const label = `definition ${definitions.size + 1}`;
          definitions.set(definition, { label, title: definition.title });
        }
        const { label, title } = definitions.get(definition);
        const labelled = field === definition ? field : { ...definition };
        node.properties[name] = labelled;
        labelled.title = pass === 'name' ? title ?? name : label;
        if (isNumber(labelled)) labelled['x-unit'] = 'u';
        if (String(labelled.description).startsWith('Unit: ')) delete labelled.description;
      }
    }
    for (const [key, value] of Object.entries(node)) if (!isExample(key)) visit(value);
  })(doc);
  return doc;
}

// Copies in what each `$ref` names. A schema that refers to itself keeps its `$ref`.
export function withoutReferences(doc, part) {
  let nodes = 0;
  function visit(node, inside) {
    if (++nodes > maxNodes) throw new RangeError('too large');
    if (!isObject(node)) return node;
    if (Array.isArray(node)) return node.map(item => visit(item, inside));
    if (typeof node.$ref === 'string') {
      if (inside.includes(node.$ref)) return { $ref: node.$ref };
      return visit(named(doc, node.$ref), [...inside, node.$ref]);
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
