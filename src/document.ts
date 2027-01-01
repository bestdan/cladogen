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
import {
  type Chain,
  type Follow,
  follower,
  isReference,
  type Json,
  record,
  text,
} from './references';

// A published document can hold far more than Cladogen reads, in any shape. This module turns the
// parts a read compares into elements with checked types, so nothing past it meets the document.
//
// It keeps an element that can never be selected, because leaving one out would hide that its label
// or ID also belongs to the element being read.
export type Element = {
  // Absent when the publisher gives no wording. Such an element matches none.
  label?: string;
  // Labels that a nearer one replaces. The caller may mean this element by one, but cannot read it so.
  replaced?: string[];
  // Only the history beside the nearest label can select this element.
  earlier?: string[];
  otherEarlier?: string[];
  identity?: Identity;
  // Why this element cannot be selected. If a reference cannot be followed, its content is unknown.
  skipped?: 'reference' | 'unsupported';
};

function identity(node: Json) {
  const published = record(node['x-identity']);
  // Without a usable ID of its own, it would share one with every other such element.
  return text(published?.id) ? published as Identity : undefined;
}
// The nearest ID that describes one place, and any other that differs from it.
function identities(parts: Json[]) {
  const [nearest, ...others] = parts.map(identity).filter(found => found !== undefined);
  const conflicting = others.filter(({ id, version }) =>
    id !== nearest.id || version !== nearest.version
  );
  return { nearest, conflicting };
}
// The nearest wording for one place, and any that it replaces.
export function wording(parts: Json[], key: 'title' | 'description') {
  const [label, ...replaced] = new Set(
    parts.map(part => text(part[key])).filter(words => words !== undefined),
  );
  return { label, replaced };
}

type LabelKey = 'title' | 'description' | 'summary';

function earlierLabels(part: Json) {
  const list = part['x-earlier-labels'];
  return isTexts(list) && list.length ? list : undefined;
}

function labelHistory(parts: Json[], counted: Json[], key: LabelKey) {
  if (!counted.some(part => part['x-earlier-labels'] !== undefined)) return undefined;
  const nearest = parts.find(part => text(part[key]) !== undefined);
  // Words beside a 3.0 reference can still prevent a read. Its earlier labels are ignored.
  const earlier = nearest && counted.includes(nearest) ? earlierLabels(nearest) : undefined;
  const otherEarlier = counted.flatMap(part => part === nearest ? [] : earlierLabels(part) ?? []);
  return { earlier, otherEarlier: otherEarlier.length ? otherEarlier : undefined };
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
  pathParameters?: unknown;
};
const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];

export function operationElements(stage: FailureStage, doc: OpenApiDocument): OperationElement[] {
  const paths = record(doc.paths);
  if (!paths) {
    throw new ReadError('invalid_publication', stage, 'missing paths', {
      target: { kind: 'operation' },
    });
  }
  const follow = follower(doc);
  // Whatever is behind it can have any label or ID.
  const unknown = (route: string): OperationElement => ({ route, skipped: 'reference', body: {} });
  return Object.entries(paths).flatMap(([route, value]): OperationElement[] => {
    const written = record(value);
    // OpenAPI allows other keys here, such as `x-notes`. They are not paths.
    if (!written || !route.startsWith('/')) return [];
    const { last: item, broken, limited } = follow(written);
    if (broken || limited) return [unknown(route)];
    // Parameters published for every method on the path. No role can select one.
    const { parameters } = item;
    const shared = parameters !== undefined && !(Array.isArray(parameters) && !parameters.length);
    const listed = methods.map(method => ({
      value: item[method],
      readable: method === 'get' && !shared,
    }));
    const additional = Object.values(record(item.additionalOperations) ?? {});
    return [
      ...listed,
      ...additional.map(value => ({ value, readable: false })),
    ].flatMap(({ value, readable }): OperationElement[] => {
      const body = record(value);
      if (!body) return [];
      // OpenAPI has no reference in place of an operation, so it is not followed.
      if (isReference(body)) return [unknown(route)];
      return [{
        route,
        operationId: text(body.operationId),
        label: text(body.summary),
        ...labelHistory([body], [body], 'summary'),
        identity: identity(body),
        skipped: readable ? undefined : 'unsupported',
        body,
        pathParameters: parameters,
      }];
    });
  });
}

export type ParameterElement = Element & Location & {
  // Whether a request must carry it.
  required: boolean;
  type?: unknown;
  format?: unknown;
};
export type Operation = {
  doc: OpenApiDocument;
  route: string;
  operationId: string;
  parameters: ParameterElement[];
  requiresBody?: boolean;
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
export function openOperation(
  stage: FailureStage,
  element: OperationElement,
  doc: OpenApiDocument,
): Operation {
  const { route, operationId, body } = element;
  const fault = (reason: string) =>
    new ReadError('invalid_publication', stage, reason, { target: { kind: 'operation' } });
  if (operationId === undefined) throw fault('missing operation ID');
  const follow = follower(doc);
  // Validation refuses a required body, once it has found that only one operation is meant.
  let requiresBody = false;
  if (body.requestBody !== undefined) {
    const written = record(body.requestBody);
    if (!written) throw fault('malformed request body');
    const { last, broken, limited } = follow(written);
    if (broken || limited) throw fault('unresolved request body reference');
    const { required } = last;
    if (required !== undefined && typeof required !== 'boolean') {
      throw fault('malformed request body');
    }
    requiresBody = required === true;
  }
  const listed = body.parameters === undefined ? [] : body.parameters;
  if (!Array.isArray(listed)) throw fault('malformed parameters');
  const parameters = listed.flatMap((value): ParameterElement[] => {
    const written = record(value);
    if (!written) throw fault('malformed parameter');
    const { parts, counted, last: p, broken, limited } = follow(written);
    // Whatever is behind it may be required, or be what an input names.
    if (broken || limited) throw fault('unresolved parameter reference');
    const name = text(p.name);
    const place = text(p.in);
    if (name === undefined || place === undefined) throw fault('malformed parameter');
    const optional = optionalPlaces.includes(place)
      && (p.required === undefined || p.required === false);
    const described = record(p.schema);
    const schema = described && follow(described);
    if (schema?.broken && !optional) throw fault('unresolved parameter reference');
    // No version of OpenAPI lets an ID be beside a reference to a parameter. A label can be, from 3.1 on.
    const overlooked = parts.some(part =>
      part !== p && part['x-identity'] !== undefined
      || !counted.includes(part) && part.description !== undefined
    );
    const readable = !overlooked && !schema?.limited && (place === 'path' || place === 'query');
    const { nearest, conflicting } = identities(parts);
    const own: ParameterElement = {
      name,
      in: place as Location['in'],
      ...wording(parts, 'description'),
      ...labelHistory(parts, counted, 'description'),
      identity: nearest,
      skipped: schema?.broken ? 'reference' : readable ? undefined : 'unsupported',
      required: !optional,
      type: schema?.last.type,
      format: schema?.last.format,
    };
    // Another ID can only be compared.
    const others = conflicting.map((identity): ParameterElement => (
      {
        ...own,
        label: undefined,
        replaced: [],
        earlier: undefined,
        otherEarlier: undefined,
        identity,
        skipped: 'unsupported',
        required: false,
      }
    ));
    return [own, ...others];
  });
  return { doc, route, operationId, parameters, requiresBody, ...replySource(body) };
}

export type Field = Element & {
  // Visits to schemas that describe the same value share this object.
  value: object;
  branchEarlier?: string[];
  // Empty only at the root of a reply, which is never selected.
  path: Binding['outputs'][0]['path'];
  // The name of whatever directly holds the field.
  holder?: string;
  // Every scope it states.
  scopes: unknown[];
  // Every unit it states. One that is not text is kept, because it still contradicts another.
  units: Set<unknown>;
  // Whether its split description, taken whole, could not be read even if it were written in full.
  unfit?: boolean;
  // Facts stated across a combination can only be used to refuse a read.
  combined?: {
    labels: Set<string>;
    earlier?: Set<string>;
    // Titles of a value that can also be an object. They only compete with an earlier label.
    mixed?: Set<string>;
    // Whether it can be a value of any type, so it cannot be read. It competes with an earlier label.
    anyType: boolean;
    scopes: unknown[];
    units: Set<unknown>;
    ids: Set<string>;
    numeric: boolean;
    textual: boolean;
    // Whether, as one description, it is no plain value of one type and unit.
    open: boolean;
  };
  // Set only for a number. A reply may hold null only if the publisher declared it.
  type?: Numeric;
  nullable?: boolean;
  // Depths of objects that may be null, counting from the reply or, for a column, the row.
  nullableParents?: number[];
  // Whether it says that it can hold text, even if that text cannot be read.
  textual: boolean;
  // Every value it can hold. Set only for text that can be read.
  values?: string[];
  // How many lists it sits in, up to two. A list counts itself too, because its title names what it holds.
  lists: number;
  // The path of the outermost of those lists. `path` starts with it, and the rest is the way from the row.
  list?: string[];
};
const numbers: unknown[] = ['number', 'integer'] satisfies Numeric[];
const scalars: unknown[] = [...numbers, 'string', 'boolean', 'null'];
// Where a schema can describe more of the reply. The first three describe what the value contains,
// and the last two describe the value itself.
const contentMaps = ['properties', 'patternProperties'];
const mapContents = ['additionalProperties', 'unevaluatedProperties'];
const listContents = ['items', 'prefixItems', 'unevaluatedItems', 'contains'];
const refinementMaps = ['dependentSchemas'];
const combinations = ['allOf', 'anyOf', 'oneOf'];
export const refinements = [...combinations, 'if', 'then', 'else'];

// The one alternative to a pure null, in either order. Follow both as the reply walk does.
function alternativeToNull(anyOf: unknown, follow: (node: Json) => Chain) {
  if (!Array.isArray(anyOf) || anyOf.length !== 2) return undefined;
  const chains = anyOf.map(record).map(schema => schema && follow(schema));
  const value = chains.find(chain => chain?.last.type !== 'null');
  const other = chains.find(chain => chain !== value);
  if (!value || other?.last.type !== 'null') return undefined;
  const nullKeys = ['type', '$ref', 'x-earlier-labels'];
  if (other.parts.flatMap(Object.keys).some(key => !nullKeys.includes(key))) {
    return undefined;
  }
  return other.limited || other.broken ? undefined : value;
}

function labelled(part: Json) {
  return text(part.title) !== undefined || part['x-scope'] !== undefined
    || identity(part) !== undefined;
}

function numberOrNull(number: Chain | undefined) {
  if (!number || !numbers.includes(number.last.type)) return undefined;
  return number.limited || overlooks(number) ? undefined : number;
}

function declaredNumber(type: unknown): { type: Numeric; nullable: boolean } | undefined {
  const nullable = Array.isArray(type) && type.length === 2 && type.includes('null');
  const found = nullable ? type.find(name => name !== 'null') : type;
  return numbers.includes(found) ? { type: found as Numeric, nullable } : undefined;
}

// A list of text says so too, if nothing gives a type.
function declaresText(parts: Json[], follow: (node: Json) => Chain) {
  const alternatives = parts.flatMap(({ anyOf, oneOf }) => [anyOf, oneOf].flat()).map(record)
    .flatMap(node => node ? follow(node).parts : []);
  return [...parts, ...alternatives].some(saysText);
}

function saysText(node: Json) {
  return node.type === undefined
    ? [node.const, node.enum].flat().some(value => typeof value === 'string')
    : [node.type].flat().includes('string');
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

export function writtenScopes(parts: Json[]) {
  return parts.map(part => part['x-scope']).filter(scope => scope !== undefined);
}

type Kind = 'list' | 'null' | 'other';
function kindOf(value: unknown): Kind {
  return Array.isArray(value) ? 'list' : value === null ? 'null' : 'other';
}
// Whether a schema leaves room for a kind of value. It says yes if it cannot tell, such as for a
// schema that leads back to itself, because calling a single value a list would hide a tie.
type Allows = (value: unknown, kind: Kind, rebased: boolean) => boolean;
function kindReader(follow: Follow): Allows {
  const answers = new Map<Json, Record<string, boolean>>();
  const allowsPart = (schema: Json, kind: Kind, rebased: boolean) => {
    const { type, enum: listed, const: only } = schema;
    const names = { list: 'array', null: 'null' };
    const typed = [type].flat().some(name =>
      kind === 'other' ? name !== names.list && name !== names.null : name === names[kind]
    );
    const one = (node: unknown) => allows(node, kind, rebased);
    const some = (nodes: unknown) => !Array.isArray(nodes) || nodes.some(one);
    return (type === undefined || typed)
      && (!Array.isArray(listed) || listed.some(item => kindOf(item) === kind))
      && (only === undefined || kindOf(only) === kind)
      && some(schema.anyOf) && some(schema.oneOf)
      && [schema.allOf].flat().every(one)
      && (schema.if === undefined || one(schema.else) || (one(schema.if) && one(schema.then)));
  };
  const allows: Allows = (value, kind, rebased) => {
    const schema = record(value);
    if (!schema) return value !== false;
    const known = answers.get(schema) ?? {};
    answers.set(schema, known);
    const question = `${kind} ${rebased}`;
    if (known[question] === undefined) {
      known[question] = true;
      const chain = follow(schema, rebased);
      known[question] = chain.counted.every(part => allowsPart(part, kind, chain.rebased));
    }
    return known[question];
  };
  return allows;
}

function hasFields(schema: Json) {
  return schema.type === 'object' && record(schema.properties) !== undefined;
}
// Only one shape of object can supply the fields. Another constraint could rule out null or
// give the object a different shape.
const constraints = [...refinements, ...refinementMaps, 'not', 'enum', 'const'];
function objectOrNull(schema: Json, alternative: Chain | undefined) {
  const { type } = schema;
  if (alternative) {
    return hasFields(alternative.last) && schema.properties === undefined
      && !constraints.some(key =>
        alternative.last[key] !== undefined || (key !== 'anyOf' && schema[key] !== undefined)
      );
  }
  return Array.isArray(type) && type.length === 2 && type.includes('object')
    && type.includes('null') && record(schema.properties) !== undefined
    && !constraints.some(key => schema[key] !== undefined);
}

// Whether every item of a list is an object that lists its fields, whichever part of its schema says
// what the items are.
function holdsRows(list: Chain, follow: Follow) {
  const seen = new Set<Json>();
  const chains = [list];
  let rows = 0;
  for (const { parts, rebased } of chains) {
    const under = (keys: string[]) =>
      parts.flatMap(part => keys.flatMap(key => [part[key]].flat())).map(record)
        .filter(schema => schema !== undefined);
    for (const item of under(listContents)) {
      if (!hasFields(follow(item, rebased).last)) return false;
      rows++;
    }
    for (const part of under(refinements)) {
      if (!seen.has(part)) chains.push(follow(part, rebased));
      seen.add(part);
    }
  }
  return rows > 0;
}

const unitPrefix = 'Unit: ';
export function declaredUnits(schema: Json) {
  const unit = schema['x-unit'];
  const description = text(schema.description);
  return [
    ...(unit === undefined ? [] : [unit]),
    ...(description?.startsWith(unitPrefix) ? [description.slice(unitPrefix.length)] : []),
  ];
}

// Combinations describe the same value. A property or a list item describes another value.
function* combinedSchemas(chain: Chain, follow: Follow) {
  // Kept apart, because a part reached both ways must still be checked as part of an `anyOf`.
  const seen = [new Set<Chain>(), new Set<Chain>()];
  const pending = [{ counted: chain.counted, rebased: chain.rebased, inAnyOf: false }];
  for (const { counted, rebased, inAnyOf } of pending) {
    for (const part of counted) {
      for (const keyword of combinations) {
        const branches = part[keyword];
        if (!Array.isArray(branches)) continue;
        for (const branch of branches) {
          const schema = record(branch);
          if (!schema) continue;
          const nested = follow(schema, rebased);
          const below = inAnyOf || keyword === 'anyOf';
          if (seen[Number(below)].has(nested)) continue;
          seen[Number(below)].add(nested);
          yield { nested, below, alternative: keyword !== 'allOf' };
          pending.push({ counted: nested.counted, rebased: nested.rebased, inAnyOf: below });
        }
      }
    }
  }
}

type CombinedSchema = { nested: Chain; below: boolean; alternative: boolean };

function conflictsWithNumber(
  schemas: CombinedSchema[],
  number: NonNullable<ReturnType<typeof declaredNumber>>,
  units: Set<unknown>,
  admitsNumber: () => boolean,
) {
  let namesNull = false;
  for (const { nested, below } of schemas) {
    if (below && nested.parts.some(labelled)) return true;
    for (const { type, ...rest } of nested.counted) {
      const numeric = declaredNumber(type);
      const agrees = type === 'null'
        ? number.nullable
        : numeric?.type === number.type && (!numeric.nullable || number.nullable);
      if (type !== undefined && !agrees) return true;
      if (declaredUnits(rest).some(unit => !units.has(unit))) return true;
      namesNull ||= type === 'null';
    }
  }
  // A part that is only null agrees only if the whole schema still admits a number.
  return namesNull && !admitsNumber();
}

// Whether the publisher wrote something beside a reference that OpenAPI 3.0 says to ignore, but that
// Cladogen compares.
function overlooks({ parts, counted }: Chain) {
  return parts.filter(part => !counted.includes(part)).some(part =>
    ['title', 'x-scope', 'x-identity'].some(key => part[key] !== undefined)
    || declaredUnits(part).length > 0
  );
}

// What a schema says about a field, wherever the field is.
type Facts = Omit<
  Field,
  | 'value'
  | 'branchEarlier'
  | 'path'
  | 'holder'
  | 'skipped'
  | 'unfit'
  | 'lists'
  | 'list'
  | 'nullableParents'
>;

function combinedFacts(
  own: Facts,
  parts: Json[],
  nested: CombinedSchema[],
  group: boolean,
  // Whether it would be unreadable for more than its types and units, given every unit it states.
  unreadable: (units: Set<unknown>) => boolean,
): Field['combined'] {
  if (!nested.length) return undefined;
  const inside = nested.flatMap(({ nested }) => nested.parts);
  const all = [...parts, ...inside];
  // An object that lists its fields is only their container, so no title of it labels a value.
  const isObject = (part: Json) => hasFields(part) || objectOrNull(part, undefined);
  const container = group || inside.some(isObject);
  // Words beside a reference to an object belong to the object.
  const values = nested.filter(({ nested }) => !nested.parts.some(isObject));
  const typesOf = (schemas: Json[]) =>
    schemas.flatMap(({ type }) => [type].flat()).filter(type => type !== undefined);
  // Written in full, a map competes and a list does not.
  const competes = (type: unknown) => type !== 'null' && type !== 'array';
  // Without a type, a schema says that it is a value by what it declares about one.
  const describesValue = ({ parts, counted }: Chain) =>
    counted.some(part => earlierLabels(part) !== undefined)
    || parts.some(part =>
      text(part.title) !== undefined || declaredUnits(part).length > 0 || saysText(part)
    );
  const ownTypes = typesOf(group ? [] : parts);
  const anyType = container
    ? ownTypes.some(competes) || values.some(({ nested }) => {
      const types = typesOf(nested.parts);
      return types.length ? types.some(competes) : describesValue(nested);
    })
    // An alternative without a type can be a number, whatever type another one states.
    : !ownTypes.length
      && values.some(({ nested, alternative }) =>
        alternative && !typesOf(nested.parts).length && describesValue(nested)
        && !combinations.some(key => nested.counted.some(part => part[key] !== undefined))
      );
  const titles = new Set(
    [...group ? [] : parts, ...values.flatMap(({ nested }) => nested.parts)]
      .map(part => text(part.title)).filter(label => label !== undefined),
  );
  const labels = container ? new Set<string>() : titles;
  // An object beside a value does not hide the history of the value.
  const inner = values.flatMap(({ nested }) =>
    nested.counted.flatMap(part => earlierLabels(part) ?? [])
  );
  // A branch can state the scope of a list that is outside it.
  const history = [...own.earlier ?? [], ...own.otherEarlier ?? [], ...inner];
  const scopes = writtenScopes(all);
  const units = new Set([...own.units, ...inside.flatMap(declaredUnits)]);
  const ids = new Set(all.map(part => identity(part)?.id).filter(id => id !== undefined));
  const numeric = own.type !== undefined || inside.some(part => declaredNumber(part.type));
  const textual = own.textual || inside.some(saysText);
  const [type, ...others] = new Set(
    all.flatMap(part => [part.type].flat()).filter(name => name !== undefined && name !== 'null'),
  );
  const open = !container && (others.length > 0 || !scalars.includes(type) || units.size > 1
    || identities(all).conflicting.length > 0 || unreadable(units));
  return inner.length > 0
      || titles.size > Number(own.label !== undefined) + (own.replaced?.length ?? 0)
      || scopes.some(scope => !own.scopes.includes(scope)) || units.size > own.units.size
      || inside.some(part => {
        const found = identity(part);
        return found !== undefined
          && (found.id !== own.identity?.id || found.version !== own.identity.version);
      })
      || numeric !== (own.type !== undefined) || textual !== own.textual
    ? {
      labels,
      earlier: history.length ? new Set(history) : undefined,
      mixed: container ? titles : undefined,
      anyType,
      scopes,
      units,
      ids,
      numeric,
      textual,
      open,
    }
    : undefined;
}

// A way from one schema to another: to a field, to what a map holds, to what a list holds, or to more
// about the same value.
type Edge = {
  to: Json;
  way: 'field' | 'content' | 'item' | 'same';
  field?: string;
  // Whether what it leads to can be read, if this schema can.
  open: boolean;
};
type Shape = {
  // The field itself first. The others can only be compared.
  facts: Facts[];
  readable: boolean;
  nullableObject: boolean;
  // Why nothing inside it can be read either.
  closed: Element['skipped'];
  isList: boolean;
  rebased: boolean;
  edges: Edge[];
};

function describe(schema: Json, outer: boolean, follow: Follow, allows: Allows): Shape {
  const chain = follow(schema, outer);
  const { parts, last, broken, limited, rebased } = chain;
  const { type } = last;
  const inner = (node: Json) => follow(node, rebased);
  const alternative = type === undefined ? alternativeToNull(last.anyOf, inner) : undefined;
  const nullableObject = objectOrNull(last, alternative);
  const listsFields = hasFields(last) || (nullableObject && !alternative);
  const optional = numberOrNull(alternative);
  const number = declaredNumber(optional ? [optional.last.type, 'null'] : type);
  const unitsOf = (schemas: Json[]) =>
    new Set([...schemas, ...optional?.parts ?? []].flatMap(declaredUnits));
  const units = unitsOf(parts);
  const nested = [...combinedSchemas(chain, follow)];
  // A number whose declarations disagree may be the one the caller wants, so it still counts as a tie.
  const plain = number
    ? units.size < 2
      && !conflictsWithNumber(nested, number, units, () => allows(schema, 'other', outer))
    : scalars.includes(type);
  // An object that lists its fields is only their container, so its own title labels no value.
  // It can still publish an ID, which must not also belong to a field. So can a list of such objects.
  const isList = allows(schema, 'list', outer) && !allows(schema, 'other', outer);
  const group = listsFields || nullableObject || (isList && holdsRows(chain, follow));
  const say = (schemas: Json[]) => {
    const scopes = writtenScopes(schemas);
    return { ...wording(group ? [] : schemas, 'title'), scopes, units: unitsOf(schemas) };
  };
  const { nearest, conflicting } = identities(parts);
  const own: Facts = {
    ...say(parts),
    ...(group ? {} : labelHistory(parts, chain.counted, 'title')),
    identity: nearest,
    ...number,
    textual: declaresText(parts, inner),
    values: listedValues(last, units),
  };
  const overlooked = overlooks(chain);
  // A label in an `anyOf`, or a unit only there, is left out, because a split field can have either.
  const unreadable = (stated: Set<unknown>) =>
    overlooked
    || (number !== undefined && conflictsWithNumber(
      nested.map(schema => ({ ...schema, below: false })),
      number,
      stated,
      () => allows(schema, 'other', outer),
    ));
  const withCombined = (facts: Facts, direct: Json[]): Facts => {
    const combined = combinedFacts(facts, direct, nested, group, unreadable);
    return combined ? { ...facts, combined } : facts;
  };
  // The first rows can have another shape. A list that may be null is not read either.
  const item = record(last.items);
  const readsRows = type === 'array' && item !== undefined && hasFields(inner(item).last)
    && last.prefixItems === undefined;
  const edges = parts.flatMap((part): Edge[] => {
    const map = (key: string) => Object.entries(record(part[key]) ?? {});
    const each = (key: string) => {
      const value = part[key];
      return value === undefined ? [] : Array.isArray(value) ? value : [value];
    };
    const to = (way: Edge['way'], node: unknown, open = false, field?: string): Edge[] => {
      const found = record(node);
      return found ? [{ to: found, way, open, field }] : [];
    };
    return [
      ...contentMaps.flatMap(key => {
        const open = part === last && listsFields && key === 'properties';
        return map(key).flatMap(([field, node]) => to('field', node, open, field));
      }),
      ...mapContents.flatMap(each).flatMap(node => to('content', node)),
      ...listContents.flatMap(key => {
        const open = part === last && readsRows && key === 'items';
        return each(key).flatMap(node => to('item', node, open));
      }),
      ...refinementMaps.flatMap(map).flatMap(([, node]) => to('same', node)),
      ...refinements.flatMap(key => each(key).flatMap(node => {
        const open = part === last && key === 'anyOf' && nullableObject
          && node === alternative?.parts[0];
        return to('same', node, open);
      })),
    ];
  });
  return {
    facts: [
      withCombined(own, parts),
      ...conflicting.map(identity => ({
        ...own,
        label: undefined,
        replaced: [],
        earlier: undefined,
        otherEarlier: undefined,
        identity,
      })),
      // What the definition says without the words beside the reference.
      ...(overlooked
        ? [withCombined({
          ...own,
          ...say([last]),
          earlier: undefined,
          otherEarlier: undefined,
          ...(group ? {} : labelHistory([last], [last], 'title')),
          identity: identity(last),
        }, [last])]
        : []),
    ],
    nullableObject,
    readable: plain && !listsFields && !conflicting.length && !overlooked,
    closed: broken ? 'reference' : limited ? 'unsupported' : undefined,
    isList,
    rebased,
    edges,
  };
}

type Visit = {
  schema: Json;
  value: object;
  // Whether it describes only a part of a value.
  part?: boolean;
  path: string[];
  // The name of whatever directly holds the field.
  holder?: string;
  closed: Element['skipped'];
  rebased: boolean;
  lists: number;
  list?: string[];
  // Whether a schema around it already says that its value is a list.
  isList: boolean;
  nullableParents?: number[];
  fields: Field[];
  next: Visit[];
};

const closures: Element['skipped'][] = [undefined, 'unsupported', 'reference'];

// Everything a reply describes, as if each definition were written out in place. A definition can lead
// back to itself, so each schema is visited at most twice for each way that a request can tell apart.
// Twice is enough to show a tie. The path of the list is not one of those ways, so `inList` goes
// through one list alone, and finds everything in it.
//
// A field in the rows of a list can be read, but only as a column. `lists` tells the two apart.
function gather(root: Json, shapeOf: (schema: Json, rebased: boolean) => Shape, inList?: string[]) {
  const counts = new Map<Json, Map<number, number>>();
  // A large reply has far more ways in than visits, so counting them has to be cheap.
  const names = new Map<string | undefined, number>();
  const numberOf = (name: string | undefined) => {
    const known = names.get(name) ?? names.size;
    names.set(name, known);
    return known;
  };
  const first: Visit = {
    ...{ schema: root, value: {}, path: [], closed: undefined, rebased: false },
    ...{ lists: 0, isList: false, fields: [], next: [] },
  };
  const queue = [first];
  for (const visit of queue) {
    const { schema, path, holder } = visit;
    const shape = shapeOf(schema, visit.rebased);
    const closed = shape.closed === 'reference' ? shape.closed : visit.closed ?? shape.closed;
    const isList = visit.isList || shape.isList;
    // What an object in it holds, and what a list in it holds.
    const inRow = { lists: Math.min(visit.lists + 1, 2), list: visit.list ?? path };
    const inside = isList ? inRow : { lists: visit.lists, list: visit.list };
    // A null object can stand in for numbers only. Text still has to be one of the listed words.
    const readable = shape.readable
      && (!visit.nullableParents || shape.facts[0].type !== undefined);
    visit.fields = shape.facts.map((facts, i): Field => ({
      ...facts,
      // A branch can describe the same value under its own scope. Compare its history
      // with other values, without letting it select or count twice at this place.
      ...(visit.part && (facts.earlier || facts.otherEarlier) && {
        branchEarlier: [...facts.earlier ?? [], ...facts.otherEarlier ?? []],
        earlier: undefined,
        otherEarlier: undefined,
      }),
      value: visit.value,
      path: path as Field['path'],
      holder,
      nullableParents: visit.nullableParents,
      // A part alone lacks what is around it, such as the type, so this is judged only for the whole.
      unfit: !visit.part && !!facts.combined
        && (facts.combined.open || closed !== undefined || (shape.readable && !readable)),
      skipped: closed ?? (!i && readable && path.length ? undefined : 'unsupported'),
      ...inside,
    }));
    const name = path.at(-1);
    const parents = shape.nullableObject
      ? [...visit.nullableParents ?? [], path.length - (visit.list?.length ?? 0)]
      : visit.nullableParents;
    for (const { to, way, field, open } of shape.edges) {
      // The path so far already leads to the list.
      const step = way === 'field' ? inList?.[path.length] : undefined;
      if (step !== undefined && step !== field) continue;
      const same = way === 'same';
      const place = way === 'item'
        ? inRow
        : same
        ? { lists: visit.lists, list: visit.list }
        : inside;
      // Nothing is read from a list inside a list, so what is there does not have to be told apart.
      const deep = place.lists > 1;
      const nextHolder = same ? holder : name;
      // Only a property may stand in for numbers. A series always needs an actual list.
      const through = open && !deep && !(shape.nullableObject && !path.length)
        && !(parents && way === 'item');
      const nextClosed = through ? closed : closed ?? 'unsupported';
      const nullableParents = nextClosed ? undefined : parents;
      const saysList = same && isList && !deep;
      const nextName = way === 'field' ? field : name;
      // One number for each way that can be told apart. No document has 2 ** 24 names.
      const kind = (numberOf(nextHolder) * 2 ** 24 + numberOf(nextName)) * 48
        + (nullableParents ? 36 : closures.indexOf(nextClosed) * 12)
        + place.lists * 4 + Number(shape.rebased) * 2
        + Number(saysList);
      const seen = counts.get(to) ?? new Map<number, number>();
      counts.set(to, seen);
      const count = seen.get(kind) ?? 0;
      if (count === 2) continue;
      seen.set(kind, count + 1);
      const next: Visit = {
        schema: to,
        value: same ? visit.value : {},
        part: same,
        path: way === 'field' ? [...path, field!] : path,
        holder: nextHolder,
        closed: nextClosed,
        nullableParents,
        rebased: shape.rebased,
        lists: place.lists,
        list: place.list,
        isList: saysList,
        fields: [],
        next: [],
      };
      visit.next.push(next);
      queue.push(next);
    }
  }
  // In the order of the document, because a proposal takes the first match.
  const fields: Field[] = [];
  const rest = [first];
  for (let visit = rest.pop(); visit; visit = rest.pop()) {
    for (const field of visit.fields) fields.push(field);
    for (const next of visit.next.reverse()) rest.push(next);
  }
  return fields;
}

export type Reply = {
  fields: Field[];
  // Every field in one list, given by its path.
  inList: (list: string[]) => Field[];
};

export function isSamePath(path: string[], other: string[]) {
  return path.length === other.length && path.every((name, i) => name === other[i]);
}

function responseSchema(follow: Follow, responses: unknown) {
  let node = record(responses);
  for (const key of ['200', 'content', 'application/json', 'schema']) {
    const chain = node && follow(node);
    if (chain?.broken || chain?.limited) return 'reference';
    const value = chain?.last[key];
    if (key === 'schema' && typeof value === 'boolean') return value;
    node = record(value);
  }
  return node;
}

function requireReply<T>(
  reply: T | 'reference' | undefined,
  stage: FailureStage,
  target: FailureTarget,
): T {
  if (reply === 'reference') {
    throw new ReadError('invalid_publication', stage, 'unresolved response reference', { target });
  }
  if (reply === undefined) {
    throw new ReadError('incompatible_definition', stage, 'unsupported representation', { target });
  }
  return reply;
}

export function schemaOfReply(operation: Operation) {
  const follow = follower(operation.doc);
  const root = requireReply(responseSchema(follow, operation.responses), 'validate', {
    kind: 'operation',
  });
  return { root, follow };
}

function openReply(doc: OpenApiDocument, responses: unknown) {
  const follow = follower(doc);
  const root = responseSchema(follow, responses);
  if (root === 'reference') return root;
  if (typeof root !== 'object') return undefined;
  const allows = kindReader(follow);
  const [plain, below] = [new Map<Json, Shape>(), new Map<Json, Shape>()];
  const shapeOf = (schema: Json, rebased: boolean) => {
    const known = rebased ? below : plain;
    const shape = known.get(schema) ?? describe(schema, rebased, follow, allows);
    known.set(schema, shape);
    return shape;
  };
  return {
    fields: gather(root, shapeOf),
    inList: (list: string[]) =>
      gather(root, shapeOf, list).filter(field => field.list && isSamePath(field.list, list)),
  };
}

// Each reply that one read has gone through, by its own copy of the document. The copy is dropped with
// the read, because a host can change its document in place.
const opened = new WeakMap<object, Map<unknown, ReturnType<typeof openReply>>>();
export function forOneRead<T extends OpenApiDocument>(doc: T): T {
  if (opened.has(doc)) return doc;
  const copy = { ...doc };
  opened.set(copy, new Map());
  return copy;
}

export function replyOf(
  stage: FailureStage,
  target: FailureTarget,
  { doc, responses }: Operation,
): Reply {
  const known = opened.get(doc);
  const reply = known?.has(responses) ? known.get(responses) : openReply(doc, responses);
  known?.set(responses, reply);
  return requireReply(reply, stage, target);
}
