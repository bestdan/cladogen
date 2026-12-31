import type { OpenApiDocument } from './contract';
import {
  declaredUnits,
  documentInfo,
  forOneRead,
  isSamePath,
  refinements,
  schemaOfReply,
  wording,
  writtenScopes,
} from './document';
import { ReadError } from './errors';
import { type Prior, statedScope, type Wanted } from './evidence';
import { type Chain, type Follow, type Json, record, text } from './references';
import { calledOperation, selectCalledOutputs } from './reply';

type EntryType =
  | 'number'
  | 'integer'
  | 'string'
  | 'boolean'
  | 'null'
  | 'list'
  | 'object'
  | 'unknown';
export type ReplyEntry = {
  lists: string[][];
  path: string[];
  type: EntryType;
  nullable?: true;
  label?: string;
  description?: string;
  scope?: string | null;
  unit?: string;
  format?: string;
  values?: string[];
  canRead?: boolean;
  extra: Record<string, unknown>;
};

export type ReplyDescription = { entries: ReplyEntry[]; complete: boolean };

type Ancestor = { parts: Json[]; parent?: Ancestor };
type Place = Pick<ReplyEntry, 'lists' | 'path'> & {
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
  const nulls = chains.filter(isNull);
  if (nulls.some(chain => chain?.limited || chain?.broken)) return undefined;
  return value;
}

const unlisted = [...refinements, 'dependentSchemas', 'not', 'contains', 'unevaluatedItems'];
const maps = ['patternProperties', 'additionalProperties', 'unevaluatedProperties'];
// Whether a schema says something about the value that gets no entry.
function leavesOut(schema: Json) {
  return unlisted.some(key => schema[key] !== undefined)
    || maps.some(key => record(schema[key]) !== undefined);
}
// Around a nullable alternative, only the wording and the `x-` keys are used.
const unused = ['items', 'prefixItems', 'enum', 'const'];

// The values that text can hold, whether or not a read accepts the way they are declared. It is an empty
// list if what is declared leaves no text. Many places can share a definition, so they share one copy
// of its list. It is a copy because an app could otherwise change the contract through an entry.
function valuesReader() {
  const copies = new Map<Json, string[]>();
  return (schema: Json) => {
    const { enum: listed, const: only } = schema;
    if (listed === undefined && only === undefined) return undefined;
    const declared = listed === undefined ? [only] : Array.isArray(listed) ? listed : [];
    const copy = copies.get(schema)
      ?? declared.filter(value =>
        typeof value === 'string' && (only === undefined || value === only)
      );
    copies.set(schema, copy);
    return copy;
  };
}

// Copies the objects and lists in an `x-` key's value, for the same reason. Cladogen reads such keys too.
function valueCopier() {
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

function describePlace(
  place: Place,
  follow: Follow,
  valuesOf: ReturnType<typeof valuesReader>,
  copy: ReturnType<typeof valueCopier>,
) {
  const { lists, path } = place;
  const written = record(place.written);
  const parts: Json[] = [];
  const extra: Record<string, unknown> = {};
  const entry: ReplyEntry = { lists, path, type: 'unknown', extra };
  let schema = written;
  let rebased = place.rebased;
  let partial = false;
  let nullable = false;
  while (schema) {
    const chain = follow(schema, rebased);
    rebased = chain.rebased;
    const cycle = chain.parts.some(part => parts.includes(part));
    parts.push(...chain.parts);
    partial ||= chain.limited;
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
    const { anyOf: _handled, ...outer } = schema;
    partial ||= leavesOut(outer) || unused.some(key => outer[key] !== undefined);
    nullable = true;
    // The nullable alternative describes the same place, after the outer wording.
    schema = alternative.parts[0];
  }
  if (schema) {
    entry.type = entryType(schema);
    const properties = record(schema.properties);
    if (
      entry.type === 'object' && !Object.keys(properties ?? {}).length
      && schema.additionalProperties !== false
    ) entry.type = 'unknown';
    // As for a read, the type decides, and `nullable` from OpenAPI 3.0 declares nothing.
    nullable ||= [schema.type].flat().includes('null')
      || (schema.type === undefined && properties !== undefined);
    const values = entry.type === 'string' ? valuesOf(schema) : undefined;
    if (values?.length) entry.values = values;
    // With no type, a schema that has fields can also be a list.
    const canBeList = entry.type === 'object' && schema.type === undefined
      && (schema.items !== undefined || schema.prefixItems !== undefined);
    partial ||= leavesOut(schema) || canBeList || values?.length === 0;
  }
  const { label } = wording(parts, 'title');
  const { label: description } = wording(parts, 'description');
  const format = parts.map(part => text(part.format)).find(value => value !== undefined);
  const [unit, ...otherUnits] = new Set(parts.flatMap(declaredUnits));
  const scope = statedScope(new Set(writtenScopes(parts)));
  const asksForScope = entry.type === 'number' || entry.type === 'integer' || entry.values;
  if (nullable || place.nullableObject) entry.nullable = true;
  if (label !== undefined) entry.label = label;
  if (description !== undefined) entry.description = description;
  if (format !== undefined) entry.format = format;
  if (typeof unit === 'string' && !otherUnits.length) entry.unit = unit;
  if (scope !== undefined && (scope !== null || asksForScope)) entry.scope = scope;
  for (const part of parts) {
    for (const key of Object.keys(part)) {
      if (key.startsWith('x-') && !Object.hasOwn(extra, key)) extra[key] = copy(part[key]);
    }
  }
  const parent = { parts, parent: place.parent };
  function* children(): Generator<Place> {
    if (entry.type === 'list') {
      yield {
        written: schema?.prefixItems === undefined ? schema?.items : undefined,
        lists: [...lists, path],
        path: [],
        parent,
        rebased,
      };
    }
    if (entry.type === 'object') {
      // A row says on its own entry that it can be null.
      const isRow = lists.length > 0 && !path.length;
      for (const [key, written] of Object.entries(record(schema?.properties) ?? {})) {
        yield {
          written,
          lists,
          path: [...path, key],
          parent,
          rebased,
          nullableObject: isRow ? undefined : entry.nullable,
        };
      }
    }
  }
  return { entry, children, partial };
}

function requestFor(
  { lists, path, label, scope, type, unit, values }: ReplyEntry,
): Wanted | undefined {
  if (!path.length || lists.length > 1 || label === undefined || scope === undefined) {
    return undefined;
  }
  const name = 'value';
  if ((type === 'number' || type === 'integer') && unit !== undefined) {
    return { name, label, scope, unit, type: 'number' };
  }
  if (type === 'string' && values?.length && unit === undefined) {
    return { name, label, scope, values, type: 'string' };
  }
}

// Numbers each different list of values. A list can be long, and many requests can ask for the same one.
function valuesNumberer() {
  const lists = new Map<string[], number>();
  const contents = new Map<string, number>();
  return (values: string[]) => {
    const known = lists.get(values);
    if (known !== undefined) return known;
    const content = JSON.stringify(values);
    const number = contents.get(content) ?? contents.size;
    contents.set(content, number);
    lists.set(values, number);
    return number;
  };
}

function readablePlaces(called: ReturnType<typeof calledOperation>) {
  const operationId = called.operation.operationId;
  const prior: Prior = new Map();
  const numberOf = valuesNumberer();
  const answers = new Map<string, { list?: string[]; path: string[] } | undefined>();
  return (entry: ReplyEntry) => {
    const wanted = requestFor(entry);
    if (!wanted) return false;
    const [list] = entry.lists;
    const values = entry.values && numberOf(entry.values);
    const key = JSON.stringify([list !== undefined, { ...wanted, values }]);
    if (!answers.has(key)) {
      try {
        const outputs = list ? [{ name: 'series', key: null, columns: [wanted] }] : [wanted];
        const { selections: [selected] } = selectCalledOutputs(
          { operationId, outputs },
          called,
          prior,
        );
        const path = selected.series
          ? selected.series.columns[0].selection.path
          : selected.selection.path;
        answers.set(key, { list: selected.series?.list, path });
      } catch (error) {
        if (!(error instanceof ReadError)) throw error;
        answers.set(key, undefined);
      }
    }
    const found = answers.get(key);
    return found !== undefined && isSamePath(entry.path, found.path)
      && (list === undefined
        ? found.list === undefined
        : !!found.list && isSamePath(list, found.list));
  };
}

// The reply inventory visits places, including every use of a shared definition. The read selector
// compares the entire reply independently, so a cutoff here cannot hide a rival there.
export function describeReply(contract: OpenApiDocument, operationId: string): ReplyDescription {
  documentInfo('validate', contract);
  const called = calledOperation(operationId, forOneRead(contract));
  const { root, follow } = schemaOfReply(called.operation);
  const canRead = readablePlaces(called);
  const valuesOf = valuesReader();
  const copy = valueCopier();
  const entries: ReplyEntry[] = [];
  let complete = true;
  let level: Iterable<Place>[] = [[{ written: root, lists: [], path: [] }]];
  while (level.length) {
    const next: Iterable<Place>[] = [];
    for (const places of level) {
      for (const place of places) {
        if (entries.length === maxPlaces) return { entries, complete: false };
        const { entry, partial, children } = describePlace(place, follow, valuesOf, copy);
        complete &&= !partial && entry.type !== 'unknown';
        if (entry.type === 'object' || entry.type === 'list') next.push(children());
        else entry.canRead = canRead(entry);
        entries.push(entry);
      }
    }
    level = next;
  }
  return { entries, complete };
}
