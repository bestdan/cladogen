import { describe, expect, it } from '@jest/globals';
import {
  type HeldSeriesRequirement,
  offline,
  ReadError,
  type SeriesRequirement,
  session,
} from '../src';

// A weather service writes a parameter or a whole path once and points to it with `$ref`. As with a reply,
// the app must get what it would get if each one were written out.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const to = (kind: string, name: string, beside: Loose = {}) => (
  { $ref: `#/components/${kind}/${name}`, ...beside }
);
const path = (name: string, beside?: Loose) => to('pathItems', name, beside);
const parameter = (name: string, beside?: Loose) => to('parameters', name, beside);
const identified = (id: string) => ({ 'x-identity': { id, version: '1' } });

const rain = { type: 'number', title: 'Rainfall', 'x-unit': 'mm' };
const hour = { type: 'integer', title: 'Hour', 'x-unit': 'h' };
const depth = { ...rain, title: 'Hourly rainfall' };
const object = (properties: Loose) => ({ type: 'object', properties });
const schema = object({ rain, hours: { type: 'array', items: object({ hour, depth }) } });
const body = { rain: 13, hours: [{ hour: 1, depth: 2 }, { hour: 2, depth: 3 }] };
const responses = { 200: { description: 'Rain', content: { 'application/json': { schema } } } };
const get = { operationId: 'rain', summary: 'Rain', responses };

function publication(paths: Loose, components: Loose = {}, openapi?: string): Loose {
  const info = { title: 'W', version: '1' };
  return { ...(openapi && { openapi }), info, paths, components };
}
const column = (name: string, label: string, unit: string) => (
  { name, label, scope: null, type: 'number', unit }
);
const value = [column('v', 'Rainfall', 'mm')];
const list = [{
  name: 'v',
  key: 'hour',
  columns: [column('hour', 'Hour', 'h'), column('depth', 'Hourly rainfall', 'mm')],
}];
type Outputs = HeldSeriesRequirement['outputs'];
const station = { station: { label: 'Station', type: 'string', value: 'S17' } };

function attempt(run: () => Loose) {
  try {
    return run();
  } catch (error) {
    if (error instanceof ReadError) return error.code;
    throw error;
  }
}
// Cladogen makes the call. Returns the output and the request, or a code.
function ask(doc: Loose, inputs: SeriesRequirement['inputs'] = {}, outputs: Outputs = value) {
  let sent: Loose;
  const source = offline(() => doc, request => (sent = request, body));
  const caller: SeriesRequirement = {
    ...{ allowedProviders: ['W'], operation: 'Rain', mediaType: 'application/json' },
    ...{ inputs, outputs },
  };
  return attempt(() => {
    const { v } = session().read('W', source, caller);
    return { v, path: sent.path, query: sent.query };
  });
}
// The host has made the call.
function hold(doc: Loose, outputs: Outputs = value) {
  const reply = { contractVersion: '1', body };
  return attempt(() => session().readReply('W', doc, { operationId: 'rain', outputs }, reply).v);
}

const rainPath = { get };
const second = { ...get, operationId: 'second' };
const other = { operationId: 'other', summary: 'Other' };
// The paths, the shared ones, and the answer when Cladogen makes the call and when the host does.
const moved: [string, Loose, Loose, unknown, unknown][] = [
  ['the wanted path', { '/rain': path('Rain') }, { Rain: rainPath }, 13, 13],
  [
    'the wanted path, with words beside it',
    { '/rain': path('Rain', { summary: 'Rain', description: 'Rain', 'x-note': 1 }) },
    { Rain: rainPath },
    13,
    13,
  ],
  [
    'the wanted path, through another reference',
    { '/rain': path('A') },
    { A: path('Rain'), Rain: rainPath },
    13,
    13,
  ],
  // The host names the operation that it called, so another with its label does not matter to it.
  [
    'a second operation with the label',
    { '/rain': rainPath, '/second': path('Second') },
    { Second: { get: second } },
    'ambiguous_match',
    13,
  ],
  [
    'a POST with the label',
    { '/rain': rainPath, '/second': path('Second') },
    { Second: { post: second } },
    'ambiguous_match',
    13,
  ],
  [
    'an operation with the operation ID',
    { '/rain': rainPath, '/second': path('Second') },
    { Second: { get: { ...other, operationId: 'rain' } } },
    'invalid_publication',
    'invalid_publication',
  ],
  [
    'an operation with the ID',
    { '/rain': { get: { ...get, ...identified('r') } }, '/second': path('Second') },
    { Second: { get: { ...other, ...identified('r') } } },
    'invalid_publication',
    'invalid_publication',
  ],
  [
    'the wanted path, used twice',
    { '/rain': path('Rain'), '/again': path('Rain') },
    { Rain: rainPath },
    'invalid_publication',
    'invalid_publication',
  ],
  [
    'the wanted path, which lists parameters',
    { '/rain': path('Rain') },
    { Rain: { ...rainPath, parameters: [{ name: 'zone', in: 'query' }] } },
    'incompatible_definition',
    13,
  ],
  [
    'a path that nobody asked for',
    { '/rain': rainPath, '/other': path('Other') },
    { Other: { get: other } },
    13,
    13,
  ],
];
function writtenOut(item: Loose, shared: Loose): Loose {
  const { $ref, ...beside } = item;
  return $ref ? { ...writtenOut(shared[$ref.split('/').pop()], shared), ...beside } : item;
}
it.each(moved)('gives the same answer for %s behind a reference as written out', (
  ...[, paths, pathItems, asked, held]
) => {
  const inPlace = Object.fromEntries(
    Object.entries(paths).map(([route, item]) => [route, writtenOut(item, pathItems)]),
  );
  for (const doc of [publication(inPlace), publication(paths, { pathItems })]) {
    const answer = ask(doc);
    expect(answer.v ?? answer).toBe(asked);
    expect(hold(doc)).toBe(held);
    const rows = ask(doc, {}, list);
    expect(rows.v ?? rows).toEqual(asked === 13 ? body.hours : asked);
    expect(hold(doc, list)).toEqual(held === 13 ? body.hours : held);
  }
});

// OpenAPI allows keys such as `x-notes` among the paths. A caller can request none of them.
it.each<[string, Loose]>([
  ['a reference that cannot be followed', { $ref: 'notes.yaml' }],
  ['an operation with the label and the operation ID', rainPath],
])('ignores a key that is not a path and holds %s', (_, note) => {
  const doc = publication({ '/rain': rainPath, 'x-notes': note });
  expect(ask(doc).v).toBe(13);
  expect(hold(doc)).toBe(13);
  expect(ask(publication({ 'x-notes': rainPath }))).toBe('no_match');
});

it('follows a path to another path, which is then two operations', () => {
  const doc = publication({ '/rain': rainPath, '/again': { $ref: '#/paths/~1rain' } });
  expect(ask(doc)).toBe('invalid_publication');
  expect(hold(doc)).toBe('invalid_publication');
});

const lost: [string, Loose][] = [
  ['to another file', { $ref: 'other.yaml#/Snow' }],
  ['to nothing', path('Gone')],
  ['to itself', { $ref: '#/paths/~1other' }],
  ['through one that leads to nothing', path('Lost')],
  ['with an operation beside it', path('Snow', { post: {} })],
  ['with parameters beside it', path('Snow', { parameters: [] })],
  ['to a path that has an operation beside its own reference', path('Beside')],
  // OpenAPI has no such reference.
  ['in place of an operation', { get: path('Snow') }],
  ['in place of an additional operation', { additionalOperations: { COPY: path('Snow') } }],
];
const pathItems = {
  Snow: { get: other },
  Lost: path('Gone'),
  Beside: path('Snow', { post: {} }),
};
it.each(lost)('refuses every read of a document that has a path reference %s', (_, item) => {
  const doc = publication({ '/rain': rainPath, '/other': item }, { pathItems });
  for (const outputs of [value, list]) {
    expect(ask(doc, {}, outputs)).toBe('invalid_publication');
    expect(hold(doc, outputs)).toBe('invalid_publication');
    const check = () => session().checkOutputs('W', doc, { operationId: 'rain', outputs });
    expect(check).toThrow(expect.objectContaining({ target: { kind: 'operation' } }));
  }
});

it('reports a removal beside a path that cannot be followed only if the operation is what is gone', () => {
  const gone = { '/other': path('Gone') };
  const operation = publication(gone);
  operation['x-removed'] = [{ labels: ['Rain'], operationIds: ['rain'] }];
  expect(ask(operation)).toBe('removed');
  expect(hold(operation)).toBe('removed');

  const removed = [{ labels: ['Gusts'], unit: 'mm' }];
  const output = publication({ ...gone, '/rain': { get: { ...get, 'x-removed': removed } } });
  const gusts = [column('v', 'Gusts', 'mm')];
  expect(ask(output, {}, gusts)).toBe('invalid_publication');
  expect(hold(output, gusts)).toBe('invalid_publication');
});

it('follows a path again for each read, because a host can change its document in place', () => {
  const shared: Loose = { Other: { get: other } };
  const doc = publication({ '/rain': rainPath, '/other': path('Other') }, { pathItems: shared });
  const client = session();
  const wanted = { operationId: 'rain', outputs: value };
  client.checkOutputs('W', doc, wanted);
  shared.Other = { get: { ...other, operationId: 'rain' } };
  expect(() => client.checkOutputs('W', doc, wanted)).toThrow('duplicate operation ID');
});

const text = { type: 'string' };
const gauge = { name: 'gauge', in: 'query', required: true, schema: text };
const Station = { ...gauge, description: 'Station' };
const Zone = { name: 'zone', in: 'query', description: 'Zone', schema: text };
const parameters = {
  ...{ Station, Zone, Gauge: gauge, Again: parameter('Station') },
  Rival: { ...Zone, description: 'Station' },
  Need: { ...Zone, required: true },
  Code: { ...Station, name: 'code', in: 'path' },
  Identified: { ...Zone, ...identified('a') },
  Lost: parameter('Gone'),
  Beside: parameter('Station', { required: false }),
};
const schemas = { Text: text, Same: to('schemas', 'Text'), Date: { ...text, format: 'date' } };
const taking = (openapi: string | undefined, route: string, ...listed: Loose[]) =>
  publication(
    { [route]: { get: { ...get, parameters: listed } } },
    { parameters, schemas },
    openapi,
  );
const no = 'incompatible_definition';
const invalid = 'invalid_publication';

const listed: [string, Loose[], unknown][] = [
  ['the wanted one', [parameter('Station')], 13],
  ['the wanted one, through another reference', [parameter('Again')], 13],
  ['the wanted one, twice', [parameter('Station'), parameter('Station')], invalid],
  ['another with its label', [parameter('Station'), parameter('Rival')], 'ambiguous_match'],
  ['another that is required', [parameter('Station'), parameter('Need')], no],
  ['another that is optional', [parameter('Station'), parameter('Zone')], 13],
  ['its schema', [{ ...Station, schema: to('schemas', 'Text') }], 13],
  ['its schema, through another reference', [{ ...Station, schema: to('schemas', 'Same') }], 13],
  ['a schema of another format', [{ ...Station, schema: to('schemas', 'Date') }], no],
];
it.each(listed)('reads the parameters with %s behind a reference', (_, given, expected) => {
  const answer = ask(taking('3.1.0', '/rain', ...given), station);
  // Only the wanted parameter is sent.
  const sent = { v: 13, path: '/rain', query: { gauge: 'S17' } };
  expect(answer).toEqual(expected === 13 ? sent : expected);
});

it('fills a path parameter behind a reference', () => {
  expect(ask(taking('3.1.0', '/rain/{code}', parameter('Code')), station))
    .toEqual({ v: 13, path: '/rain/S17', query: {} });
});

const unreadable: [string, Loose][] = [
  ['to another file', { $ref: 'other.yaml#/Station' }],
  ['to nothing', parameter('Gone')],
  ['through one that leads to nothing', parameter('Lost')],
  ['to one with `required` beside its own reference', parameter('Beside')],
  ...Object.entries({ name: 'gauge', in: 'query', required: true, schema: text }).map((
    [key, beside],
  ): [string, Loose] => [`with \`${key}\` beside it`, parameter('Station', { [key]: beside })]),
];
it.each(unreadable)(
  'refuses every read of an operation with a parameter reference %s',
  (_, given) => {
    expect(ask(taking('3.1.0', '/rain', given), station)).toBe(invalid);
    // It may be required, or be what the input names.
    expect(ask(taking('3.1.0', '/rain', Station, given), station)).toBe(invalid);
    // The host has dealt with the inputs.
    expect(hold(taking('3.1.0', '/rain', given))).toBe(13);
  },
);

const away = { $ref: 'other.yaml#/Text' };
const limited = to('schemas', 'Text', { minLength: 1 });
const kinds: [string, Loose, unknown, unknown, unknown][] = [
  // The schema, and the answer if the parameter is wanted, required and not wanted, or neither.
  ['to another file', away, invalid, invalid, 13],
  ['that is dynamic', { ...text, $dynamicRef: '#text' }, invalid, invalid, 13],
  ['with a limit beside it', limited, no, no, 13],
];
it.each(kinds)('refuses a parameter whose schema is a reference %s only if it matters', (
  ...[, given, wanted, required, optional]
) => {
  const answer = (...listed: Loose[]) => {
    const found = ask(taking('3.1.0', '/rain', ...listed), station);
    return found.v ?? found;
  };
  expect(answer({ ...Station, schema: given })).toBe(wanted);
  expect(answer({ ...Station, required: false, schema: given })).toBe(wanted);
  expect(answer(Station, { ...Zone, required: true, schema: given })).toBe(required);
  expect(answer(Station, { ...Zone, schema: given })).toBe(optional);
  // Its label can be seen, so the wanted one is not hidden there.
  expect(answer({ ...Zone, schema: given })).toBe('no_match');
});

describe('beside a reference to a parameter', () => {
  // OpenAPI 3.0 says to ignore it. From 3.1 on, a `description` there replaces the other.
  const versions = ['3.1.0', '3.2.0', '3.0.4', undefined];
  const counts = (version?: string) => version === '3.1.0' || version === '3.2.0';
  const label = { description: 'Station' };
  const beside: [string, Loose[], unknown, unknown][] = [
    ['words that are not used', [parameter('Station', { summary: 'S', 'x-note': 1 })], 13, 13],
    ['the label', [parameter('Gauge', label)], 13, no],
    ['a label that replaces another', [parameter('Need', label)], 13, no],
    ['a label that replaces the wanted one', [parameter('Station', { description: 'G' })], no, no],
    [
      'another label on a rival',
      [Station, parameter('Rival', { description: 'Zone' })],
      'ambiguous_match',
      'ambiguous_match',
    ],
    [
      'the wanted label on a rival',
      [Station, parameter('Zone', label)],
      ...Array(2).fill(
        'ambiguous_match',
      ) as [string, string],
    ],
    // No version allows an ID there.
    ['an ID', [parameter('Station', identified('b'))], no, no],
    ['an ID on one that is not wanted', [Station, parameter('Zone', identified('b'))], 13, 13],
    ...['a', 'b'].map((id): [string, Loose[], unknown, unknown] => [
      `an ID that differs, when the wanted one has the ID ${id}`,
      [{ ...Station, ...identified(id) }, parameter('Identified', identified('b'))],
      invalid,
      invalid,
    ]),
  ];
  it.each(beside)('reads %s by the rules of the OpenAPI version', (_, given, since, before) => {
    const found = versions.map(version => {
      const answer = ask(taking(version, '/rain', ...given), station);
      return answer.v ?? answer;
    });
    expect(found).toEqual(versions.map(version => counts(version) ? since : before));
  });
});
