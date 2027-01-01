import type { OpenApiDocument } from './contract';
import {
  childrenOf,
  describeWords,
  type EntryType,
  fieldReader,
  type Place,
  placeSchema,
  valueCopier,
  walkPlaces,
} from './describe-schema';
import {
  declaredUnits,
  documentInfo,
  forOneRead,
  isSamePath,
  schemaOfReply,
  writtenScopes,
} from './document';
import { ReadError } from './errors';
import { type Prior, statedScope, type Wanted } from './evidence';
import { type Follow, type Json, record } from './references';
import { calledOperation, selectCalledOutputs } from './reply';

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

function describePlace(
  place: Place,
  follow: Follow,
  valuesOf: ReturnType<typeof valuesReader>,
  copy: ReturnType<typeof valueCopier>,
  fieldsOf: ReturnType<typeof fieldReader>,
) {
  const { lists, path } = place;
  const opened = placeSchema(place, follow);
  const { schema, parts, outer, nullable } = opened;
  const { extra, label, description, format } = describeWords(parts, copy);
  const entry: ReplyEntry = { lists, path, type: opened.type, extra };
  if (
    entry.type === 'object' && !fieldsOf(schema, opened.rebased).length
    && schema?.additionalProperties !== false
  ) entry.type = 'unknown';
  const values = schema && entry.type === 'string' ? valuesOf(schema) : undefined;
  if (values?.length) entry.values = values;
  const partial = opened.limited || opened.partial || values?.length === 0
    || outer.some(part => unused.some(key => part[key] !== undefined));
  const [unit, ...otherUnits] = new Set(parts.flatMap(declaredUnits));
  const scope = statedScope(new Set(writtenScopes(parts)));
  const asksForScope = entry.type === 'number' || entry.type === 'integer' || entry.values;
  if (nullable || place.nullableObject) entry.nullable = true;
  if (label !== undefined) entry.label = label;
  if (description !== undefined) entry.description = description;
  if (format !== undefined) entry.format = format;
  if (typeof unit === 'string' && !otherUnits.length) entry.unit = unit;
  if (scope !== undefined && (scope !== null || asksForScope)) entry.scope = scope;
  const children = childrenOf(place, opened, entry.type, fieldsOf, entry.nullable);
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
  const fieldsOf = fieldReader();
  const entries: ReplyEntry[] = [];
  let complete = true;
  walkPlaces([{ written: root, lists: [], path: [], context: undefined }], place => {
    const { entry, partial, children } = describePlace(place, follow, valuesOf, copy, fieldsOf);
    complete &&= !partial && entry.type !== 'unknown';
    if (entry.type !== 'object' && entry.type !== 'list') entry.canRead = canRead(entry);
    entries.push(entry);
    return {
      children,
      cutOff: () => {
        complete = false;
      },
    };
  });
  return { entries, complete };
}
