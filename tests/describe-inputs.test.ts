import { expect, it } from '@jest/globals';
import * as fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describeInputs, describeReply, type InputEntry, ReadError } from '../src';

const operationId = 'estimateWatering';
const day = { type: 'string', format: 'date' };
const nil = { type: 'null' };
const object = (properties: object, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});
const list = (items: unknown) => ({ type: 'array', items });
const ref = (target: string) => ({ $ref: '#/components/' + target });
const body = (schema: unknown, required = true) => ({
  required,
  content: { 'application/json': { schema } },
});
const query = (name: string, schema: unknown = day) => ({
  name,
  in: 'query',
  required: true,
  schema,
});
function contract(operation: object = {}, components = {}, path: object = {}) {
  return {
    openapi: '3.1.0',
    info: { title: 'Gardening', version: '1' },
    paths: { '/gardens': { ...path, post: { operationId, ...operation } } },
    components,
  };
}

it('lists the watering example in document order', () => {
  const doc = contract({
    requestBody: body({
      'type': 'object',
      'required': ['garden', 'on', 'rain'],
      'properties': {
        'garden': { 'type': 'object', 'title': 'Garden', 'x-input-kind': 'garden' },
        'on': {
          'type': 'string',
          'format': 'date',
          'title': 'Watering day',
          'x-input-kind': 'calculation-day',
        },
        'rain': { 'type': 'number', 'title': 'Expected rain', 'x-unit': 'mm', 'minimum': 0 },
        'soil': {
          'type': 'string',
          'title': 'Soil',
          'enum': ['clay', 'loam', 'sand'],
          'default': 'loam',
        },
        'planted': { 'type': 'string', 'format': 'date', 'title': 'Planting date' },
      },
    }),
  });
  expect(describeInputs(doc, operationId)).toStrictEqual({
    complete: false,
    entries: [
      { in: 'body', lists: [], path: [], type: 'object', required: true, limits: {}, extra: {} },
      {
        in: 'body',
        lists: [],
        path: ['garden'],
        type: 'object',
        required: true,
        partial: true,
        label: 'Garden',
        limits: {},
        extra: { 'x-input-kind': 'garden' },
      },
      {
        in: 'body',
        lists: [],
        path: ['on'],
        type: 'string',
        required: true,
        label: 'Watering day',
        format: 'date',
        limits: {},
        extra: { 'x-input-kind': 'calculation-day' },
      },
      {
        in: 'body',
        lists: [],
        path: ['rain'],
        type: 'number',
        required: true,
        label: 'Expected rain',
        unit: 'mm',
        limits: { minimum: 0 },
        extra: { 'x-unit': 'mm' },
      },
      {
        in: 'body',
        lists: [],
        path: ['soil'],
        type: 'string',
        required: false,
        label: 'Soil',
        values: ['clay', 'loam', 'sand'],
        default: 'loam',
        limits: {},
        extra: {},
      },
      {
        in: 'body',
        lists: [],
        path: ['planted'],
        type: 'string',
        required: false,
        label: 'Planting date',
        format: 'date',
        limits: {},
        extra: {},
      },
    ],
  });
});

it('uses nearest words and extensions on the body, media type, schema and parameter', () => {
  const requestBody = {
    required: true,
    title: 'Watering request',
    'x-mark': 'body',
    'x-unit': 'L',
    content: {
      'application/json': {
        title: 'JSON',
        description: 'Media description',
        'x-mark': 'media',
        'x-media': true,
        'x-unit': 'mL',
        schema: { ...day, description: 'Schema description', 'x-mark': 'schema', 'x-schema': null },
      },
    },
  };
  const parameter = {
    ...query('on', { ...day, title: 'Schema title', 'x-mark': 1, 'x-unit': 'cm' }),
    description: 'Parameter description',
    'x-mark': null,
    'x-unit': 'mm',
  };
  expect(describeInputs(contract({ parameters: [parameter], requestBody }), operationId))
    .toStrictEqual({
      complete: true,
      entries: [{
        in: 'query',
        path: ['on'],
        lists: [],
        required: true,
        type: 'string',
        format: 'date',
        label: 'Schema title',
        description: 'Parameter description',
        unit: 'mm',
        limits: {},
        extra: { 'x-mark': null, 'x-unit': 'mm' },
      }, {
        in: 'body',
        path: [],
        lists: [],
        required: true,
        type: 'string',
        format: 'date',
        label: 'Watering request',
        description: 'Media description',
        unit: 'L',
        limits: {},
        extra: { 'x-mark': 'body', 'x-unit': 'L', 'x-media': true, 'x-schema': null },
      }],
    });
});

it('keeps path parameters in order and replaces by both name and location', () => {
  const inherited = { ...query('garden'), in: 'path' };
  const overridden = { ...inherited, title: 'Garden code' };
  const doc = contract(
    { parameters: [query('garden'), overridden, { ...query('key'), in: 'cookie' }] },
    {},
    { parameters: [inherited, { ...query('token'), in: 'header' }] },
  );
  expect(
    describeInputs(doc, operationId).entries.map((
      { in: location, path, label },
    ) => [location, path[0], label]),
  ).toEqual([
    ['path', 'garden', 'Garden code'],
    ['header', 'token', undefined],
    ['query', 'garden', undefined],
    ['cookie', 'key', undefined],
  ]);
});

it('ignores reserved headers and entire read-only properties even when required', () => {
  const doc = contract(
    {
      parameters: ['aCcEpT', 'Content-TYPE', 'AUTHORIZATION'].map(name => ({
        ...query(name),
        in: 'header',
      })),
      requestBody: body(object({ receipt: ref('schemas/Receipt') }, ['receipt'])),
    },
    { schemas: { Receipt: { ...object({ hidden: day }, ['hidden']), readOnly: true } } },
  );
  expect(describeInputs(doc, operationId)).toStrictEqual({
    complete: true,
    entries: [{
      in: 'body',
      lists: [],
      path: [],
      type: 'object',
      required: true,
      limits: {},
      extra: {},
    }],
  });
});

it('lists nullable objects, relative required fields and list rows separately', () => {
  const schema = object({
    schedule: { anyOf: [nil, object({ on: day, dates: list(day) }, ['on', 'dates'])] },
    soil: { type: ['string', 'null'], default: null },
  });
  const { entries, complete } = describeInputs(
    contract({ requestBody: body(schema) }),
    operationId,
  );
  expect(complete).toBe(true);
  expect(
    entries.map((
      { lists, path, required, nullable, default: fallback },
    ) => [lists, path, required, nullable, fallback]),
  ).toStrictEqual([
    [[], [], true, undefined, undefined],
    [[], ['schedule'], false, true, undefined],
    [[], ['soil'], false, true, null],
    [[], ['schedule', 'on'], true, undefined, undefined],
    [[], ['schedule', 'dates'], true, undefined, undefined],
    [[['schedule', 'dates']], [], undefined, undefined, undefined],
  ]);
});

it('gives the same entries when path, parameter, body and schemas are written inline', () => {
  const row = object({ on: { ...day, title: 'Watering day' } }, ['on']);
  const parameter = { ...query('on'), description: 'Requested day' };
  const direct = contract(
    { requestBody: body(list(row)) },
    {},
    { parameters: [parameter] },
  );
  const shared = {
    ...direct,
    paths: { '/gardens': ref('pathItems/Gardens') },
    components: {
      pathItems: {
        Gardens: {
          parameters: [ref('parameters/On')],
          post: { operationId, requestBody: ref('requestBodies/Watering') },
        },
      },
      parameters: { On: { ...parameter, schema: ref('schemas/Day') } },
      requestBodies: { Watering: body(list(ref('schemas/Row'))) },
      schemas: {
        Day: day,
        Row: object({ on: ref('schemas/TitledDay') }, ['on']),
        TitledDay: { ...ref('schemas/Day'), title: 'Watering day' },
      },
    },
  };
  expect(describeInputs(shared, operationId)).toEqual(describeInputs(direct, operationId));
});

it('lists every limit as written and copies mixed values, defaults and extensions', () => {
  const limits = {
    minimum: 0,
    maximum: 10,
    exclusiveMinimum: false,
    exclusiveMaximum: 12,
    multipleOf: 2,
    minLength: 0,
    maxLength: 24,
    pattern: '^p',
    minItems: 1,
    maxItems: 5,
    uniqueItems: false,
  };
  const value = { dates: ['Monday'] };
  const schema = {
    ...day,
    ...limits,
    enum: [value, ['Tuesday'], true, 1, null],
    default: value,
    'x-mark': value,
  };
  const doc = contract({ requestBody: body(schema) });
  const before = JSON.stringify(doc);
  const [entry] = describeInputs(doc, operationId).entries;
  expect(entry).toMatchObject({
    limits,
    values: schema.enum,
    default: value,
    extra: { 'x-mark': value },
  });
  for (const copy of [entry.values?.[0], entry.default, entry.extra['x-mark']]) {
    (copy as typeof value).dates.push('Friday');
  }
  entry.values?.pop();
  entry.limits.minimum = 5;
  entry.path.push('outside');
  expect(JSON.stringify(doc)).toBe(before);
});

it('omits only conflicting limits, values and defaults when the same place declares them twice', () => {
  const schema = {
    ...ref('schemas/Amount'),
    minimum: 1,
    maximum: 12,
    enum: [1, 2],
    default: null,
  };
  const doc = contract(
    { requestBody: body(schema) },
    {
      schemas: {
        Amount: { type: 'number', minimum: 0, maximum: 12, const: 2, default: 2 },
      },
    },
  );
  expect(describeInputs(doc, operationId)).toEqual({
    complete: false,
    entries: [{
      in: 'body',
      path: [],
      lists: [],
      type: 'number',
      required: true,
      partial: true,
      limits: { maximum: 12 },
      extra: {},
    }],
  });
});

it('keeps agreeing declarations and declarations around a nullable alternative', () => {
  const fallback = { month: 'May', week: 2 };
  const schema = {
    default: fallback,
    minimum: 1,
    anyOf: [nil, {
      type: 'integer',
      default: { week: 2, month: 'May' },
      minimum: 1,
      const: 2,
    }],
  };
  const { entries, complete } = describeInputs(
    contract({ requestBody: body(schema) }),
    operationId,
  );
  expect(complete).toBe(true);
  expect(entries[0]).toMatchObject({
    values: [2],
    default: fallback,
    limits: { minimum: 1 },
    nullable: true,
  });
});

it('leaves out limits that disagree with an allOf declaration at the same place', () => {
  const schema = {
    type: 'number',
    minimum: 0,
    maximum: 10,
    default: 2,
    const: 2,
    allOf: [true, ref('schemas/Constraints'), { allOf: [ref('schemas/Constraints')] }],
  };
  const doc = contract(
    { requestBody: body(schema) },
    {
      schemas: {
        Constraints: { minimum: 1, maximum: 10, default: 3, enum: [3], multipleOf: 1 },
      },
    },
  );
  const { entries, complete } = describeInputs(doc, operationId);
  expect(complete).toBe(false);
  expect(entries[0]).toStrictEqual({
    in: 'body',
    lists: [],
    path: [],
    type: 'number',
    required: true,
    partial: true,
    limits: { maximum: 10 },
    extra: {},
  });
});

it('does not report local nullability when a local enum or const excludes null', () => {
  const schema = object({
    enum: { type: ['string', 'null'], enum: ['spring'] },
    const: { type: ['string', 'null'], const: 'summer' },
    branch: { anyOf: [{ type: 'null', enum: ['fall'] }, day] },
  });
  const result = describeInputs(contract({ requestBody: body(schema) }), operationId);
  expect(result.entries.every(entry => entry.nullable === undefined)).toBe(true);
});

it.each([
  ['allowed values that repeat one', { enum: [1, 1] }, { enum: [1, 2] }],
  ['allowed values that repeat one in the definition', { enum: [1, 2] }, { enum: [1, 1] }],
])('leaves out %s', (_, beside, definition) => {
  const { entries, complete } = describeInputs(
    contract(
      { requestBody: body({ ...ref('schemas/Amount'), ...beside }) },
      { schemas: { Amount: { type: 'integer', ...definition } } },
    ),
    operationId,
  );
  expect(complete).toBe(false);
  expect(entries).toHaveLength(1);
  expect(entries[0].partial).toBe(true);
  expect(entries[0].values).toBeUndefined();
});

it('marks a place that allows no value, and leaves out a limit of the wrong type', () => {
  const schema = object({
    none: { type: 'string', enum: [] },
    pattern: { type: 'string', pattern: 123, maxLength: 4 },
    unique: { ...list(day), uniqueItems: 'yes' },
    minimum: { type: 'number', minimum: null },
  });
  const { entries } = describeInputs(contract({ requestBody: body(schema) }), operationId);
  const fields = entries.filter(({ path }) => path.length);
  expect(fields.map(({ path, partial, limits }) => [path[0], partial, limits])).toEqual([
    ['none', true, {}],
    ['pattern', true, { maxLength: 4 }],
    ['unique', true, {}],
    ['minimum', true, {}],
  ]);
});

it.each([{ not: nil }, { allOf: [day] }])('does not claim null where %j can exclude it', rule => {
  const schema = { type: ['string', 'null'], ...rule };
  const { entries } = describeInputs(contract({ requestBody: body(schema) }), operationId);
  expect(entries).toMatchObject([{ type: 'string', partial: true }]);
  expect(entries[0].nullable).toBeUndefined();
});

it('compares the default of a null alternative with the other', () => {
  const defaultOf = (beside: object) => {
    const schema = { anyOf: [{ ...nil, default: null }, { ...day, ...beside }] };
    const doc = contract({ requestBody: body(schema) });
    const { default: fallback, partial, nullable } = describeInputs(doc, operationId).entries[0];
    return [fallback, partial, nullable];
  };
  expect(defaultOf({ default: '2027-05-01' })).toEqual([undefined, true, true]);
  expect(defaultOf({})).toEqual([null, undefined, true]);
});

it('refuses a parameter that one list declares twice', () => {
  const twice = [query('on'), { ...query('on'), required: false }];
  for (const [operation, path] of [[{ parameters: twice }, {}], [{}, { parameters: twice }]]) {
    expect(() => describeInputs(contract(operation, {}, path), operationId)).toThrow(
      expect.objectContaining({ code: 'invalid_publication', stage: 'validate' }),
    );
  }
});

it('marks an entry whose null alternative has a rule of its own', () => {
  const schema = { anyOf: [{ ...nil, not: {} }, day] };
  const { entries } = describeInputs(contract({ requestBody: body(schema) }), operationId);
  expect(entries).toMatchObject([{ type: 'string', partial: true }]);
  expect(entries[0].nullable).toBeUndefined();
});

it.each(['3.0.3', '3.1.0'])(
  'never hides a required field behind readOnly that OpenAPI %s ignores',
  openapi => {
    const schema = object({
      beside: { ...ref('schemas/Day'), readOnly: true },
      missing: { ...ref('schemas/Missing'), readOnly: true },
      within: ref('schemas/Receipt'),
    }, ['beside', 'missing', 'within']);
    const doc = {
      ...contract(
        { requestBody: body(schema) },
        { schemas: { Day: day, Receipt: { ...day, readOnly: true } } },
      ),
      openapi,
    };
    const { entries, complete } = describeInputs(doc, operationId);
    const fields = entries.filter(({ path }) => path.length);
    const ignored = openapi === '3.0.3';
    expect(complete).toBe(!ignored);
    expect(fields.map(({ path, required, partial }) => [path[0], required, partial])).toEqual(
      ignored ? [['beside', true, undefined], ['missing', true, true]] : [],
    );
  },
);

it('marks a limit beside a reference, which OpenAPI 3.0 ignores', () => {
  const requestBody = body({ ...ref('schemas/Amount'), minimum: 5 });
  const doc = contract({ requestBody }, { schemas: { Amount: { type: 'number' } } });
  expect(describeInputs(doc, operationId).complete).toBe(true);
  const older = { ...doc, openapi: '3.0.3' };
  const { entries } = describeInputs(older, operationId);
  expect(entries).toMatchObject([{ type: 'number', partial: true }]);
});

it('reads the fields of a shared definition once, however many places use it', () => {
  let reads = 0;
  const fields = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['bed' + i, day]));
  const properties = new Proxy(fields, {
    ownKeys(target) {
      reads++;
      return Reflect.ownKeys(target);
    },
  });
  const places = Array.from({ length: 200 }, (_, i) => ['garden' + i, ref('schemas/Beds')]);
  const doc = contract(
    { requestBody: body(object(Object.fromEntries(places))) },
    { schemas: { Beds: { type: 'object', properties } } },
  );
  expect(describeInputs(doc, operationId).entries).toHaveLength(10_000);
  expect(reads).toBeLessThan(10);
});

it.each([
  ['empty object', { type: 'object' }],
  ['definitions chosen by a discriminator', {
    ...object({ kind: { type: 'string' } }, ['kind']),
    discriminator: { propertyName: 'kind' },
  }],
  ['unresolved schema', ref('schemas/Missing')],
  ['recursive schema', ref('schemas/Loop')],
  ['dynamic reference', { $dynamicRef: '#day' }],
  ['map', { type: 'object', additionalProperties: day }],
  ['pattern map', { ...object({ on: day }), patternProperties: { '^p': day } }],
  ['unevaluated map', { ...object({ on: day }), unevaluatedProperties: day }],
  ['oneOf', { ...object({ on: day }), oneOf: [{ required: ['on'] }] }],
  ['allOf', { allOf: [day] }],
  ['wide anyOf', { anyOf: [day, nil, { type: 'number' }] }],
  ['wide type', { type: ['integer', 'string', 'null'] }],
  ['conditional', { ...object({ on: day }), if: {}, then: { required: ['on'] }, else: {} }],
  ['dependentRequired', { ...object({ on: day }), dependentRequired: { on: ['soil'] } }],
  ['dependentSchemas', {
    ...object({ on: day }),
    dependentSchemas: { on: { required: ['soil'] } },
  }],
  ['required but undeclared', object({ on: day }, ['on', 'soil'])],
  ['other types with fields and items', { properties: { on: day }, items: day }],
  ['anything', true],
  ['too little', {}],
  ['unsupported constraint beside a reference', { ...ref('schemas/Day'), not: {} }],
  ['constraint outside a nullable alternative', { anyOf: [nil, day], not: {} }],
  ['required name outside a nullable alternative', {
    anyOf: [nil, object({ on: day })],
    required: ['soil'],
  }],
  ['negative rule', { ...day, not: {} }],
  ['array must contain', { ...list(day), contains: {} }],
  ['array unevaluated items', { ...list(day), unevaluatedItems: false }],
  ['object property count', { ...object({ on: day }), minProperties: 1 }],
])('marks the entry partial for %s', (_, schema) => {
  const doc = contract(
    { requestBody: body(schema) },
    { schemas: { Loop: ref('schemas/Loop'), Day: day } },
  );
  const { entries, complete } = describeInputs(doc, operationId);
  expect(complete).toBe(false);
  expect(entries[0].partial).toBe(true);
});

it.each([
  { ...list(day), prefixItems: [nil] },
  list([day, nil]),
  list(false),
  { type: 'array' },
])('marks unlisted item shapes on the list items', schema => {
  const { entries, complete } = describeInputs(
    contract({ requestBody: body(schema) }),
    operationId,
  );
  expect(complete).toBe(false);
  expect(entries).toMatchObject([
    { type: 'list', path: [], lists: [] },
    { type: 'unknown', partial: true, path: [], lists: [[]] },
  ]);
  expect(entries[0].partial).toBeUndefined();
});

it('lists closed empty objects without a partial flag and marks recursive children at their own entry', () => {
  const tree = object({ next: ref('schemas/Tree') }, ['next']);
  const doc = contract(
    {
      requestBody: body(object({
        closed: { type: 'object', additionalProperties: false },
        growing: ref('schemas/Tree'),
      })),
    },
    { schemas: { Tree: tree } },
  );
  const result = describeInputs(doc, operationId);
  expect(result.complete).toBe(false);
  expect(result.entries.map(({ path, type, partial }) => [path, type, partial])).toEqual([
    [[], 'object', undefined],
    [['closed'], 'object', undefined],
    [['growing'], 'object', undefined],
    [['growing', 'next'], 'unknown', true],
  ]);
});

it.each([
  { schema: list(day) },
  { schema: object({ on: day }) },
  { style: 'form' },
  { explode: false },
  { allowReserved: false },
  { schema: undefined, content: {} },
])('marks unsupported parameter serialization on the parameter', serialized => {
  const doc = contract({ parameters: [{ ...query('on'), ...serialized }] });
  const { entries, complete } = describeInputs(doc, operationId);
  expect(complete).toBe(false);
  expect(entries[0]).toMatchObject({ in: 'query', path: ['on'], partial: true, required: true });
});

it('keeps the required query when an optional body is not JSON and refuses a required non-JSON body', () => {
  const content = { 'application/octet-stream': {} };
  const doc = (required: boolean) => contract({
    parameters: [query('on')],
    requestBody: { required, content },
  });
  expect(describeInputs(doc(false), operationId)).toStrictEqual({
    complete: false,
    entries: [
      {
        in: 'query',
        path: ['on'],
        lists: [],
        required: true,
        type: 'string',
        format: 'date',
        limits: {},
        extra: {},
      },
      {
        in: 'body',
        path: [],
        lists: [],
        required: false,
        type: 'unknown',
        partial: true,
        limits: {},
        extra: {},
      },
    ],
  });
  expect(() => describeInputs(doc(true), operationId)).toThrow(expect.objectContaining({
    code: 'incompatible_definition',
    stage: 'validate',
    dispatched: false,
  }));
});

it('describes an operation without inputs or a reply', () => {
  expect(describeInputs(contract(), operationId)).toStrictEqual({ entries: [], complete: true });
});

it.each([
  { parameters: [ref('parameters/Missing')] },
  { requestBody: ref('requestBodies/Missing') },
  { parameters: [{ $ref: 'https://example.com/schema' }] },
  { parameters: [null] },
  { parameters: {} },
  { parameters: [query(undefined as unknown as string)] },
  { parameters: [{ ...query('on'), in: 'elsewhere' }] },
  { parameters: [{ ...query('on'), required: 'sometimes' }] },
  { requestBody: null },
  { requestBody: { ...body(day), required: 'sometimes' } },
])('refuses unresolved references and malformed parameter or body declarations', operation => {
  expect(() => describeInputs(contract(operation), operationId)).toThrow(expect.objectContaining({
    code: 'invalid_publication',
    stage: 'validate',
    dispatched: false,
  }));
});

it('uses the reply inventory’s operation refusals', () => {
  const doc = contract();
  const removal = [{ labels: [], operationIds: [operationId] }];
  for (const invalid of [
    { ...doc, paths: {} },
    { ...doc, paths: { ...doc.paths, '/second': { post: { operationId } } } },
    { ...doc, paths: {}, 'x-removed': removal },
    { ...doc, 'x-removed': removal },
    { ...doc, paths: { ...doc.paths, '/unknown': ref('pathItems/Missing') } },
    { ...doc, info: { ...doc.info, title: '' } },
  ]) {
    let failure: ReadError;
    try {
      describeReply(invalid, operationId);
      throw Error('expected describeReply to refuse');
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      failure = error;
    }
    expect(() => describeInputs(invalid, operationId)).toThrow(expect.objectContaining({
      code: failure.code,
      stage: failure.stage,
      dispatched: false,
    }));
  }
});

it('keeps roots ahead of descendants and marks each owner of children past the cap', () => {
  const fields = Object.fromEntries(Array.from({ length: 10_001 }, (_, i) => [
    'bed' + i,
    i === 0 ? object({ on: day }, ['on']) : day,
  ]));
  const schema = object(fields, ['bed10000']);
  const doc = contract({
    parameters: [query('beds', schema), query('on')],
    requestBody: body(object({ soil: day }, ['soil'])),
  });
  const { entries, complete } = describeInputs(doc, operationId);
  expect(complete).toBe(false);
  expect(entries).toHaveLength(10_000);
  expect(entries.slice(0, 4)).toMatchObject([
    { path: ['beds'], required: true, partial: true },
    { path: ['on'], required: true },
    { path: [], required: true, partial: true },
    { path: ['beds', 'bed0'], partial: true },
  ]);
  expect(entries[1].partial).toBeUndefined();
  expect(entries.some(entry => entry.path.includes('bed10000') || entry.path.includes('soil')))
    .toBe(false);
});

it('lists more than 10,000 roots with a partial flag wherever a root’s children were suppressed', () => {
  const parameters = Array.from({ length: 10_001 }, (_, i) => query('bed' + i));
  const doc = contract({ parameters, requestBody: body(object({ on: day }, ['on'])) });
  const { entries, complete } = describeInputs(doc, operationId);
  expect(complete).toBe(false);
  expect(entries).toHaveLength(10_002);
  expect(entries.at(-2)).toMatchObject({ path: ['bed10000'], type: 'string', required: true });
  expect(entries.at(-1)).toMatchObject({
    in: 'body',
    type: 'object',
    required: true,
    partial: true,
  });
});

it.each([false, true])(
  'is complete for exactly 10,000 places with omitted readOnly = %s',
  readOnly => {
    const fields: Record<string, unknown> = Object.fromEntries(
      Array.from({ length: 9_999 }, (_, i) => ['bed' + i, day]),
    );
    if (readOnly) fields.last = { ...day, readOnly: true };
    const { complete, entries } = describeInputs(
      contract({ requestBody: body(object(fields)) }),
      operationId,
    );
    expect(complete).toBe(true);
    expect(entries).toHaveLength(10_000);
  },
);

it('lets an app offer a calculation only when the required input kinds fit', () => {
  const supply = new Map([
    ['garden', { type: 'object', format: undefined }],
    ['calculation-day', { type: 'string', format: 'date' }],
  ]);
  function offers(gardenKind: string) {
    const schema = object({
      garden: { type: 'object', 'x-input-kind': gardenKind },
      on: { ...day, 'x-input-kind': 'calculation-day' },
      planted: day,
    }, ['garden', 'on']);
    const { entries } = describeInputs(contract({ requestBody: body(schema) }), operationId);
    return entries.filter(entry => entry.path.length && entry.required).every(entry => {
      const supplied = supply.get(String(entry.extra['x-input-kind']));
      return supplied?.type === entry.type && supplied.format === entry.format;
    });
  }
  expect(offers('garden')).toBe(true);
  expect(offers('garden-with-soil-zone')).toBe(false);
});

type Address = Pick<InputEntry, 'lists' | 'path'>;
type Tree = {
  readOnly: boolean;
  required: boolean;
  form: 'object' | 'hidden' | 'list' | 'day';
  children: Tree[];
};

function trees(depth: number): fc.Arbitrary<Tree> {
  return fc.record({
    readOnly: fc.boolean(),
    required: fc.boolean(),
    form: depth ? fc.constantFrom('object', 'hidden', 'list', 'day') : fc.constant('day'),
    children: depth ? fc.array(trees(depth - 1), { minLength: 1, maxLength: 4 }) : fc.constant([]),
  });
}

it('lists or signals every generated field and parameter', () => {
  fc.assert(
    fc.property(
      fc.array(trees(4), { minLength: 1, maxLength: 7 }),
      fc.array(fc.constantFrom('query', 'path', 'header', 'cookie'), { maxLength: 12 }),
      (fields, locations) => {
        const expected: Address[] = [];
        const omitted: Address[] = [];
        function publish(tree: Tree, address: Address, hidden = false, property = true): object {
          hidden ||= property && tree.readOnly;
          (hidden ? omitted : expected).push(address);
          const annotation = property && tree.readOnly ? { readOnly: true } : {};
          const { form, children } = tree;
          if (form === 'day') return { ...day, ...annotation };
          if (form === 'list') {
            return {
              ...list(
                publish(
                  children[0],
                  { lists: [...address.lists, address.path], path: [] },
                  hidden,
                  false,
                ),
              ),
              ...annotation,
            };
          }
          const schema = group(children, address, hidden);
          return form === 'hidden'
            ? { allOf: [schema], ...annotation }
            : { ...schema, ...annotation };
        }
        function group(fields: Tree[], address: Address, hidden = false) {
          const required: string[] = [];
          const properties = Object.fromEntries(fields.map((tree, i) => {
            const key = 'bed' + i;
            if (tree.required) required.push(key);
            const path = [...address.path, key];
            return [key, publish(tree, { lists: address.lists, path }, hidden)];
          }));
          return object(properties, required);
        }
        const parameters = locations.map((location, i) => ({
          ...query('input' + i),
          in: location,
        }));
        const headers = ['ACCEPT', 'content-Type', 'Authorization'].map(name => ({
          ...query(name),
          in: 'header',
        }));
        const doc = contract({
          parameters: [...parameters, ...headers],
          requestBody: body(group(fields, { lists: [], path: [] })),
        });
        const { entries } = describeInputs(doc, operationId);
        expect(entries.filter(entry => entry.in !== 'body').map(entry => [entry.in, ...entry.path]))
          .toEqual(parameters.map(parameter => [parameter.in, parameter.name]));
        const bodyEntries = entries.filter(entry => entry.in === 'body');
        const address = ({ lists, path }: Address) => [
          ...lists.map(path => [...path, null]).flat(),
          ...path,
        ];
        const key = (place: Address) => JSON.stringify(address(place));
        const listed = new Map(bodyEntries.map(entry => [key(entry), entry]));
        for (const place of expected) {
          const steps = address(place);
          const signaled = steps.some((_, depth) =>
            listed.get(JSON.stringify(steps.slice(0, depth)))?.partial
          );
          expect(listed.has(key(place)) || signaled).toBe(true);
        }
        for (const place of omitted) expect(listed.has(key(place))).toBe(false);
      },
    ),
    { seed: 149, numRuns: 240 },
  );
});

it('lists the largest request in the pinned DigitalOcean document', () => {
  const doc = JSON.parse(
    gunzipSync(readFileSync(
      'dev_docs/research/experiments/public-apis/digitalocean/openapi.json.gz',
    )).toString('utf8'),
  );
  const { entries, complete } = describeInputs(doc, 'apps_update');
  expect(entries).toHaveLength(126);
  expect(entries[0]).toMatchObject({ in: 'path', path: ['id'], required: true, type: 'string' });
  expect(entries.find(entry => entry.in === 'body' && !entry.path.length)).toMatchObject({
    type: 'object',
    required: true,
  });
  expect(complete).toBe(false);
});
