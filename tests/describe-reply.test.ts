import { expect, it } from '@jest/globals';
import fc from 'fast-check';
import {
  describeReply,
  type HeldSeriesRequirement,
  ReadError,
  type ReplyEntry,
  session,
} from '../src';

const operationId = 'getStationReport';
const name = 'Weather';
const info = { title: name, version: '1' };
const object = (properties: object) => ({ type: 'object', properties });
const list = (items: unknown) => ({ type: 'array', items });
const ref = ($ref: string) => ({ $ref: '#/components/schemas/' + $ref });
const number = { type: 'integer', title: 'Rainfall', 'x-unit': 'mm' };
const nil = { type: 'null' };

function contract(schema: unknown, schemas: object = {}) {
  const operation = {
    operationId,
    responses: {
      '200': { content: { 'application/json': { schema } } },
    },
  };
  return {
    openapi: '3.1.0',
    info,
    paths: { '/weather': { post: operation } },
    components: { schemas },
  };
}

it('lists the station example level by level and preserves the publisher’s list metadata', () => {
  const doc = contract(object({
    station: { type: 'string', title: 'Station name' },
    days: {
      ...list(object({
        date: { type: 'string', format: 'date', title: 'Day' },
        gust: { type: ['number', 'null'], title: 'Wind gust', 'x-unit': 'km/h' },
      })),
      title: 'Daily readings',
      'x-row-key': 'date',
    },
  }));
  expect(describeReply(doc, operationId)).toStrictEqual({
    complete: true,
    entries: [
      { lists: [], path: [], type: 'object', extra: {} },
      {
        lists: [],
        path: ['station'],
        type: 'string',
        label: 'Station name',
        canRead: false,
        extra: {},
      },
      {
        lists: [],
        path: ['days'],
        type: 'list',
        label: 'Daily readings',
        extra: { 'x-row-key': 'date' },
      },
      { lists: [['days']], path: [], type: 'object', extra: {} },
      {
        lists: [['days']],
        path: ['date'],
        type: 'string',
        format: 'date',
        label: 'Day',
        canRead: false,
        extra: {},
      },
      {
        lists: [['days']],
        path: ['gust'],
        type: 'number',
        nullable: true,
        label: 'Wind gust',
        scope: null,
        unit: 'km/h',
        canRead: true,
        extra: { 'x-unit': 'km/h' },
      },
    ],
  });
});

it('uses nearest wording and extension values across references and a nullable alternative', () => {
  const doc = contract(
    object({
      rain: { ...ref('rain'), title: 'Last hour', 'x-source': null },
      state: ref('state'),
      amount: { ...ref('amount'), 'x-unit': 'mm', 'x-scope': 'observed' },
      known: { type: 'object', additionalProperties: false, title: 'Known empty' },
      nullValue: nil,
    }),
    {
      rain: {
        description: 'Rain in this station',
        anyOf: [nil, ref('reading')],
        'x-source': 'station',
      },
      reading: {
        type: 'integer',
        title: 'Rainfall',
        description: 'Unit: mm',
        'x-id': { scheme: [1] },
      },
      state: { type: 'string', title: 'State', const: 'ready', 'x-scope': 'observed' },
      amount: { ...number, 'x-unit': 'cm', 'x-scope': 'forecast' },
    },
  );
  const result = describeReply(doc, operationId);
  expect(result.complete).toBe(true);
  expect(result.entries.slice(1)).toStrictEqual([
    {
      lists: [],
      path: ['rain'],
      type: 'integer',
      nullable: true,
      label: 'Last hour',
      description: 'Rain in this station',
      scope: null,
      unit: 'mm',
      canRead: false,
      extra: { 'x-source': null, 'x-id': { scheme: [1] } },
    },
    {
      lists: [],
      path: ['state'],
      type: 'string',
      label: 'State',
      scope: 'observed',
      values: ['ready'],
      canRead: true,
      extra: { 'x-scope': 'observed' },
    },
    {
      lists: [],
      path: ['amount'],
      type: 'integer',
      label: 'Rainfall',
      canRead: false,
      extra: { 'x-unit': 'mm', 'x-scope': 'observed' },
    },
    { lists: [], path: ['known'], type: 'object', label: 'Known empty', extra: {} },
    { lists: [], path: ['nullValue'], type: 'null', nullable: true, canRead: false, extra: {} },
  ]);
});

it('opens a type-less object and lists only locally declared fields next to combinations and maps', () => {
  const doc = contract({
    properties: {
      rain: { ...number, allOf: [{ minimum: 0 }] },
      wet: { type: 'boolean', title: 'Wet', oneOf: [{ const: true }, { const: false }] },
      report: { ...object({ rain: { ...number, title: 'Daily rain' } }), if: {}, then: {} },
      recent: { ...number, title: 'Recent rain', anyOf: [number, { type: 'string' }] },
    },
    patternProperties: { '^other': number },
    additionalProperties: number,
  });
  const { complete, entries } = describeReply(doc, operationId);
  expect(complete).toBe(false);
  // With no type, the contract also allows null.
  expect(entries.slice(0, 2)).toMatchObject([{ nullable: true }, { nullable: true }]);
  expect(entries.map(({ path, type }) => [path, type])).toEqual([
    [[], 'object'],
    [['rain'], 'integer'],
    [['wet'], 'boolean'],
    [['report'], 'object'],
    [['recent'], 'integer'],
    [['report', 'rain'], 'integer'],
  ]);
  for (const additionalProperties of [undefined, true, false]) {
    expect(
      describeReply(contract({ ...object({ rain: number }), additionalProperties }), operationId)
        .complete,
    ).toBe(true);
  }
});

it.each([
  ['patternProperties', { '^other': number }],
  ['additionalProperties', number],
  ['unevaluatedProperties', number],
  ['dependentSchemas', { rain: object({ wet: number }) }],
  ['not', object({ wet: number })],
  ['allOf', [object({ wet: number })]],
  ['items', number],
  ['enum', [null]],
])('is incomplete if it leaves out %s around a nullable alternative', (key, left) => {
  const nullable = { title: 'Report', anyOf: [nil, object({ rain: number })] };
  const paths = [[], ['rain']];
  const whole = describeReply(contract(nullable), operationId);
  expect(whole.complete).toBe(true);
  const partial = describeReply(contract({ ...nullable, [key]: left }), operationId);
  expect(partial.complete).toBe(false);
  for (const { entries } of [whole, partial]) expect(entries.map(e => e.path)).toEqual(paths);
});

it.each(['items', 'prefixItems'])('is incomplete if fields without a type hide %s', key => {
  const left = key === 'items' ? object({ wet: number }) : [object({ wet: number })];
  const fields = { properties: { rain: number }, [key]: left };
  const described = describeReply(contract(fields), operationId);
  expect(described.entries.map(entry => entry.path)).toEqual([[], ['rain']]);
  expect(described.complete).toBe(false);
  // An object has no items, so nothing is left out.
  expect(describeReply(contract({ ...fields, type: 'object' }), operationId).complete).toBe(true);
});

it.each([
  ['a list and a constant', { enum: ['ready', 'busy'], const: 'ready' }, ['ready'], true],
  ['a list that is not all text', { enum: ['ready', 1] }, ['ready'], true],
  ['no value that is text', { enum: [1] }, undefined, false],
  ['a constant outside its list', { enum: ['busy'], const: 'ready' }, undefined, false],
])('gives the values that text can hold for %s', (_, declared, values, complete) => {
  const state = { type: 'string', title: 'State', ...declared };
  const described = describeReply(contract(object({ state })), operationId);
  expect(described.complete).toBe(complete);
  expect(described.entries[1]).toEqual({
    lists: [],
    path: ['state'],
    type: 'string',
    label: 'State',
    ...(values && { values, scope: null }),
    canRead: false,
    extra: {},
  });
});

it('opens a nullable alternative whose null is written as a list of types', () => {
  const state = {
    title: 'State',
    anyOf: [{ type: ['null'] }, { type: 'string', enum: ['ready'] }],
  };
  const described = describeReply(contract(object({ state })), operationId);
  expect(described.complete).toBe(true);
  expect(described.entries[1]).toMatchObject({
    type: 'string',
    nullable: true,
    values: ['ready'],
    canRead: false,
  });
});

it('shares one copy of the values of a definition', () => {
  const state = { type: ['string', 'null'], enum: ['a', null, 'b'] };
  const doc = contract(object({ now: ref('state'), later: ref('state') }), { state });
  const [, now, later] = describeReply(doc, operationId).entries;
  expect(now.values).toEqual(['a', 'b']);
  expect(later.values).toBe(now.values);
  now.values?.push('c');
  expect(state.enum).toEqual(['a', null, 'b']);
  expect(describeReply(doc, operationId).entries[1].values).toEqual(['a', 'b']);
});

it('copies the value of an extension key', () => {
  const identity = { id: 'rain', version: '1', notes: [{ by: 'station' }] };
  const doc = contract(object({ rain: { ...number, 'x-identity': identity } }));
  const before = JSON.stringify(doc);
  const extra = describeReply(doc, operationId).entries[1].extra;
  expect(extra).toMatchObject({ 'x-identity': identity });
  const copied = extra['x-identity'] as typeof identity;
  copied.id = 'other';
  copied.notes[0].by = 'app';
  expect(JSON.stringify(doc)).toBe(before);
});

it('keeps nullability on paths through objects and resets it at list rows', () => {
  const doc = contract(object({
    report: {
      anyOf: [
        nil,
        object({
          rain: number,
          days: list(object({ wet: { type: 'boolean' }, detail: list(object({ rain: number })) })),
        }),
      ],
    },
    another: { ...object({ count: { ...number, title: 'Count' } }), type: ['object', 'null'] },
    legacy: { type: 'number', nullable: true, title: 'Legacy' },
    maybe: { anyOf: [nil, nil, { type: 'string', enum: ['a', 'b'] }] },
    samples: list(number),
    rows: list({
      ...object({ rain: number, report: object({ wet: nil }) }),
      type: ['object', 'null'],
    }),
  }));
  const entries = describeReply(doc, operationId).entries;
  const at = (lists: string[][], path: string[]) =>
    entries.find(entry =>
      JSON.stringify([entry.lists, entry.path]) === JSON.stringify([lists, path])
    );
  expect(at([], ['report', 'rain'])).toMatchObject({ nullable: true, canRead: true });
  expect(at([], ['another', 'count'])).toMatchObject({ nullable: true, canRead: true });
  // OpenAPI 3.0's keyword declares nothing, and a reply that sends null is refused.
  expect(at([], ['legacy'])?.nullable).toBeUndefined();
  expect(at([['rows']], [])).toMatchObject({ type: 'object', nullable: true });
  expect(at([['rows']], ['rain'])).toMatchObject({ type: 'integer' });
  expect(at([['rows']], ['rain'])?.nullable).toBeUndefined();
  expect(at([['rows']], ['report'])?.nullable).toBeUndefined();
  expect(at([], ['maybe'])).toMatchObject({
    nullable: true,
    values: ['a', 'b'],
    scope: null,
    canRead: false,
  });
  expect(at([], ['report', 'days'])?.nullable).toBe(true);
  expect(at([['report', 'days']], [])?.nullable).toBeUndefined();
  expect(at([['report', 'days']], ['wet'])?.nullable).toBeUndefined();
  expect(at([['report', 'days'], ['detail']], ['rain'])).toMatchObject({
    type: 'integer',
    canRead: false,
  });
  expect(at([['samples']], [])?.canRead).toBe(false);
});

it.each([
  ['broken reference', ref('missing')],
  ['reference loop', ref('loop')],
  ['dynamic reference', { $dynamicRef: '#region' }],
  ['map', { type: 'object', additionalProperties: number }],
  ['allOf alone', { allOf: [number] }],
  ['oneOf alone', { oneOf: [number, nil] }],
  ['if alone', { if: number, then: number }],
  ['wide anyOf', { anyOf: [number, { type: 'string' }, nil] }],
  ['wide type', { type: ['number', 'integer'] }],
  ['empty type array', { type: [] }],
  ['empty properties', object({})],
  ['missing properties', { type: 'object' }],
  ['empty schema', {}],
  ['boolean schema', false],
  ['unrecognized type', { type: 'date' }],
])('gives one unknown entry for %s', (_case, schema) => {
  const doc = contract(schema, { loop: ref('loop') });
  expect(describeReply(doc, operationId)).toStrictEqual({
    complete: false,
    entries: [{ lists: [], path: [], type: 'unknown', canRead: false, extra: {} }],
  });
});

it.each([
  ['prefixItems', { ...list(number), prefixItems: [nil] }],
  ['tuple items', list([number, nil])],
  ['unconstrained items', { type: 'array' }],
  ['boolean items', list(false)],
])('lists the list and gives its rows one unknown entry for %s', (_case, schema) => {
  expect(describeReply(contract(schema), operationId)).toStrictEqual({
    complete: false,
    entries: [
      { lists: [], path: [], type: 'list', extra: {} },
      { lists: [[]], path: [], type: 'unknown', extra: {}, canRead: false },
    ],
  });
});

it('visits every use of a shared definition and stops only recursive paths', () => {
  const doc = contract(
    object({ a: ref('row'), b: ref('row'), c: ref('row'), d: ref('row'), chain: ref('chain') }),
    { row: object({ day: { type: 'string' } }), chain: object({ next: ref('chain') }) },
  );
  const { entries, complete } = describeReply(doc, operationId);
  expect(complete).toBe(false);
  expect(entries.slice(6).map(({ path, type }) => [path, type])).toStrictEqual([
    [['a', 'day'], 'string'],
    [['b', 'day'], 'string'],
    [['c', 'day'], 'string'],
    [['d', 'day'], 'string'],
    [['chain', 'next'], 'unknown'],
  ]);
});

const ask: HeldSeriesRequirement = {
  operationId,
  outputs: [{ name: 'rain', label: 'Rainfall', scope: null, type: 'number', unit: 'mm' }],
};

it.each([
  ['no rival', { type: 'boolean' }, true],
  ['a rival', number, false],
  ['a broken ref', ref('missing'), false],
])('handles %s past the inventory cutoff', (_case, late, canRead) => {
  const schemas = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
    'level' + i,
    i
      ? object({ left: ref('level' + (i - 1)), right: ref('level' + (i - 1)) })
      : object({ leaf: late }),
  ]));
  const doc = contract(object({ rain: number, tree: ref('level19') }), schemas);
  const result = describeReply(doc, operationId);
  expect(result.complete).toBe(false);
  expect(result.entries).toHaveLength(10_000);
  expect(result.entries[1]).toMatchObject({ path: ['rain'], canRead });
  const check = () => session().checkOutputs(name, doc, ask);
  if (canRead) expect(check).not.toThrow();
  else expect(check).toThrow(ReadError);
});

it('reads the fields of a shared definition a few times, however many places use it', () => {
  let reads = 0;
  const fields = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => ['day' + i, { type: 'boolean' }]),
  );
  const properties = new Proxy(fields, {
    ownKeys(target) {
      reads++;
      return Reflect.ownKeys(target);
    },
  });
  const places = Array.from({ length: 200 }, (_, i) => ['week' + i, ref('Week')]);
  const doc = contract(object(Object.fromEntries(places)), { Week: object(properties) });
  expect(describeReply(doc, operationId).entries).toHaveLength(10_000);
  expect(reads).toBeLessThan(10);
});

it('is complete for a reply of exactly 10,000 places', () => {
  const fields = Object.fromEntries(
    Array.from({ length: 9999 }, (_, i) => ['p' + i, { type: 'boolean' }]),
  );
  const doc = contract(object(fields));
  expect(describeReply(doc, operationId)).toMatchObject({ complete: true });
  expect(describeReply(doc, operationId).entries).toHaveLength(10_000);
});

it('shares operation and response refusals with checkOutputs', () => {
  const doc = contract(object({ rain: number }));
  const operation = doc.paths['/weather'].post;
  const cases = [
    { ...doc, info: { ...info, version: '' } },
    { ...doc, paths: {} },
    { ...doc, paths: { ...doc.paths, '/duplicate': { delete: operation } } },
    { ...doc, 'x-removed': [{ labels: [], operationIds: [operationId] }] },
    { ...doc, paths: {}, 'x-removed': [{ labels: [], operationIds: [operationId] }] },
    { ...doc, paths: { '/weather': { post: { ...operation, responses: {} } } } },
    {
      ...doc,
      paths: { '/weather': { post: { ...operation, responses: { '200': ref('missing') } } } },
    },
  ];
  for (const invalid of cases) {
    let failure: ReadError;
    try {
      session().checkOutputs(name, invalid, ask);
      throw Error('expected checkOutputs to refuse');
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      failure = error;
    }
    expect(() => describeReply(invalid, operationId)).toThrow(ReadError);
    try {
      describeReply(invalid, operationId);
    } catch (error) {
      expect(error).toMatchObject({ code: failure.code, stage: failure.stage, dispatched: false });
    }
  }
});

function request(entry: ReplyEntry): HeldSeriesRequirement | undefined {
  const { path, lists, label, scope, unit, values, type } = entry;
  if (!path.length || lists.length > 1 || label === undefined || scope === undefined) return;
  const output = type === 'string' && values?.length && unit === undefined
    ? { name: 'sample', label, scope, type: 'string', values }
    : (type === 'integer' || type === 'number') && unit !== undefined
    ? { name: 'sample', label, scope, type: 'number', unit }
    : undefined;
  if (!output) return;
  return {
    operationId,
    outputs: lists.length ? [{ name: 'rows', key: null, columns: [output] }] : [output],
  };
}

it('agrees with cold checks and reads in both directions on generated contracts', () => {
  const field = fc.record({
    label: fc.constantFrom('Rain', ' rain ', 'Sun', 'Sky', undefined),
    scope: fc.constantFrom('now', 'later', undefined),
    unit: fc.constantFrom('mm', 'cm', undefined),
    kind: fc.constantFrom('integer', 'number', 'listed', 'string', 'boolean'),
    place: fc.constantFrom('direct', 'report', 'rows', 'nested'),
    form: fc.constantFrom('inline', 'ref', 'nullable', 'combined'),
  });
  fc.assert(
    fc.property(fc.array(field, { minLength: 1, maxLength: 25 }), fc.boolean(), (fields, old) => {
      const direct: Record<string, unknown> = {};
      const report: Record<string, unknown> = {};
      const rows: Record<string, unknown> = {};
      const nested: Record<string, unknown> = {};
      const definitions: Record<string, unknown> = {};
      const samples: Record<string, unknown> = {};
      const body = {
        direct: {} as Record<string, unknown>,
        report: {} as Record<string, unknown>,
        rows: {} as Record<string, unknown>,
        nested: {} as Record<string, unknown>,
      };
      fields.forEach(({ label, scope, unit, kind, place, form }, i) => {
        const key = 'v' + i;
        const declarations = { title: label, 'x-scope': scope, 'x-unit': unit };
        const value = kind === 'listed' || kind === 'string' ? key : kind === 'boolean' ? true : i;
        let schema: object = {
          ...declarations,
          ...(kind === 'listed' ? { type: 'string', enum: [key, 'common'] } : { type: kind }),
        };
        if (form === 'nullable') schema = { ...declarations, anyOf: [nil, schema] };
        if (form === 'combined') schema = { ...schema, oneOf: [{ title: 'Sky' }, {}] };
        if (form === 'ref') {
          definitions[key] = schema;
          schema = { ...ref(key), ...(i % 2 ? { title: 'Sample' } : {}) };
        }
        ({ direct, report, rows, nested })[place][key] = schema;
        samples[key] = value;
        body[place][key] = value;
      });
      const doc = contract(
        object({
          ...direct,
          report: { ...object(report), type: ['null', 'object'] },
          rows: list(object({ ...rows, nested: list(object(nested)) })),
        }),
        definitions,
      );
      if (old) doc.openapi = '3.0.3';
      for (const entry of describeReply(doc, operationId).entries) {
        if (entry.canRead === undefined) continue;
        const wanted = request(entry);
        let found = false;
        if (wanted) {
          const client = session();
          let accepted = false;
          try {
            client.checkOutputs(name, doc, wanted);
            accepted = true;
          } catch (error) {
            if (!(error instanceof ReadError)) throw error;
          }
          if (accepted) {
            const result = client.readReply(name, doc, wanted, {
              contractVersion: info.version,
              body: {
                ...body.direct,
                report: body.report,
                rows: [{ ...body.rows, nested: [body.nested] }],
              },
            });
            const expected = samples[entry.path.at(-1)!];
            found = JSON.stringify(result) === JSON.stringify(
              entry.lists.length ? { rows: [{ sample: expected }] } : { sample: expected },
            );
          }
        }
        expect(entry.canRead).toBe(found);
      }
    }),
    { seed: 141, numRuns: 250 },
  );
});
