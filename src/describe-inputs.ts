import type { OpenApiDocument } from './contract';
import {
  childrenOf,
  describeWords,
  type EntryType,
  fieldReader,
  leavesOut,
  type Place,
  placeSchema,
  valueCopier,
  walkPlaces,
} from './describe-schema';
import { declaredUnits, documentInfo, refinements } from './document';
import { ReadError } from './errors';
import {
  type Follow,
  follower,
  isReference,
  type Json,
  limitsReference,
  readsBesideReferences,
  record,
  text,
} from './references';
import { findCalledOperation } from './reply';

const locations = ['path', 'query', 'header', 'cookie'] as const;
type ParameterLocation = typeof locations[number];

export type InputLimits = Partial<{
  minimum: number;
  maximum: number;
  exclusiveMinimum: number | boolean;
  exclusiveMaximum: number | boolean;
  multipleOf: number;
  minLength: number;
  maxLength: number;
  pattern: string;
  minItems: number;
  maxItems: number;
  uniqueItems: boolean;
}>;

export type InputEntry = {
  in: ParameterLocation | 'body';
  lists: string[][];
  path: string[];
  type: EntryType;
  nullable?: true;
  required?: boolean;
  label?: string;
  description?: string;
  unit?: string;
  format?: string;
  values?: unknown[];
  default?: unknown;
  limits: InputLimits;
  partial?: true;
  extra: Record<string, unknown>;
};

export type InputDescription = { entries: InputEntry[]; complete: boolean };

type InputRoot = {
  in: InputEntry['in'];
  words: Json[];
  serialized?: boolean;
};

function refuse(
  reason: string,
  code: 'invalid_publication' | 'incompatible_definition' = 'invalid_publication',
): never {
  throw new ReadError(code, 'validate', reason, { target: { kind: 'operation' } });
}

function parameterLocation(value: unknown): value is ParameterLocation {
  return locations.some(location => location === value);
}

const ignoredHeaders = ['accept', 'content-type', 'authorization'];
const serialization = ['style', 'explode', 'allowReserved', 'content'];

function inputRoots(found: ReturnType<typeof findCalledOperation>, follow: Follow) {
  const parameters = new Map<string, Place<InputRoot>>();
  for (const listed of [found.pathParameters, found.body.parameters]) {
    if (listed === undefined) continue;
    if (!Array.isArray(listed)) refuse('malformed parameters');
    // Within one list, it is unclear which of the two counts.
    const here = new Set<string>();
    for (const item of listed) {
      const written = record(item);
      if (!written) refuse('malformed parameter');
      const { last, parts, broken, limited } = follow(written);
      if (broken || limited) refuse('unresolved parameter reference');
      const { name, in: location, required } = last;
      if (typeof name !== 'string' || !parameterLocation(location)) refuse('malformed parameter');
      if (location === 'header' && ignoredHeaders.includes(name.toLowerCase())) continue;
      if (required !== undefined && typeof required !== 'boolean') refuse('malformed parameter');
      const key = JSON.stringify([location, name]);
      if (here.has(key)) refuse('duplicate parameter');
      here.add(key);
      parameters.set(key, {
        written: last.schema,
        path: [name],
        lists: [],
        required: location === 'path' || required === true,
        context: {
          in: location,
          words: parts,
          serialized: serialization.some(key => Object.hasOwn(last, key)),
        },
      });
    }
  }

  const roots = [...parameters.values()];
  const body = found.body.requestBody;
  if (body === undefined) return roots;
  const written = record(body);
  if (!written) refuse('malformed request body');
  const { last, parts, broken, limited } = follow(written);
  if (broken || limited) refuse('unresolved request body reference');
  const { required } = last;
  if (required !== undefined && typeof required !== 'boolean') refuse('malformed request body');
  const json = record(record(last.content)?.['application/json']);
  if (!json && required) {
    refuse('unsupported request body representation', 'incompatible_definition');
  }
  roots.push({
    written: json?.schema,
    lists: [],
    path: [],
    required: required === true,
    context: { in: 'body', words: json ? [...parts, json] : parts },
  });
  return roots;
}

const limitTypes: Record<keyof InputLimits, string[]> = {
  minimum: ['number'],
  maximum: ['number'],
  exclusiveMinimum: ['number', 'boolean'],
  exclusiveMaximum: ['number', 'boolean'],
  multipleOf: ['number'],
  minLength: ['number'],
  maxLength: ['number'],
  pattern: ['string'],
  minItems: ['number'],
  maxItems: ['number'],
  uniqueItems: ['boolean'],
};
const limitKeys = Object.keys(limitTypes) as (keyof InputLimits)[];
const statedKeys = [...limitKeys, 'enum', 'const'];

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length
      && a.every((value, i) => sameValue(value, b[i]));
  }
  const left = record(a);
  const right = record(b);
  return left !== undefined && right !== undefined
    && Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every(key =>
      Object.hasOwn(right, key) && sameValue(left[key], right[key])
    );
}

function sameValues(a: unknown[], b: unknown[]) {
  const within = (some: unknown[], all: unknown[]) => {
    const known = new Set(all);
    const nested = all.filter(other => typeof other === 'object' && other !== null);
    return some.every(value => known.has(value) || nested.some(other => sameValue(value, other)));
  };
  return within(a, b) && within(b, a);
}

// allOf describes the same place. Its fields stay unlisted, but a declaration there
// can disagree with a declaration that would otherwise be displayed.
function conjuncts(parts: Json[], follow: Follow, rebased?: boolean) {
  const seen = new Set(parts);
  const pending = parts.map(part => ({ part, rebased }));
  const additional: Json[] = [];
  for (const { part, rebased } of pending) {
    if (!Array.isArray(part.allOf)) continue;
    for (const value of part.allOf) {
      const written = record(value);
      if (!written) continue;
      const chain = follow(written, rebased);
      if (chain.broken) continue;
      for (const conjunct of chain.parts) {
        if (seen.has(conjunct)) continue;
        seen.add(conjunct);
        additional.push(conjunct);
        pending.push({ part: conjunct, rebased: chain.rebased });
      }
    }
  }
  return additional;
}

// Preserve the first spelling of an agreed declaration, including the order of its allowed values.
function constraints(
  parts: Json[],
  additional: Json[],
  nulls: Json[],
  copy: ReturnType<typeof valueCopier>,
) {
  let partial = false;
  function agreed<T>(
    declarations: (parts: Json[]) => T[],
    same: (a: T, b: T) => boolean,
  ): T | undefined {
    const values = declarations(parts);
    if (!values.length) return undefined;
    const first = values[0];
    if ([...values.slice(1), ...declarations(additional)].some(value => !same(first, value))) {
      partial = true;
      return undefined;
    }
    return first;
  }
  const limits: InputLimits = Object.fromEntries(limitKeys.flatMap(key => {
    const value = agreed(
      sources => sources.flatMap(part => {
        if (part[key] === undefined) return [];
        if (limitTypes[key].includes(typeof part[key])) return [part[key]];
        partial = true;
        return [];
      }),
      sameValue,
    );
    return value === undefined ? [] : [[key, copy(value)]];
  }));
  const allowed = (sources: Json[]) => sources.flatMap(part => {
    const listed = part.enum;
    if (listed !== undefined && !Array.isArray(listed)) partial = true;
    return [
      ...(Array.isArray(listed) ? [listed] : []),
      ...(part.const !== undefined ? [[part.const]] : []),
    ];
  });
  const values = agreed(allowed, sameValues);
  // No value is allowed here, which an entry without `values` would not say.
  if (values?.length === 0) partial = true;
  const fallback = agreed(
    // A null alternative can state the default too, and says nothing else about the other values.
    sources =>
      (sources === parts ? [...parts, ...nulls] : sources)
        .flatMap(part => part.default === undefined ? [] : [part.default]),
    sameValue,
  );
  return {
    partial,
    limits,
    ...(values?.length && { values: copy(values) as unknown[] }),
    ...(fallback !== undefined && { default: copy(fallback) }),
  };
}

const unlistedRules = [
  // The definitions that it leads to can require more.
  'discriminator',
  'dependencies',
  'dependentRequired',
  'propertyNames',
  'minProperties',
  'maxProperties',
  'minContains',
  'maxContains',
  'additionalItems',
];
const outerRules = ['items', 'prefixItems', 'required', 'additionalProperties'];

function permitsNull(part: Json) {
  return (part.type === undefined || [part.type].flat().includes('null'))
    && (part.enum === undefined || (Array.isArray(part.enum) && part.enum.includes(null)))
    && (part.const === undefined || part.const === null);
}

// Null is only claimed if no unlisted rule could exclude it. The `anyOf` that gave the alternatives is no such rule.
function inputNullable({ parts, outer, alternatives, nullable }: ReturnType<typeof placeSchema>) {
  const allows = (part: Json) =>
    permitsNull(part)
    && ![...refinements, 'not'].some(key =>
      part[key] !== undefined && !(key === 'anyOf' && outer.includes(part))
    );
  return (nullable && parts.every(allows))
    || alternatives.some(({ through, nulls }) =>
      parts.slice(0, through).every(allows) && nulls.some(chain => chain.parts.every(allows))
    );
}

// What a definition's own fields leave open, worked out once for each definition.
function fieldRules() {
  const known = new Map<Json, { empty: boolean; undeclared: boolean }>();
  return (schema: Json) => {
    const cached = known.get(schema);
    if (cached) return cached;
    const properties = record(schema.properties) ?? {};
    const { required } = schema;
    const rules = {
      empty: !Object.keys(properties).length && schema.additionalProperties !== false,
      undeclared: required !== undefined && (!Array.isArray(required) || required.some(
        name => typeof name !== 'string' || !Object.hasOwn(properties, name),
      )),
    };
    known.set(schema, rules);
    return rules;
  };
}

function missingRules(
  { schema, outer, parts, alternatives, type }: ReturnType<typeof placeSchema>,
  rulesOf: ReturnType<typeof fieldRules>,
  besideCounts: boolean,
) {
  const fields = schema && rulesOf(schema);
  return parts.some(part =>
    limitsReference(part, besideCounts ? statedKeys : [])
    || unlistedRules.some(key => part[key] !== undefined)
  )
    || outer.some(part => outerRules.some(key => part[key] !== undefined))
    || alternatives.some(({ nulls }) => nulls.some(chain => chain.parts.some(leavesOut)))
    || (type === 'object' && fields?.empty) || fields?.undeclared;
}

// Only property entries of the request body are subject to readOnly. Beside a reference in OpenAPI 3.0
// it is ignored, so leaving the field out could hide one that is required.
function readOnlyProperty(follow: Follow, besideCounts: boolean) {
  return (written: unknown, rebased?: boolean) => {
    const schema = record(written);
    return schema !== undefined
      && follow(schema, rebased).parts.some(part =>
        part.readOnly === true && (besideCounts || !isReference(part))
      );
  };
}

export function describeInputs(contract: OpenApiDocument, operationId: string): InputDescription {
  documentInfo('validate', contract);
  const follow = follower(contract);
  const roots = inputRoots(findCalledOperation(operationId, contract), follow);
  const copy = valueCopier();
  const besideCounts = readsBesideReferences(contract);
  const rulesOf = fieldRules();
  const allFields = fieldReader();
  const bodyFields = fieldReader(readOnlyProperty(follow, besideCounts));
  const entries: InputEntry[] = [];
  walkPlaces(roots, place => {
    const { context, lists, path, required } = place;
    const root = !place.parent;
    const opened = placeSchema(place, follow);
    const { type, parts } = opened;
    const words = root ? [...context.words, ...parts] : parts;
    const [unit] = words.flatMap(declaredUnits);
    const { partial, ...declared } = constraints(
      parts,
      conjuncts(parts, follow, opened.rebased),
      opened.alternatives.flatMap(({ nulls }) => nulls.flatMap(chain => chain.parts)),
      copy,
    );
    const entry: InputEntry = {
      in: context.in,
      lists,
      path,
      type,
      ...describeWords(words, copy),
      ...declared,
      ...(required !== undefined && { required }),
      ...(inputNullable(opened) && { nullable: true }),
      ...(text(unit) !== undefined && { unit: text(unit) }),
    };
    const cutOff = () => {
      entry.partial = true;
    };
    if (
      partial || opened.partial || type === 'unknown'
      || missingRules(opened, rulesOf, besideCounts)
      || (root && context.in !== 'body'
        && (context.serialized || type === 'list' || type === 'object'))
    ) {
      cutOff();
    }
    entries.push(entry);
    return {
      children: childrenOf(place, opened, type, context.in === 'body' ? bodyFields : allFields),
      cutOff,
    };
  });
  return { entries, complete: entries.every(entry => !entry.partial) };
}
