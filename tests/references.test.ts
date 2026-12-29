import { describe, expect, it } from '@jest/globals';
import {
  type FailureCode,
  type MixedRequirement,
  offline,
  propose,
  type Publication,
  ReadError,
  type Requirement,
  type SeriesRequirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';

// A weather service writes a definition once and points to it with `$ref`. Moving a definition must not
// change what an app reads, so most of these also read a copy with every definition written out.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const to = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const object = (properties: Loose) => ({ type: 'object', properties });
const list = (items: Loose) => ({ type: 'array', items });
const map = (additionalProperties: Loose) => ({ type: 'object', additionalProperties });
const amount = { type: 'number', 'x-unit': 'mm' };
const rain = { ...amount, title: 'Rainfall' };
const hour = { type: 'integer', title: 'Hour', 'x-unit': 'h' };
const identified = (id: string, version = '1') => ({ 'x-identity': { id, version } });
const none = { type: 'null' };

const wanted = { name: 'v', label: 'Rainfall', scope: null, type: 'number', unit: 'mm' };
const named = (scope: string, holder = scope) => (
  { contexts: { [scope]: [holder] }, outputs: [{ ...wanted, scope }] }
);
const column = (name: string, label: string, unit: string) => ({ ...wanted, name, label, unit });
const rows = {
  outputs: [{
    name: 'v',
    key: 'hour',
    columns: [column('hour', 'Hour', 'h'), column('rain', 'Rainfall', 'mm')],
  }],
};
type Asked = Pick<SeriesRequirement, 'contexts' | 'outputs'>;

type Made = { schemas?: Loose; openapi?: string; get?: Loose; components?: Loose };
function publication(schema: Loose, made: Made = {}): Loose {
  const { schemas = {}, openapi = '3.1.0', get, components } = made;
  const reply = { description: 'Rain', content: { 'application/json': { schema } } };
  const operation = { operationId: 'rain', summary: 'Rain', responses: { 200: reply }, ...get };
  return {
    openapi,
    info: { title: 'W', version: '1' },
    paths: { '/rain': { get: operation } },
    components: { schemas, ...components },
  };
}
const caller = (asked: Asked): SeriesRequirement => ({
  ...{ allowedProviders: ['W'], operation: 'Rain', inputs: {}, mediaType: 'application/json' },
  ...asked,
});

function attempt(run: () => unknown) {
  try {
    return run();
  } catch (error) {
    if (error instanceof ReadError) return error.code;
    throw error;
  }
}
// Reads both ways, and requires one answer: the host has the reply, or Cladogen asks for it.
function answer(doc: Loose, body: Loose, asked: Asked = { outputs: [wanted] }) {
  const request = { operationId: 'rain', ...asked };
  const held = attempt(() =>
    session().readReply('W', doc, request, { contractVersion: '1', body }).v
  );
  const source = offline(() => doc, () => body);
  expect(attempt(() => session().read('W', source, caller(asked)).v)).toEqual(held);
  return held;
}

// Writes out each definition, and stops where one is inside itself for the fourth time.
function writtenOut(node: Loose, schemas: Loose, inside: string[] = []): Loose {
  if (Array.isArray(node)) return node.map(item => writtenOut(item, schemas, inside));
  if (!node || typeof node !== 'object') return node;
  const { $ref, ...beside } = node;
  const name: string | undefined = $ref?.split('/').pop();
  if (name === undefined) {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, writtenOut(value, schemas, inside)]),
    );
  }
  if (inside.filter(outer => outer === name).length > 2) return {};
  if (typeof schemas[name] === 'boolean') return schemas[name];
  return { ...writtenOut(schemas[name], schemas, [...inside, name]), ...beside };
}

const Day = object({ rain });
const Rows = list(object({ hour, rain }));
const hours = [{ hour: 1, rain: 13 }, { hour: 2, rain: 99 }];
const At = object({ hour });
const hoursAt = hours.map(({ hour, rain }) => ({ at: { hour }, rain }));
const others = (items: Loose) => ({ a: list(items), b: list(items), c: list(items) });
// The reply, its definitions, what the provider sends, what the app gets, and what it asks for if that
// is not an amount in no scope.
const moved: [string, Loose, Loose, Loose, unknown, Asked?][] = [
  ['a field', object({ rain: to('Rain') }), { Rain: rain }, { rain: 13 }, 13],
  ['the whole reply', to('Day'), { Day }, { rain: 13 }, 13],
  [
    'a definition that is a reference',
    object({ rain: to('A') }),
    { A: to('B'), B: rain },
    { rain: 13 },
    13,
  ],
  [
    'the number and the null in an anyOf',
    object({ rain: { title: 'Rainfall', anyOf: [to('Amount'), to('None')] } }),
    { Amount: amount, None: none },
    { rain: null },
    null,
  ],
  [
    'the ID in an anyOf',
    object({ rain: { title: 'Rainfall', anyOf: [to('Amount'), none] } }),
    { Amount: { ...amount, ...identified('rain') } },
    { rain: 13 },
    'incompatible_definition',
  ],
  // Reads that go wrong if the hidden field is missed.
  [
    'a second field with the label',
    object({ today: to('Day'), forecast: object({ rain }) }),
    { Day },
    { today: { rain: 13 }, forecast: { rain: 99 } },
    'ambiguous_match',
  ],
  [
    'a second field in a combined schema',
    object({ rain, other: { oneOf: [to('Day'), none] } }),
    { Day },
    { rain: 13, other: { rain: 99 } },
    'ambiguous_match',
  ],
  [
    'an object used twice',
    object({ today: to('Day'), yesterday: to('Day') }),
    { Day },
    { today: { rain: 13 }, yesterday: { rain: 99 } },
    'ambiguous_match',
  ],
  // Nothing that a request can name tells these two apart.
  [
    'an object used twice under one name',
    object({ north: object({ today: to('Day') }), south: object({ today: to('Day') }) }),
    { Day },
    { north: { today: { rain: 13 } }, south: { today: { rain: 99 } } },
    'ambiguous_match',
    named('today'),
  ],
  [
    'an ID used twice',
    object({ rain: to('Rain'), again: to('Rain') }),
    { Rain: { ...rain, ...identified('rain') } },
    { rain: 13, again: 99 },
    'invalid_publication',
  ],
  [
    'an ID used twice, once for each scope',
    object({ today: to('Day'), yesterday: to('Day') }),
    { Day: object({ rain: { ...rain, ...identified('rain') } }) },
    { today: { rain: 99 }, yesterday: { rain: 13 } },
    13,
    named('Yesterday', 'yesterday'),
  ],
  // However often a definition is used, the last place counts as much as the first.
  [
    'an object used under four names, and the last is wanted',
    object({ a: to('Day'), b: to('Day'), c: to('Day'), d: to('Day') }),
    { Day },
    { a: { rain: 1 }, b: { rain: 2 }, c: { rain: 3 }, d: { rain: 13 } },
    13,
    named('d'),
  ],
  // The duplicate cannot be read, but missing it would return the other amount.
  [
    'an object with a part used under four names, and the last holds a duplicate',
    object({
      ...{ a: to('Any'), b: to('Any'), c: to('Any'), d: to('Any') },
      other: object({ d: Day }),
    }),
    { Any: { ...object({}), allOf: [Day] } },
    { d: { rain: 99 }, other: { d: { rain: 13 } } },
    'ambiguous_match',
    named('d'),
  ],
  // The first two uses differ from the third, which must not be left out as one more of the same.
  [
    'an object used in two lists, and once more as a duplicate',
    object({
      ...{ a: list(object({ today: to('Day') })), b: list(object({ today: to('Day') })) },
      c: object({ at: object({ today: to('Day') }) }),
      other: Day,
    }),
    { Day },
    { a: [], b: [], c: { at: { today: { rain: 99 } } }, other: { rain: 13 } },
    'ambiguous_match',
  ],
  [
    'an object used in two maps, and once more where it can be read',
    object({
      ...{ a: map(object({ today: to('Day') })), b: map(object({ today: to('Day') })) },
      c: object({ at: object({ today: to('Day') }) }),
    }),
    { Day },
    { a: {}, b: {}, c: { at: { today: { rain: 13 } } } },
    'ambiguous_match',
  ],
  [
    'words used for two lists, and once more for what may be a single value',
    object({
      a: object({ day: object({ at: { type: 'array', allOf: [to('Words')] } }) }),
      b: object({ day: object({ at: { type: 'array', allOf: [to('Words')] } }) }),
      c: object({ day: object({ at: { allOf: [to('Words')] } }) }),
      other: Day,
    }),
    { Words: { allOf: [{ title: 'Rainfall' }] } },
    { c: { day: { at: 99 } }, other: { rain: 13 } },
    'ambiguous_match',
  ],
  [
    'words used for two lists, and once more inside text',
    object({
      a: object({ day: object({ at: { type: 'array', allOf: [to('Words')] } }) }),
      b: object({ day: object({ at: { type: 'array', allOf: [to('Words')] } }) }),
      c: object({ day: object({ at: { type: 'string', allOf: [to('Words')] } }) }),
      other: Day,
    }),
    { Words: { allOf: [{ title: 'Rainfall' }] } },
    { c: { day: { at: 'wet' } }, other: { rain: 13 } },
    'ambiguous_match',
  ],
  // A definition that holds itself.
  [
    'a station that lists stations',
    to('Station'),
    { Station: object({ rain, nearby: list(to('Station')) }) },
    { rain: 13, nearby: [{ rain: 99, nearby: [] }] },
    13,
  ],
  [
    'a station that holds a station',
    to('Station'),
    { Station: object({ rain, parent: to('Station') }) },
    { rain: 13, parent: { rain: 99 } },
    'ambiguous_match',
  ],
  [
    'a station that holds a station, and the outer one is wanted',
    object({ station: to('Station') }),
    { Station: object({ rain, parent: to('Station') }) },
    { station: { rain: 13, parent: { rain: 99 } } },
    13,
    named('station'),
  ],
  [
    'a station that holds a station, and the inner one is wanted',
    to('Station'),
    { Station: object({ rain, parent: to('Station') }) },
    { rain: 1, parent: { rain: 13, parent: { rain: 99 } } },
    'ambiguous_match',
    named('parent'),
  ],
  // Lists.
  [
    'a list or null beside one amount',
    object({ hours: { title: 'Rainfall', anyOf: [to('Hours'), to('None')] }, rain }),
    { Hours: list(amount), None: none },
    { hours: [99], rain: 13 },
    13,
  ],
  [
    'a value that may be a list beside one amount',
    object({ hours: { title: 'Rainfall', anyOf: [to('Hours'), to('Amount')] }, rain }),
    { Hours: list(amount), Amount: amount },
    { hours: 99, rain: 13 },
    'ambiguous_match',
  ],
  [
    'a list or nothing beside one amount',
    object({ hours: { title: 'Rainfall', anyOf: [list(amount), to('Nothing')] }, rain }),
    { Nothing: false },
    { hours: [99], rain: 13 },
    13,
  ],
  [
    'a list or anything beside one amount',
    object({ hours: { title: 'Rainfall', anyOf: [list(amount), to('Anything')] }, rain }),
    { Anything: true },
    { hours: 99, rain: 13 },
    'ambiguous_match',
  ],
  ['a list of rows', object({ hours: to('Rows') }), { Rows }, { hours }, hours, rows],
  ['a row', object({ hours: list(to('Row')) }), { Row: Rows.items }, { hours }, hours, rows],
  [
    'each column',
    object({ hours: list(object({ hour: to('Hour'), rain: to('Rain') })) }),
    { Hour: hour, Rain: rain },
    { hours },
    hours,
    rows,
  ],
  [
    'a list of rows used twice',
    object({ hours: to('Rows'), days: to('Rows') }),
    { Rows },
    { hours, days: hours },
    'ambiguous_match',
    rows,
  ],
  // The key is looked for only beside the other columns, so other lists can share it.
  [
    'an object with the key in four lists, and the last is wanted',
    object({ ...others(object({ at: to('At') })), hours: list(object({ at: to('At'), rain })) }),
    { At },
    { hours: hoursAt },
    hours,
    rows,
  ],
  [
    'an object with the ID of the key, in the wanted list and another',
    object({ days: list(object({ at: to('At') })), hours: list(object({ at: to('At'), rain })) }),
    { At: object({ hour: { ...hour, ...identified('hour') } }) },
    { hours: hoursAt },
    'invalid_publication',
    rows,
  ],
  [
    'a row that lists rows of its own kind',
    object({ hours: list(to('Row')) }),
    { Row: object({ hour, rain, parts: list(to('Row')) }) },
    { hours },
    hours,
    rows,
  ],
  [
    'a row that holds one of its own kind',
    object({ hours: list(to('Row')) }),
    { Row: object({ hour, rain, before: to('Row') }) },
    { hours },
    'ambiguous_match',
    rows,
  ],
];
it.each(moved)('gives the same answer for %s behind a reference as written out', (
  ...[, reply, schemas, body, expected, asked]
) => {
  expect(answer(publication(writtenOut(reply, schemas)), body, asked)).toEqual(expected);
  expect(answer(publication(reply, { schemas }), body, asked)).toEqual(expected);
});

it('follows each part of a path to a definition', () => {
  const schemas = { 'a/b~c d': { $defs: { list: [rain] } } };
  const $ref = '#/components/schemas/a~1b~0c%20d/$defs/list/0';
  expect(answer(publication(object({ rain: { $ref } }), { schemas }), { rain: 13 })).toBe(13);
});

it('follows a whole response, unless something beside the reference could change it', () => {
  const schema = object({ rain });
  const components = { responses: { Rain: { content: { 'application/json': { schema } } } } };
  const respond = (beside: Loose) =>
    publication(schema, {
      components,
      get: { responses: { 200: { $ref: '#/components/responses/Rain', ...beside } } },
    });
  expect(answer(respond({ description: 'Rain', 'x-note': 1 }), { rain: 13 })).toBe(13);
  expect(answer(respond({ headers: {} }), { rain: 13 })).toBe('invalid_publication');
});

const label = (label: string): Asked => ({ outputs: [{ ...wanted, label }] });
describe('beside a reference', () => {
  // OpenAPI 3.0 says to ignore it. From 3.1 on, it counts.
  const versions = ['3.1.0', '3.2.0', '3.0.4', undefined];
  const counts = (version?: string) => version === '3.1.0' || version === '3.2.0';
  const publish = (openapi: string | undefined, reply: Loose, schemas: Loose) => {
    const doc = publication(reply, { openapi, schemas });
    if (openapi === undefined) delete doc.openapi;
    return doc;
  };

  // What is beside the reference, the definition, and the answer from 3.1 on and before it.
  const no = 'incompatible_definition';
  const inS = named('S', 'nothing');
  const beside: [string, Loose, Loose, unknown, unknown, Asked?][] = [
    ['words that are not used', { description: 'Rain', deprecated: true }, rain, 13, 13],
    ['a title', { title: 'Rainfall' }, amount, 13, no],
    ['a title that replaces another', { title: 'Rainfall' }, { ...amount, title: 'Any' }, 13, no],
    ['a title that replaces the wanted one', { title: 'Any' }, rain, no, no],
    ['a unit', { 'x-unit': 'mm' }, { type: 'number', title: 'Rainfall' }, 13, no],
    ['another unit', { description: 'Unit: mm' }, { ...rain, 'x-unit': 'in' }, no, no],
    ['a scope', { 'x-scope': 'S' }, rain, 13, no, inS],
    ['a scope that was not asked for', { 'x-scope': 'S' }, rain, no, no],
    ['another scope', { 'x-scope': 'S' }, { ...rain, 'x-scope': 'T' }, no, no, inS],
    ['an ID', identified('a'), rain, 13, no],
    ['the same ID', identified('a'), { ...rain, ...identified('a') }, 13, no],
    ['another ID', identified('a'), { ...rain, ...identified('b') }, no, no],
    ['another meaning version', identified('a', '2'), { ...rain, ...identified('a') }, no, no],
    ['a limit', { minimum: 0 }, rain, no, no],
  ];
  it.each(beside)('reads %s by the rules of the OpenAPI version', (
    ...[, more, definition, since, before, asked]
  ) => {
    const reply = object({ rain: { ...to('Rain'), ...more } });
    const found = versions.map(version =>
      answer(publish(version, reply, { Rain: definition }), { rain: 13 }, asked)
    );
    expect(found).toEqual(versions.map(version => counts(version) ? since : before));
  });

  // Only `today` has its own title. Yesterday's amount must not be returned in its place.
  it('compares a title that is replaced, in every version', () => {
    const today = { ...to('Rain'), title: 'Rainfall today' };
    const reply = object({ today, yesterday: to('Rain') });
    const body = { today: 13, yesterday: 99 };
    for (const version of versions) {
      const doc = publish(version, reply, { Rain: rain });
      expect(answer(doc, body)).toBe('ambiguous_match');
      expect(answer(doc, body, label('Rainfall today'))).toBe(counts(version) ? 13 : no);
    }
  });

  it('compares a definition without the scope beside its reference, before 3.1', () => {
    const reply = object({ rain, other: { ...to('Rain'), 'x-scope': 'Forecast' } });
    for (const version of versions) {
      expect(answer(publish(version, reply, { Rain: rain }), { rain: 13, other: 99 }))
        .toBe(counts(version) ? 13 : 'ambiguous_match');
    }
  });

  const reader = (schemas: Loose) => {
    const client = session();
    return (schema: Loose, asked: Asked) =>
      client.readReply(
        'W',
        publication(schema, { schemas }),
        { operationId: 'rain', ...asked },
        { contractVersion: '1', body: { rain: 13, today: 13, yesterday: 99 } },
      ).v;
  };
  it('still refuses a replaced title once its field is known as something else', () => {
    const held = reader({ Rain: rain });
    const today = { ...to('Rain'), title: 'Rainfall today', ...identified('today') };
    const reply = object({ today, yesterday: to('Rain') });
    expect(held(reply, label('Rainfall today'))).toBe(13);
    expect(() => held(reply, label('Rainfall'))).toThrow(refusal('ambiguous_match'));
  });

  // The ID settles this tie, but must not teach the label that the two share.
  it('learns no label that a replaced title shares', () => {
    const held = reader({ Rain: rain });
    const known = { ...rain, ...identified('rain') };
    const aliased = { outputs: [{ ...wanted, aliases: ['Gauge catch'] }] };
    held(object({ rain: { ...known, title: 'Gauge catch' } }), aliased);
    const reply = object({ rain: known, today: { ...to('Rain'), title: 'Rainfall today' } });
    expect(held(reply, aliased)).toBe(13);
    expect(() => held(reply, label('Rainfall'))).toThrow(refusal('ambiguous_match'));
  });

  it('compares both IDs with every other field', () => {
    const other = { ...to('Rain'), ...identified('a') };
    const schemas = { Rain: { ...amount, ...identified('b') } };
    for (const version of versions) {
      for (const id of ['a', 'b']) {
        const reply = object({ rain: { ...rain, ...identified(id) }, other });
        expect(answer(publish(version, reply, schemas), { rain: 13 })).toBe('invalid_publication');
      }
    }
  });

  it('reads what is inside an object or a list whatever words are beside its reference', () => {
    const words = { title: 'Rainfall', 'x-scope': 'Forecast', 'x-unit': 'in', ...identified('a') };
    const today = object({ today: { ...to('Day'), ...words } });
    const listed = object({ hours: { ...to('Rows'), ...words } });
    for (const version of versions) {
      expect(answer(publish(version, today, { Day }), { today: { rain: 13 } })).toBe(13);
      expect(answer(publish(version, listed, { Rows }), { hours }, rows)).toEqual(hours);
    }
  });

  // From 3.1 on, both types limit the value, so it is always a list.
  it('takes a value for a list only by what counts', () => {
    const schemas = { Any: { title: 'Rainfall', type: ['array', 'number'] } };
    const reply = object({ rain, other: { ...to('Any'), type: 'array' } });
    for (const version of versions) {
      expect(answer(publish(version, reply, schemas), { rain: 13 }))
        .toBe(counts(version) ? 13 : 'ambiguous_match');
    }
  });
});

const $id = 'https://example.com/a';
const lost: [string, Loose, Loose?][] = [
  ['to another file', { $ref: 'other.yaml#/components/schemas/Rain' }, { Rain: rain }],
  ['to nothing', to('Gone')],
  ['to text', { $ref: '#/info/title' }],
  ['to a key that every object has', to('__proto__')],
  ['that is not text', { $ref: 5 }],
  ['that is badly encoded', to('%')],
  ['to a name set by an anchor', { $ref: '#rain' }, { Rain: { ...rain, $anchor: 'rain' } }],
  ['round in a circle', to('A'), { A: to('B'), B: to('A') }],
  ['beside an ID', { $id, ...to('Rain') }, { Rain: rain }],
  ['inside a schema with an ID', { $id, ...object({ snow: to('Rain') }) }, { Rain: rain }],
  [
    'inside a definition with an ID',
    to('Other'),
    { Rain: rain, Other: { $id, ...object({ snow: to('Rain') }) } },
  ],
  [
    'through a schema with an ID',
    { $ref: '#/components/schemas/Other/$defs/Rain' },
    { Other: { $id, $defs: { Rain: rain } } },
  ],
  ['that is dynamic', { $dynamicRef: '#rain' }],
  ['that is recursive', { $recursiveRef: '#' }],
  ['to a definition with a dynamic one', to('Other'), { Other: { $dynamicRef: '#rain' } }],
];
it.each(lost)('refuses every read beside a reference %s', (...[, reference, schemas]) => {
  const one = publication(object({ rain, other: reference }), { schemas });
  expect(answer(one, { rain: 13 })).toBe('invalid_publication');
  const many = publication(object({ hours: Rows, other: reference }), { schemas });
  expect(answer(many, { hours }, rows)).toBe('invalid_publication');
});

const gone = to('Gone');
const places: [string, Loose][] = [
  ['in the rows of a list', list(object({ gone }))],
  ['in a list inside a list', list(list(gone))],
  ['in a map', map(gone)],
  ['in a combined schema', { anyOf: [gone, none] }],
  ['in a condition', { if: gone }],
  ['in a definition', to('Day')],
];
it.each(places)('refuses a read if a reference %s cannot be followed', (_, other) => {
  const doc = publication(object({ rain, other }), { schemas: { Day: object({ gone }) } });
  expect(answer(doc, { rain: 13 })).toBe('invalid_publication');
});

// A host that builds its document in code can use one object in several places.
it('refuses a read if a reference works in two places and not in a third, below an ID', () => {
  const today = object({ snow: to('Snow') });
  const at = object({ today });
  const Snow = { ...amount, title: 'Snowfall' };
  const doc = publication(object({ rain, a: at, b: at, c: { $id, ...at } }), { schemas: { Snow } });
  expect(answer(doc, { rain: 13 })).toBe('invalid_publication');
});

it('ignores a reference that nothing compares', () => {
  const doc = publication({ ...object({ rain }), not: gone }, { schemas: { Unused: gone } });
  doc.paths['/other'] = { get: { operationId: 'other', responses: { 200: gone } } };
  expect(answer(doc, { rain: 13 })).toBe(13);
});

it('names the output that a reference could hide, or the whole series', () => {
  const doc = publication(object({ rain, hours: Rows, gone }));
  for (const outputs of [[wanted], rows.outputs]) {
    const check = () => session().checkOutputs('W', doc, { operationId: 'rain', outputs });
    expect(check).toThrow(
      expect.objectContaining({
        code: 'invalid_publication',
        target: { kind: 'output', name: 'v' },
      }),
    );
  }
});

const notice = { labels: ['Rainfall'], unit: 'mm' };
const hourGone = { labels: ['Hour'], unit: 'h' };
const [{ columns: [hourColumn, rainColumn] }] = rows.outputs;
const threeColumns = {
  outputs: [{
    name: 'v',
    key: 'hour',
    columns: [hourColumn, column('snow', 'Snowfall', 'mm'), rainColumn],
  }],
};
const snow = { ...amount, title: 'Snowfall' };
const forecast = { 'x-scope': 'Forecast' };
const removals: [string, FailureCode, Loose, Loose, Asked?, Loose?][] = [
  ['nothing else has the label', 'removed', { gone }, {}],
  ['the field is behind a reference', 'invalid_publication', { rain: to('Rain') }, { Rain: rain }],
  ['another field has the label', 'invalid_publication', { rain, gone }, {}],
  ['a column is behind a reference', 'invalid_publication', { hours: to('Rows') }, { Rows }, rows],
  ['a column is gone', 'removed', { hours: list(At), gone }, {}, rows],
  ['the key is gone', 'removed', { hours: list(object({ rain })), gone }, {}, rows, hourGone],
  [
    'a column is gone and the one before it is not',
    'removed',
    { hours: list(object({ hour, snow })), gone },
    {},
    threeColumns,
  ],
  [
    'a column is gone and the one before it has another scope',
    'removed',
    { hours: list(object({ hour, snow: { ...snow, ...forecast } })), gone },
    {},
    threeColumns,
  ],
  [
    'the key is gone and a column is in two lists',
    'removed',
    { hours: list(object({ rain })), days: list(object({ rain })), gone },
    {},
    rows,
    hourGone,
  ],
  [
    'the key is gone from one list and still in another',
    'invalid_publication',
    { hours: list(object({ rain })), days: list(object({ hour })), gone },
    {},
    rows,
    hourGone,
  ],
  ['the key is still there', 'invalid_publication', { hours: Rows, gone }, {}, rows, hourGone],
];
it.each(removals)('answers a removal notice when %s as %s', (
  ...[, code, properties, schemas, asked, removed = notice]
) => {
  const get = { 'x-removed': [removed] };
  expect(answer(publication(object(properties), { schemas, get }), { rain: 13 }, asked)).toBe(code);
});

it('refuses a series if the whole reply is behind a reference, whatever a notice says', () => {
  const get = { 'x-removed': [hourGone] };
  const reply = { ...gone, ...forecast, title: 'Rainfall' };
  expect(answer(publication(reply, { get }), { hours }, rows)).toBe('invalid_publication');
});

// Written out to the end of its shortest loops, this reply would have more than 10^30 fields.
it('answers a reply whose definitions all lead to each other', () => {
  const names = Array.from({ length: 25 }, (_, i) => `D${i}`);
  const all = Object.fromEntries(names.map(name => [name, to(name)]));
  const schemas = Object.fromEntries(names.map(name => [name, object({ ...all, other: rain })]));
  const reply = object({ rain: { ...rain, title: 'Total' }, first: to('D0') });
  expect(answer(publication(reply, { schemas }), { rain: 13 }, label('Total'))).toBe(13);
  expect(answer(publication(reply, { schemas }), { rain: 13 })).toBe('ambiguous_match');
});

it('goes through a reply once for all the outputs of a read, and again for the next read', () => {
  const doc = publication(object({ rain: to('Rain'), snow: to('Snow') }));
  const { schemas } = doc.components;
  let looks = 0;
  Object.defineProperty(schemas, 'Rain', { get: () => (looks++, rain) });
  schemas.Snow = { ...amount, title: 'Snowfall' };
  const count = (run: () => unknown) => {
    looks = 0;
    run();
    return looks;
  };
  const outputs = [wanted, { ...wanted, name: 'snow', label: 'Snowfall' }];
  const both = caller({ outputs }) as Requirement & MixedRequirement;
  const published: Publication = doc;
  const binding = propose(both, published, new Map());
  const client = session();
  const body = { rain: 13, snow: 4 };
  const held = () =>
    client.readReply('W', doc, { operationId: 'rain', outputs }, { contractVersion: '1', body });
  expect(count(held)).toBe(1);
  expect(count(() => propose(both, published, new Map()))).toBe(1);
  expect(count(() => validate(both, published, new Map(), binding))).toBe(1);

  // The host changes its document in place, so nothing may be kept from the read before.
  schemas.Snow.title = 'Gusts';
  expect(held).toThrow(refusal('no_match', 'snow'));
});
