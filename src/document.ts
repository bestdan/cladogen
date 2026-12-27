import type {
  Binding,
  Identity,
  Location,
  Numeric,
  OpenApiDocument,
  OperationNotice,
  OutputNotice,
} from './contract';
import { type FailureStage, type FailureTarget, ReadError } from './errors';

// A published document can hold far more than Cladogen reads, in any shape. This module turns the
// parts a read compares into elements with checked types, so nothing past it meets the document.
//
// It keeps an element that can never be selected, because leaving one out would hide that its label
// or ID also belongs to the element being read.
export type Element = {
  // Absent when the publisher gives no wording. Such an element matches none.
  label?: string;
  identity?: Identity;
  // Why this element cannot be selected. A reference is not followed, so its content is unknown.
  skipped?: 'reference' | 'unsupported';
};
type Json = Record<string, unknown>;

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
}
function text(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}
function isReference(value: unknown) {
  const node = record(value);
  return node !== undefined && Object.hasOwn(node, '$ref');
}
function identity(node: Json) {
  const published = record(node['x-identity']);
  // Without a usable ID of its own, it would share one with every other such element.
  return text(published?.id) ? published as Identity : undefined;
}

export function documentInfo(stage: FailureStage, doc: OpenApiDocument): OpenApiDocument['info'] {
  const info = record(record(doc)?.info);
  if (!text(info?.title) || !text(info?.version)) {
    throw new ReadError('invalid_publication', stage, 'invalid publication identity');
  }
  return info as OpenApiDocument['info'];
}

// A malformed notice matches nothing, so its shape can never block a read.
function notices(node: Json | undefined): Json[] {
  const listed = node?.['x-removed'];
  return Array.isArray(listed) ? listed.map(record).filter(node => node !== undefined) : [];
}
export function isTexts(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}
function removedOutputs(operation: Json) {
  return notices(operation).filter(({ labels, unit, type, scope, parent }) =>
    // With neither a unit nor `type`, it may be for a number whose unit was forgotten.
    isTexts(labels) && (text(unit) || unit === undefined && type === 'string')
    && [scope, parent].every(value => value === undefined || typeof value === 'string')
  ) as OutputNotice[];
}
// A read finds a notice by its labels, and a call that the host makes finds it by its IDs. So a fault
// in one list does not affect the other.
export function removedOperations(doc: OpenApiDocument): OperationNotice[] {
  return notices(record(doc)).map(({ labels, operationIds }) => ({
    labels: isTexts(labels) ? labels : [],
    operationIds: isTexts(operationIds) ? operationIds : [],
  }));
}

export type OperationElement = Element & {
  route: string;
  operationId?: string;
  body: Json;
};
const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];

export function operationElements(stage: FailureStage, doc: OpenApiDocument): OperationElement[] {
  const paths = record(doc.paths);
  if (!paths) {
    throw new ReadError('invalid_publication', stage, 'missing paths', {
      target: { kind: 'operation' },
    });
  }
  return Object.entries(paths).flatMap(([route, value]): OperationElement[] => {
    const item = record(value);
    if (!item) return [];
    // Parameters published for every method on the path. No role can select one.
    const { parameters } = item;
    const shared = parameters !== undefined && !(Array.isArray(parameters) && !parameters.length);
    const listed = methods.map(method => ({
      value: item[method],
      readable: method === 'get' && !shared,
    }));
    const additional = Object.values(record(item.additionalOperations) ?? {});
    const found = [
      ...listed,
      ...additional.map(value => ({ value, readable: false })),
    ].flatMap(({ value, readable }): OperationElement[] => {
      const body = record(value);
      if (!body) return [];
      return [{
        route,
        operationId: text(body.operationId),
        label: text(body.summary),
        identity: identity(body),
        skipped: isReference(item) || isReference(body)
          ? 'reference'
          : readable
          ? undefined
          : 'unsupported',
        body,
      }];
    });
    return isReference(item) ? [{ route, skipped: 'reference', body: {} }, ...found] : found;
  });
}

export type ParameterElement = Element & Location & {
  // Whether a request must carry it.
  required: boolean;
  type?: unknown;
  format?: unknown;
};
export type Operation = {
  route: string;
  operationId: string;
  parameters: ParameterElement[];
} & ReplySource;

// What an operation says about its reply, however its inputs are read.
type ReplySource = { description?: string; responses: unknown; removed: OutputNotice[] };
export function replySource(body: Json): ReplySource {
  return {
    description: text(body.description),
    responses: body.responses,
    removed: removedOutputs(body),
  };
}

// Where a parameter can be optional. One in the path cannot, because it is part of the route.
const optionalPlaces = ['query', 'header', 'cookie'];

// A fault in a parameter is a fault in the read, unless the parameter is plainly optional and its
// name, label and ID can still be compared.
export function openOperation(stage: FailureStage, element: OperationElement): Operation {
  const { route, operationId, body } = element;
  const fault = (reason: string) =>
    new ReadError('invalid_publication', stage, reason, { target: { kind: 'operation' } });
  if (operationId === undefined) throw fault('missing operation ID');
  const listed = body.parameters === undefined ? [] : body.parameters;
  if (!Array.isArray(listed)) throw fault('malformed parameters');
  const parameters = listed.map((value): ParameterElement => {
    const p = record(value);
    const schema = record(p?.schema);
    // Whatever is behind a reference may be required, or be what an input names.
    if (isReference(p)) throw fault('unresolved parameter reference');
    const name = text(p?.name);
    const place = text(p?.in);
    if (!p || name === undefined || place === undefined) throw fault('malformed parameter');
    const optional = optionalPlaces.includes(place)
      && (p.required === undefined || p.required === false);
    if (isReference(schema) && !optional) throw fault('unresolved parameter reference');
    return {
      name,
      in: place as Location['in'],
      label: text(p.description),
      identity: identity(p),
      skipped: isReference(schema)
        ? 'reference'
        : place === 'path' || place === 'query'
        ? undefined
        : 'unsupported',
      required: !optional,
      type: schema?.type,
      format: schema?.format,
    };
  });
  return { route, operationId, parameters, ...replySource(body) };
}

export type Field = Element & {
  // Empty only at the root of a reply, which is never selected.
  path: Binding['outputs'][0]['path'];
  // The name of whatever directly holds the field.
  holder?: string;
  scope?: unknown;
  // Every unit it states. One that is not text is kept, because it still contradicts another.
  units: Set<unknown>;
  // Set only for a number. A reply may hold null only if the publisher declared it.
  type?: Numeric;
  nullable?: boolean;
  // Whether it says that it can hold text, even if that text cannot be read.
  textual: boolean;
  // Every value it can hold. Set only for text that can be read.
  values?: string[];
  // How many lists it sits in. A list counts itself too, because its title names what it holds.
  lists: number;
  // The path of the outermost of those lists. `path` starts with it, and the rest is the way from the row.
  list?: string[];
  // Whether it refers to a schema that is not followed, which could hide another field.
  refers: boolean;
};
const numbers: unknown[] = ['number', 'integer'] satisfies Numeric[];
const scalars: unknown[] = [...numbers, 'string', 'boolean', 'null'];
// Where a schema can describe more of the reply. The first three describe what the value contains,
// and the last two describe the value itself.
const contentMaps = ['properties', 'patternProperties'];
const mapContents = ['additionalProperties', 'unevaluatedProperties'];
const listContents = ['items', 'prefixItems', 'unevaluatedItems', 'contains'];
const refinementMaps = ['dependentSchemas'];
const refinements = ['allOf', 'anyOf', 'oneOf', 'if', 'then', 'else'];
const references = ['$ref', '$dynamicRef', '$recursiveRef'];

// The number in an `anyOf` that offers only a number or null. A label, scope or ID of its own could
// contradict the ones beside the `anyOf`, so a schema that has any is not this form.
function numberOrNull(anyOf: unknown) {
  if (!Array.isArray(anyOf) || anyOf.length !== 2) return undefined;
  const schemas = anyOf.map(record);
  const number = schemas.find(schema => numbers.includes(schema?.type));
  const other = schemas.find(schema => schema !== number);
  if (!number || other?.type !== 'null' || Object.keys(other).length !== 1) return undefined;
  // Like one beside a `type`, it could contradict the type.
  if (number.anyOf !== undefined) return undefined;
  const named = text(number.title) !== undefined || number['x-scope'] !== undefined
    || identity(number) !== undefined;
  return named || isReference(number) ? undefined : number;
}

function declaredNumber(type: unknown): Pick<Field, 'type' | 'nullable'> | undefined {
  const nullable = Array.isArray(type) && type.length === 2 && type.includes('null');
  const found = nullable ? type.find(name => name !== 'null') : type;
  return numbers.includes(found) ? { type: found as Numeric, nullable } : undefined;
}

// A list of text says so too, if nothing gives a type.
function declaresText(schema: Json) {
  const alternatives = [schema.anyOf, schema.oneOf].flat().map(record);
  return [schema, ...alternatives].some(node =>
    node?.type === undefined
      ? [node?.const, node?.enum].flat().some(value => typeof value === 'string')
      : [node.type].flat().includes('string')
  );
}

// Text with a unit is an amount written as text, and returning it would drop the unit. A schema beside
// the list could contradict it.
function listedValues(schema: Json, units: Set<unknown>) {
  const { type, enum: listed, const: only } = schema;
  const refined = [...refinementMaps, ...refinements, 'not'].some(key => schema[key] !== undefined);
  if (type !== 'string' || units.size || refined) return undefined;
  if (listed === undefined) return typeof only === 'string' ? [only] : undefined;
  return only === undefined && isTexts(listed) ? listed : undefined;
}

type Kind = 'list' | 'null' | 'other';
function kindOf(value: unknown): Kind {
  return Array.isArray(value) ? 'list' : value === null ? 'null' : 'other';
}
// Whether a schema leaves room for a kind of value. It says yes if it cannot tell, such as for a
// reference, because calling a single value a list would hide a tie.
function allows(value: unknown, kind: Kind): boolean {
  const schema = record(value);
  if (!schema || isReference(schema)) return value !== false;
  const { type, enum: listed, const: only } = schema;
  const names = { list: 'array', null: 'null' };
  const typed = [type].flat().some(name =>
    kind === 'other' ? name !== names.list && name !== names.null : name === names[kind]
  );
  const some = (nodes: unknown) => !Array.isArray(nodes) || nodes.some(node => allows(node, kind));
  return (type === undefined || typed)
    && (!Array.isArray(listed) || listed.some(item => kindOf(item) === kind))
    && (only === undefined || kindOf(only) === kind)
    && some(schema.anyOf) && some(schema.oneOf)
    && [schema.allOf].flat().every(node => allows(node, kind))
    && (schema.if === undefined || allows(schema.else, kind)
      || (allows(schema.if, kind) && allows(schema.then, kind)));
}
// Whether the value is always a list, or null in its place.
function isList(schema: Json) {
  return allows(schema, 'list') && !allows(schema, 'other');
}

function hasFields(schema: Json) {
  return schema.type === 'object' && record(schema.properties) !== undefined;
}
// What the items of a list are, in whichever part of its schema says so.
function itemSchemas(schema: Json): Json[] {
  const parts = refinements.flatMap(key => [schema[key]].flat()).map(record);
  return [
    ...listContents.flatMap(key => [schema[key]].flat()).map(record),
    ...parts.flatMap(part => part ? itemSchemas(part) : []),
  ].filter(item => item !== undefined);
}
function holdsRows(schema: Json) {
  const items = itemSchemas(schema);
  return items.length > 0 && items.every(item => hasFields(item) && !isReference(item));
}

const unitPrefix = 'Unit: ';
function declaredUnits(schema: Json | undefined) {
  const unit = schema?.['x-unit'];
  const description = text(schema?.description);
  return [
    ...(unit === undefined ? [] : [unit]),
    ...(description?.startsWith(unitPrefix) ? [description.slice(unitPrefix.length)] : []),
  ];
}

// The lists around a schema, and whether a schema around it already says that its value is a list.
type Place = Pick<Field, 'lists' | 'list'> & { isList?: boolean };

// A field in the rows of a list can be read, but only as a column. `lists` tells the two apart.
function walk(
  value: unknown,
  path: string[],
  holder?: string,
  inherited?: Element['skipped'],
  place: Place = { lists: 0 },
): Field[] {
  const schema = record(value);
  if (!schema) return [];
  const { type } = schema;
  const listsFields = hasFields(schema);
  const optional = type === undefined ? numberOrNull(schema.anyOf) : undefined;
  const number = declaredNumber(optional ? [optional.type, 'null'] : type);
  const units = new Set([...declaredUnits(schema), ...declaredUnits(optional)]);
  // A number whose units disagree, or whose `type` an `anyOf` could contradict, is not read. It may
  // be the one the caller wants, so it still counts as a tie.
  const plain = number
    ? units.size < 2 && (optional !== undefined || schema.anyOf === undefined)
    : scalars.includes(type);
  const context = isReference(schema) ? 'reference' : inherited;
  const skipped = context ?? (listsFields || (plain && path.length) ? undefined : 'unsupported');
  // An object that lists its fields is only their container, so its own title labels no value.
  // It can still publish an ID, which must not also belong to a field. So can a list of such objects.
  const container = listsFields && !isReference(schema);
  const listed = isList(schema);
  const group = container || (listed && holdsRows(schema));
  const beyond = skipped ?? 'unsupported';
  // The same value, what an object in it holds, and what a list in it holds.
  const same = { ...place, isList: place.isList || listed };
  const inRow = { lists: place.lists + 1, list: place.list ?? path };
  const inside = same.isList ? inRow : { lists: place.lists, list: place.list };
  // The first rows can have another shape. A list that may be null is not read either.
  const item = record(schema.items);
  const readsRows = type === 'array' && item !== undefined && hasFields(item)
    && schema.prefixItems === undefined;
  const own: Field = {
    path: path as Field['path'],
    holder,
    label: group ? undefined : text(schema.title),
    identity: identity(schema),
    skipped: container ? beyond : skipped,
    scope: schema['x-scope'],
    units,
    ...number,
    textual: declaresText(schema),
    values: listedValues(schema, units),
    ...inside,
    refers: references.some(key => Object.hasOwn(schema, key)),
  };
  const name = path.at(-1);
  const map = (key: string) => Object.entries(record(schema[key]) ?? {});
  const each = (key: string) => [schema[key]].flat();
  return [
    own,
    ...contentMaps.flatMap(key => {
      const state = listsFields && key === 'properties' ? skipped : beyond;
      return map(key).flatMap(([field, node]) => walk(node, [...path, field], name, state, inside));
    }),
    ...mapContents.flatMap(each).flatMap(node => walk(node, path, name, beyond, inside)),
    ...listContents.flatMap(key => {
      const state = readsRows && key === 'items' ? context : beyond;
      return each(key).flatMap(node => walk(node, path, name, state, inRow));
    }),
    ...refinementMaps.flatMap(map).flatMap(([, node]) => walk(node, path, holder, beyond, same)),
    ...refinements.flatMap(each).flatMap(node => walk(node, path, holder, beyond, same)),
  ];
}

export function replyFields(
  stage: FailureStage,
  target: FailureTarget,
  { responses }: Operation,
): Field[] {
  let node = record(responses);
  for (const key of ['200', 'content', 'application/json', 'schema']) {
    if (isReference(node)) {
      throw new ReadError('invalid_publication', stage, 'unresolved response reference', {
        target,
      });
    }
    node = record(node?.[key]);
  }
  if (!node) {
    throw new ReadError('incompatible_definition', stage, 'unsupported representation', {
      target,
    });
  }
  return walk(node, []);
}
