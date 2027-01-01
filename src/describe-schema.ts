import { refinements, wording } from './document';
import { type Chain, type Follow, type Json, record, text } from './references';

export type EntryType =
  | 'number'
  | 'integer'
  | 'string'
  | 'boolean'
  | 'null'
  | 'list'
  | 'object'
  | 'unknown';
type Ancestor = { parts: Json[]; parent?: Ancestor };
export type Place<Context = undefined> = {
  lists: string[][];
  path: string[];
  context: Context;
  required?: boolean;
  written: unknown;
  rebased?: boolean;
  parent?: Ancestor;
  nullableObject?: true;
};

const maxPlaces = 10_000;
const types: unknown[] = ['number', 'integer', 'string', 'boolean', 'null', 'object'];

function entryType(schema: Json): EntryType {
  const names = [...new Set([schema.type].flat())];
  const named = names.filter(name => name !== 'null');
  if (!named.length) return names.includes('null') ? 'null' : 'unknown';
  if (named.length !== 1) return 'unknown';
  const [type] = named;
  if (type === undefined && record(schema.properties)) return 'object';
  if (type === 'array') return 'list';
  return types.includes(type) ? type as EntryType : 'unknown';
}

function hasAncestor(parent: Ancestor | undefined, parts: Json[]) {
  for (let ancestor = parent; ancestor; ancestor = ancestor.parent) {
    if (parts.some(part => ancestor.parts.includes(part))) return true;
  }
  return false;
}

// The inventory can show the non-null branch even when Cladogen's read rules refuse the combination.
function nullableAlternative(anyOf: unknown, follow: Follow, rebased: boolean) {
  if (!Array.isArray(anyOf) || anyOf.length < 2) return undefined;
  const chains = anyOf.map(record).map(schema => schema && follow(schema, rebased));
  const isNull = (chain?: Chain) => chain !== undefined && entryType(chain.last) === 'null';
  const [value, ...others] = chains.filter(chain => !isNull(chain));
  if (!value || others.length) return undefined;
  const nulls = chains.filter((chain): chain is Chain => isNull(chain));
  if (nulls.some(chain => chain.limited || chain.broken)) return undefined;
  return { value, nulls };
}

const unlisted = [...refinements, 'dependentSchemas', 'not', 'contains', 'unevaluatedItems'];
const maps = ['patternProperties', 'additionalProperties', 'unevaluatedProperties'];
// Whether a schema says something about the value that gets no entry.
export function leavesOut(schema: Json) {
  return unlisted.some(key => schema[key] !== undefined)
    || maps.some(key => record(schema[key]) !== undefined);
}
// Copies the objects and lists in an `x-` key's value, for the same reason. Cladogen reads such keys too.
export function valueCopier() {
  const copies = new Map<object, unknown>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value;
    const made = copies.get(value) ?? (Array.isArray(value)
      ? value.map(copy)
      : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])));
    copies.set(value, made);
    return made;
  };
  return copy;
}

export function placeSchema<Context>(place: Place<Context>, follow: Follow) {
  const written = record(place.written);
  const parts: Json[] = [];
  const outer: Json[] = [];
  const alternatives: { through: number; nulls: Chain[] }[] = [];
  let schema = written;
  let rebased = place.rebased;
  let limited = false;
  let nullable = false;
  while (schema) {
    const chain = follow(schema, rebased);
    rebased = chain.rebased;
    const cycle = chain.parts.some(part => parts.includes(part));
    parts.push(...chain.parts);
    limited ||= chain.limited;
    const repeats = hasAncestor(place.parent, chain.parts);
    if (chain.broken || cycle || repeats) {
      schema = undefined;
      break;
    }
    schema = chain.last;
    const alternative = schema.type === undefined && !record(schema.properties)
      ? nullableAlternative(schema.anyOf, follow, rebased ?? false)
      : undefined;
    if (!alternative) break;
    outer.push(schema);
    alternatives.push({ through: parts.length, nulls: alternative.nulls });
    nullable = true;
    // The nullable alternative describes the same place, after the outer wording.
    schema = alternative.value.parts[0];
  }
  const type = schema ? entryType(schema) : 'unknown';
  const properties = record(schema?.properties);
  nullable ||= [schema?.type].flat().includes('null')
    || (schema?.type === undefined && properties !== undefined);
  const canBeList = type === 'object' && schema?.type === undefined
    && (schema?.items !== undefined || schema?.prefixItems !== undefined);
  const partial = (schema !== undefined && leavesOut(schema)) || canBeList
    || outer.some(({ anyOf: _handled, ...rest }) => leavesOut(rest));
  return { schema, parts, outer, alternatives, rebased, type, nullable, partial, limited };
}

export function describeWords(parts: Json[], copy: ReturnType<typeof valueCopier>) {
  const extra: Record<string, unknown> = {};
  const { label } = wording(parts, 'title');
  const { label: description } = wording(parts, 'description');
  const format = parts.map(part => text(part.format)).find(value => value !== undefined);
  for (const part of parts) {
    for (const key of Object.keys(part)) {
      if (key.startsWith('x-') && !Object.hasOwn(extra, key)) extra[key] = copy(part[key]);
    }
  }
  return {
    extra,
    ...(label !== undefined && { label }),
    ...(description !== undefined && { description }),
    ...(format !== undefined && { format }),
  };
}

type Field = { key: string; written: unknown; required: boolean };
// Many places can share a definition, so its fields are worked out once. Otherwise a wide definition
// used in thousands of places is read thousands of times.
export function fieldReader(omits?: (written: unknown, rebased?: boolean) => boolean) {
  const [plain, below] = [new Map<Json, Field[]>(), new Map<Json, Field[]>()];
  return (schema: Json | undefined, rebased?: boolean): Field[] => {
    if (!schema) return [];
    const known = rebased ? below : plain;
    const cached = known.get(schema);
    if (cached) return cached;
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    const fields = Object.entries(record(schema.properties) ?? {})
      .filter(([, written]) => !omits?.(written, rebased))
      .map(([key, written]) => ({ key, written, required: required.has(key) }));
    known.set(schema, fields);
    return fields;
  };
}

export function* childrenOf<Context>(
  place: Place<Context>,
  { parts, schema, rebased }: ReturnType<typeof placeSchema>,
  type: EntryType,
  fieldsOf: ReturnType<typeof fieldReader>,
  nullableObject?: true,
): Generator<Place<Context>> {
  const { lists, path, context } = place;
  const parent = { parts, parent: place.parent };
  if (type === 'list') {
    yield {
      written: schema?.prefixItems === undefined ? schema?.items : undefined,
      lists: [...lists, path],
      path: [],
      parent,
      rebased,
      context,
    };
  }
  if (type === 'object') {
    const isRow = lists.length > 0 && !path.length;
    for (const { key, written, required } of fieldsOf(schema, rebased)) {
      yield {
        written,
        lists,
        path: [...path, key],
        parent,
        rebased,
        context,
        required,
        nullableObject: isRow ? undefined : nullableObject,
      };
    }
  }
}

// Open each root before descending. At the limit, every batch that still has children
// signals its containing entry, including batches queued before the limit was reached.
export function walkPlaces<Context>(
  roots: Place<Context>[],
  visit: (place: Place<Context>) => {
    children: Iterable<Place<Context>>;
    cutOff: () => void;
  },
) {
  let visited = roots.length;
  let level = roots.map(visit);
  while (level.length) {
    const next: typeof level = [];
    for (const { children, cutOff } of level) {
      for (const child of children) {
        if (visited >= maxPlaces) {
          cutOff();
          break;
        }
        visited++;
        next.push(visit(child));
      }
    }
    level = next;
  }
}
