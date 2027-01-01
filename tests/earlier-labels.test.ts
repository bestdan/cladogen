import { expect, it } from '@jest/globals';
import {
  describeReply,
  propose,
  type Publication,
  type Requirement,
  type SeriesRequirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';

// Some of these publications deliberately go beyond the supported schema types.
type Written = Record<string, unknown>;
const earlier = 'Precipitation amount';
const current = 'Accumulated precipitation';
const history = 'x-earlier-labels';
const amount = { name: 'amount', label: earlier, scope: 'Observed', type: 'number', unit: 'mm' };
const wanted: Requirement = {
  allowedProviders: ['A'],
  operation: 'Hourly precipitation',
  inputs: { station: { label: 'Station', type: 'string', value: 'S17' } },
  mediaType: 'application/json',
  outputs: [amount],
};
const field = (title = current, list?: unknown): Written => ({
  type: 'number',
  title,
  'x-unit': 'mm',
  'x-scope': 'Observed',
  ...(list !== undefined && { [history]: list }),
});
const listed = () => field(current, [earlier]);

function fixture(properties: Record<string, Written>, series = false) {
  const station = {
    name: 'site',
    in: 'query',
    description: 'Station',
    required: true,
    schema: { type: 'string' },
  };
  const schema = {
    type: 'object',
    properties: series
      ? { hours: { type: 'array', items: { type: 'object', properties } } }
      : properties,
  };
  const operation = {
    operationId: 'hourly',
    summary: wanted.operation,
    parameters: [station],
    responses: { 200: { content: { 'application/json': { schema } } } },
  };
  const written = {
    openapi: '3.1.0',
    info: { title: 'A', version: 'v1' },
    paths: { '/hourly': { get: operation } },
  };
  const doc = written as unknown as Publication;
  const row = { depth: 14, other: 15 };
  const source = {
    discover: () => doc,
    dispatch: () => ({ contractVersion: doc.info.version, body: series ? { hours: [row] } : row }),
  };
  return { doc, written, operation, station, row, source };
}

const numbers = [
  ['renamed without history', field(), undefined, 'no_match'],
  ['renamed with history', listed(), undefined, 14],
  ['renamed twice', field(current, ['Rain depth', earlier]), undefined, 14],
  [
    'older label reused',
    field(current, ['Rain depth', earlier]),
    field(earlier),
    'ambiguous_match',
  ],
  ['old label reused without history', field(), field(earlier), 15],
  ['old label reused with history', listed(), field(earlier), 'ambiguous_match'],
  ['old label listed twice', listed(), field('Net rain', [earlier]), 'ambiguous_match'],
  ['different unit', { ...listed(), 'x-unit': 'cm' }, undefined, 'incompatible_definition'],
  ['different scope', { ...listed(), 'x-scope': 'Forecast' }, undefined, 'incompatible_definition'],
  [
    'list left behind after a meaning change',
    {
      ...field('Snowfall', [earlier]),
      'x-identity': { id: 'a14', version: '2' },
    },
    undefined,
    14,
  ],
] as const;

it.each(numbers)('%s, as an output and a column', (_name, depth, other, expected) => {
  const rows: SeriesRequirement = {
    ...wanted,
    outputs: [{ name: 'hours', columns: [amount], key: null }],
  };
  for (const series of [false, true]) {
    const { source } = fixture({ depth, ...(other && { other }) }, series);
    const client = session();
    const read = () => client.read('A', source, series ? rows : wanted);
    if (typeof expected === 'number') {
      expect(read()).toEqual(series ? { hours: [{ amount: expected }] } : { amount: expected });
    } else {
      expect(read).toThrow(refusal(expected));
      expect(client.counts.dispatches).toBe(0);
    }
  }
});

it.each([false, true])('a notice contradicts a live earlier label (series %s)', series => {
  const f = fixture({ depth: listed() }, series);
  Object.assign(f.operation, {
    'x-removed': [{ labels: [earlier], scope: 'Observed', unit: 'mm' }],
  });
  const request: SeriesRequirement = series
    ? { ...wanted, outputs: [{ name: 'hours', columns: [amount], key: null }] }
    : wanted;
  expect(() => session().read('A', f.source, request)).toThrow(refusal('invalid_publication'));
  // A notice without a live match still reports the removal.
  const unlisted = fixture({ depth: field() }, series);
  Object.assign(unlisted.operation, {
    'x-removed': [{ labels: [earlier], scope: 'Observed', unit: 'mm' }],
  });
  expect(() => session().read('A', unlisted.source, request)).toThrow(refusal('removed'));
});

it.each(['operation', 'input'] as const)('reads the renamed %s and reports its proof', kind => {
  const f = fixture({ depth: field(earlier) });
  Object.assign(
    kind === 'operation' ? f.operation : f.station,
    kind === 'operation'
      ? { summary: 'Hourly rain', [history]: [wanted.operation] }
      : { description: 'Gauge station', [history]: ['Station'] },
  );
  const published = kind === 'operation' ? f.operation : f.station;
  const list = kind === 'operation' ? [wanted.operation] : ['Station'];
  Object.assign(published, { [history]: undefined });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('no_match'));
  Object.assign(published, { [history]: list });
  const { proof } = validate(wanted, f.doc, new Map(), propose(wanted, f.doc, new Map()));
  expect(kind === 'operation' ? proof.operation : proof.inputs.station).toBe('earlier');
  expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
});

it.each([false, true])(
  'refuses two operations with the same accepted label (both earlier %s)',
  both => {
    const f = fixture({ depth: field(earlier) });
    Object.assign(f.operation, { summary: 'Hourly rain', [history]: [wanted.operation] });
    const rival = both
      ? { summary: 'Rain by hour', [history]: [wanted.operation] }
      : { summary: wanted.operation };
    // This operation comes first, and need not even publish the requested output.
    const other = { get: { ...rival, operationId: 'other' } };
    Object.assign(f.written, { paths: { '/other': other, ...f.written.paths } });
    expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
  },
);

it.each([false, true])('refuses a rival parameter of another type (both earlier %s)', both => {
  const f = fixture({ depth: field(earlier) });
  const rival = { ...f.station, name: 'other', required: false, schema: { type: 'number' } };
  if (both) Object.assign(rival, { description: 'Reporting site', [history]: ['Station'] });
  Object.assign(f.station, { description: 'Gauge site', [history]: ['Station'] });
  f.operation.parameters.push(rival);
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
  // It competes even if another input fills it.
  Object.assign(rival, { description: 'Level', [history]: ['Station'] });
  const level = { label: 'Level', type: 'number', value: '2' };
  const request = { ...wanted, inputs: { ...wanted.inputs, level } };
  expect(() => session().read('A', f.source, request)).toThrow(refusal('ambiguous_match'));
});

it.each(['operation', 'input'] as const)('a known ID settles a tie between %ss', kind => {
  const f = fixture({ depth: field(earlier) });
  const isInput = kind === 'input';
  Object.assign(isInput ? f.station : f.operation, { 'x-identity': { id: 'b21', version: '1' } });
  const remembered =
    validate(wanted, f.doc, new Map(), propose(wanted, f.doc, new Map())).identities;
  if (isInput) {
    const rival = { ...f.station, name: 'other', required: false, 'x-identity': undefined };
    f.operation.parameters.push(
      Object.assign(rival, { description: 'Gauge', [history]: ['Station'] }),
    );
  } else {
    const other = { operationId: 'other', summary: 'Rain', [history]: [wanted.operation] };
    Object.assign(f.written.paths, { '/other': { get: other } });
  }
  expect(() => propose(wanted, f.doc, new Map())).toThrow(refusal('ambiguous_match'));
  const { request } = validate(wanted, f.doc, remembered, propose(wanted, f.doc, remembered));
  expect(request).toMatchObject({ path: '/hourly', query: { site: 'S17' } });
});

it('an operation list without a summary can only compete', () => {
  const f = fixture({ depth: field(earlier) });
  Object.assign(f.operation, { summary: undefined, [history]: [wanted.operation] });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('incompatible_definition'));
  Object.assign(f.written.paths, {
    '/other': { get: { ...f.operation, summary: wanted.operation, operationId: 'other' } },
  });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
});

it.each([earlier, [earlier, 15], [null], []])('treats %j like an absent list', list => {
  const f = fixture({ depth: field(current, list), other: field(earlier, list) });
  const validated = validate(wanted, f.doc, new Map(), propose(wanted, f.doc, new Map()));
  expect(validated.proof.outputs).toEqual({ amount: 'label' });
  expect(validated.decode(f.row)).toEqual({ amount: 15 });
});

const reference = { $ref: '#/components/schemas/Depth' };
function shared(beside: Written, definition: Written, other?: Written, openapi = '3.1.0') {
  const f = fixture({ depth: { ...reference, ...beside }, ...(other && { other }) });
  Object.assign(f.written, { openapi, components: { schemas: { Depth: definition } } });
  return f;
}

it('selects by the history beside a reference title or beside the inherited title', () => {
  for (
    const f of [shared({ title: current, [history]: [earlier] }, field()), shared({}, listed())]
  ) {
    expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
  }
});

it.each([{ title: 'Rainfall today' }, { [history]: [earlier] }])(
  'history away from the nearest title only competes (%j)',
  beside => {
    const definition = beside.title ? listed() : field();
    const alone = shared(beside, definition);
    expect(() => session().read('A', alone.source, wanted)).toThrow(
      refusal('incompatible_definition'),
    );
    const rival = shared(beside, definition, field(earlier));
    expect(() => session().read('A', rival.source, wanted)).toThrow(refusal('ambiguous_match'));
  },
);

it('ignores list siblings of a reference in OpenAPI 3.0', () => {
  const f = shared({ [history]: [earlier] }, field(), field(earlier), '3.0.3');
  expect(session().read('A', f.source, wanted)).toEqual({ amount: 15 });
  const inherited = shared({ [history]: ['Snowfall'] }, listed(), undefined, '3.0.3');
  expect(session().read('A', inherited.source, wanted)).toEqual({ amount: 14 });
});

it('applies the same nearest-label rules to a shared parameter', () => {
  const f = fixture({ depth: field(earlier) });
  const station = { ...f.station, description: 'Gauge', [history]: ['Station'] };
  Object.assign(f.written, { components: { parameters: { Station: station } } });
  const ref = { $ref: '#/components/parameters/Station' };
  const publish = (parts: Written, openapi: string) => {
    Object.assign(f.written, { openapi });
    Object.assign(f.operation, { parameters: [{ ...ref, ...parts }] });
    return () => session().read('A', f.source, wanted);
  };
  expect(publish({ description: 'Rain gauge', [history]: ['Station'] }, '3.1.0')()).toEqual({
    amount: 14,
  });
  expect(publish({ description: 'Rain gauge' }, '3.1.0')).toThrow(
    refusal('incompatible_definition'),
  );
  expect(publish({ [history]: ['Snowfall'] }, '3.0.3')()).toEqual({ amount: 14 });
  // The list beside this reference does not count, so the other parameter is the only match.
  const plain = { ...f.station, name: 'other' };
  Object.assign(station, { description: 'Gauge', required: false, [history]: undefined });
  Object.assign(f.operation, { parameters: [{ ...ref, [history]: ['Station'] }, plain] });
  expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
});

it.each(['allOf', 'anyOf', 'oneOf'])('a list inside %s compares with the whole field', keyword => {
  const depth = { ...field(), [keyword]: [{ [history]: [earlier] }] };
  const alone = fixture({ depth });
  expect(() => session().read('A', alone.source, wanted)).toThrow(refusal('no_match'));
  const rival = fixture({ depth, other: field(earlier) });
  expect(() => session().read('A', rival.source, wanted)).toThrow(refusal('ambiguous_match'));
  const same = fixture({ depth: { ...depth, [history]: [earlier] } });
  expect(session().read('A', same.source, wanted)).toEqual({ amount: 14 });
});

it('reads text by its earlier label and compares it before its allowed values', () => {
  const correction = 'Precipitation correction';
  const text = {
    title: 'Gauge correction',
    [history]: [correction],
    type: 'string',
    enum: ['as_measured'],
  };
  const request = {
    ...wanted,
    outputs: [{
      name: 'correction',
      label: correction,
      scope: null,
      type: 'string',
      values: ['as_measured'],
    }],
  };
  const f = fixture({ depth: text });
  const source = {
    ...f.source,
    dispatch: () => ({ contractVersion: 'v1', body: { depth: 'as_measured' } }),
  };
  expect(session().read('A', source, request)).toEqual({ correction: 'as_measured' });
  const both = fixture({
    depth: text,
    other: { type: 'string', title: correction, enum: ['estimated'] },
  });
  expect(() => session().read('A', { ...source, discover: () => both.doc }, request))
    .toThrow(refusal('ambiguous_match'));
});

it('uses earlier proof and publishes the list unchanged through describeReply', () => {
  const f = fixture({ depth: listed() });
  const valid = validate(wanted, f.doc, new Map(), propose(wanted, f.doc, new Map()));
  expect(valid.proof.outputs).toEqual({ amount: 'earlier' });
  expect(describeReply(f.doc, 'hourly').entries).toContainEqual(expect.objectContaining({
    label: current,
    extra: expect.objectContaining({ [history]: [earlier] }),
  }));
});

it('reads a held reply by its earlier output label and refuses a tie', () => {
  const request = { operationId: 'hourly', outputs: [amount] };
  for (const rival of [undefined, field(earlier)]) {
    const f = fixture({ depth: listed(), ...(rival && { other: rival }) });
    const read = () => session().readReply('A', f.doc, request, f.source.dispatch());
    if (rival) expect(read).toThrow(refusal('ambiguous_match'));
    else expect(read()).toEqual({ amount: 14 });
  }
});

it('learns the ID from history, settles a later tie, and keeps one main label', async () => {
  const identified = (schema: Written, version = '1') => ({
    ...schema,
    'x-identity': { id: 'a14', version },
  });
  const first = fixture({ depth: identified(listed()) });
  const client = session();
  expect(client.read('A', first.source, wanted)).toEqual({ amount: 14 });
  const renamed = { ...wanted, outputs: [{ ...amount, label: current }] };
  expect(() => client.read('A', first.source, renamed)).toThrow(refusal('invalid_publication'));
  const alias = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
  expect(client.read('A', first.source, alias)).toEqual({ amount: 14 });

  const next = fixture({ depth: identified(field()), other: field(earlier) });
  next.doc.info.version = 'v2';
  await client.update('A', next.source);
  expect(client.read('A', next.source, wanted)).toEqual({ amount: 14 });
  // A list left behind does not hide that the meaning changed.
  for (const list of [undefined, [earlier]]) {
    const changed = fixture({
      depth: identified(field('Snowfall', list), '2'),
      ...(!list && { other: field(earlier) }),
    });
    changed.doc.info.version = list ? 'v4' : 'v3';
    await client.update('A', changed.source);
    const { dispatches } = client.counts;
    expect(() => client.read('A', changed.source, wanted)).toThrow(
      refusal('incompatible_definition'),
    );
    expect(client.counts.dispatches).toBe(dispatches);
  }
});

it('a field known by its current label still competes for an earlier one', () => {
  const depth = { ...listed(), 'x-identity': { id: 'a14', version: '1' } };
  const f = fixture({ depth, other: field(earlier) });
  const client = session();
  const renamed = { ...wanted, outputs: [{ ...amount, label: current }] };
  expect(client.read('A', f.source, renamed)).toEqual({ amount: 14 });
  // Without this refusal, the read would return the other field.
  expect(() => client.read('A', f.source, wanted)).toThrow(refusal('invalid_publication'));
});

it.each([{}, { 'x-unit': 'in' }, { type: 'string', enum: ['none'], 'x-unit': undefined }])(
  'compares a branch that states a different scope from its enclosing schema %j',
  kind => {
    const f = fixture({
      depth: {
        ...field(),
        'x-scope': 'Forecast',
        ...kind,
        allOf: [{ 'x-scope': 'Observed', [history]: [earlier] }],
      },
      other: field(earlier),
    });
    expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
  },
);

it.each(['allOf', 'anyOf', 'oneOf'])(
  'a listed label competes under a scope that only a branch of %s states',
  keyword => {
    const depth = { ...listed(), 'x-scope': undefined, [keyword]: [{ 'x-scope': 'Observed' }] };
    const f = fixture({ depth, other: field(earlier) });
    expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
    // A list that cannot select competes in the same way.
    Object.assign(depth, { title: undefined });
    expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
  },
);

const report = { type: 'object', properties: { total: { type: 'number' } } };

it.each(['allOf', 'anyOf', 'oneOf'])(
  'a value competes by an earlier label beside an object in %s',
  keyword => {
    const mixed = (title: string, list?: string[]) => ({
      'x-scope': 'Observed',
      [keyword]: [{ ...field(title, list), 'x-scope': undefined }, report],
    });
    const other = mixed('Total', [earlier]);
    const both = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
    for (const properties of [
      { depth: listed(), other },
      { depth: listed(), other: mixed(earlier) },
      { depth: field(earlier), other },
    ]) {
      const f = fixture(properties);
      // Accepting the current label too does not settle the tie.
      for (const request of [wanted, both]) {
        const client = session();
        expect(() => client.read('A', f.source, request)).toThrow(refusal('ambiguous_match'));
        expect(client.counts.dispatches).toBe(0);
      }
    }
    // A list in a branch of the field that the caller names competes too.
    const depth = { ...field(), allOf: [{ [history]: [earlier] }] };
    const split = fixture({ depth, other: mixed(earlier) });
    expect(() => session().read('A', split.source, both)).toThrow(refusal('ambiguous_match'));
    // The history of the object itself labels no value, even beside a reference to it.
    const [number] = mixed('Total')[keyword] as Written[];
    for (const object of [report, { $ref: '#/components/schemas/Report' }]) {
      const container = {
        ...mixed('Total'),
        [keyword]: [number, { ...object, title: earlier, [history]: [earlier] }],
      };
      const f = fixture({ depth: listed(), other: container });
      Object.assign(f.written, { components: { schemas: { Report: report } } });
      expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
    }
  },
);

// The parts of a split description could hide a value that fits, so each of them competes.
const number = { type: 'number', 'x-unit': 'mm' };
const kinds: [string, Written][] = [
  ['a number', number],
  ['a number in another unit', { type: 'number', 'x-unit': 'in' }],
  ['text', { type: 'string' }],
  ['a map', { type: 'object', additionalProperties: number }],
  ['an object that lists no fields', { type: 'object' }],
  ['a value without a type', {}],
];

it.each(kinds)('%s competes with an earlier label in a split description', (_name, value) => {
  const combinations = ['allOf', 'anyOf', 'oneOf'];
  for (const says of [{ title: 'Total', [history]: [earlier] }, { title: earlier }]) {
    const named = { ...value, ...says };
    const forms = combinations.flatMap(keyword => [
      { [keyword]: [named] },
      ...[report, { type: 'string' }].flatMap(beside => [
        { [keyword]: [named, beside] },
        ...combinations.map(wrapper => ({ [keyword]: [{ [wrapper]: [named] }, beside] })),
        { [keyword]: [{ ...says, allOf: [value] }, beside] },
      ]),
    ]);
    for (const form of [...forms, { if: {}, then: named }, { allOf: [{ if: {}, else: named }] }]) {
      const other = { ...form, 'x-scope': 'Observed' };
      for (const depth of says[history] ? [listed(), field(earlier)] : [listed()]) {
        const client = session();
        const f = fixture({ depth, other });
        expect(() => client.read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
        expect(client.counts.dispatches).toBe(0);
      }
    }
  }
});

it.each(['then', 'else', 'dependentSchemas', 'allOf'])(
  'a title that a nearer one replaces in %s competes, and is not learned',
  keyword => {
    const words = { $ref: '#/components/schemas/Rain', title: 'Total' };
    const part = keyword === 'allOf' ? [words] : keyword === 'then' || keyword === 'else'
      ? words
      : { site: words };
    const other = { 'x-scope': 'Observed', [keyword]: part };
    const identity = { 'x-identity': { id: 'a14', version: '1' } };
    const first = fixture({ depth: { ...field(), ...identity } });
    const second = fixture({ depth: { ...listed(), ...identity }, other });
    const Rain = { ...number, title: earlier };
    Object.assign(second.written, { components: { schemas: { Rain } } });
    expect(() => session().read('A', second.source, wanted)).toThrow(refusal('ambiguous_match'));
    const both = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
    const remembered =
      validate(both, first.doc, new Map(), propose(both, first.doc, new Map())).identities;
    const found = validate(both, second.doc, remembered, propose(both, second.doc, remembered));
    expect(found.identities.get('["output","a14"]')?.labels).toEqual([current.toLowerCase()]);
  },
);

it.each(['allOf', 'anyOf', 'oneOf'])(
  'a field that two schemas of its object describe competes in %s',
  keyword => {
    const object = (depth: Written) => ({ type: 'object', properties: { depth } });
    const scope = { 'x-scope': 'Observed' };
    for (const says of [{ title: 'Total', [history]: [earlier] }, { title: earlier }]) {
      const named = { ...number, ...says };
      const others = [
        { ...object(named), [keyword]: [object(scope)] },
        { ...object(scope), [keyword]: [object(named)] },
        { [keyword]: [object(named), object(scope)] },
        {
          type: 'object',
          additionalProperties: named,
          [keyword]: [{ additionalProperties: scope }],
        },
      ];
      for (const other of others) {
        const client = session();
        const f = fixture({ total: says[history] ? field(earlier) : listed(), other });
        expect(() => client.read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
        expect(client.counts.dispatches).toBe(0);
      }
    }
  },
);

it('a field does not compete with what else is said about itself', () => {
  const f = fixture({ depth: listed() });
  const schema: Written = f.operation.responses[200].content['application/json'].schema;
  schema.allOf = [{ type: 'object', properties: { depth: { 'x-scope': 'Observed' } } }];
  expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
});

it('a definition used at many places competes at each of them', () => {
  const Rain = { ...number, title: earlier };
  const at = (scope: string) => ({
    type: 'object',
    properties: {
      other: { 'x-scope': scope, if: {}, then: { $ref: '#/components/schemas/Rain' } },
    },
  });
  const f = fixture({ depth: listed(), a: at('Forecast'), b: at('Forecast'), c: at('Observed') });
  Object.assign(f.written, { components: { schemas: { Rain } } });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
});

it('a field written in full in another type or unit, or one that must be a list, does not compete', () => {
  const full = { ...field('Total', [earlier]) };
  const list = { type: 'array', items: number };
  const others = [
    { ...full, 'x-unit': 'in' },
    { ...full, type: 'string' },
    { ...full, ...list },
    { 'x-scope': 'Observed', allOf: [{ ...full, ...list }] },
  ];
  for (const other of others) {
    const f = fixture({ depth: listed(), other });
    expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
  }
  // It can be a list, but it can be something else too.
  const f = fixture({ depth: listed(), other: { anyOf: [{ ...full, ...list }, report] } });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
});

it('blames the caller who asks for one field by both of its labels', () => {
  const f = fixture({ depth: { ...listed(), 'x-identity': { id: 'a14', version: '1' } } });
  const client = session();
  expect(client.read('A', f.source, wanted)).toEqual({ amount: 14 });
  const again = { ...wanted, outputs: [{ ...amount, label: current, aliases: [earlier] }] };
  expect(() => client.read('A', f.source, again)).toThrow(refusal('invalid_request'));
});

it('keeps a nullable number readable when its null branch carries a malformed list', () => {
  const nothing = { type: 'null', [history]: [15] };
  const f = fixture({
    depth: {
      title: earlier,
      'x-unit': 'mm',
      'x-scope': 'Observed',
      anyOf: [{ type: 'number' }, nothing],
    },
  });
  const valid = validate(wanted, f.doc, new Map(), propose(wanted, f.doc, new Map()));
  expect(valid.decode(f.row)).toEqual({ amount: 14 });
  expect(valid.proof.outputs).toEqual({ amount: 'label' });
  // The same holds for an object that can be null.
  const report = { anyOf: [{ type: 'object', properties: { depth: field(earlier) } }, nothing] };
  const inside = fixture({ report });
  const source = {
    ...inside.source,
    dispatch: () => ({ contractVersion: 'v1', body: { report: null } }),
  };
  expect(session().read('A', source, wanted)).toEqual({ amount: null });
});

it('refuses a notice for an earlier operation label', () => {
  const f = fixture({ depth: field(earlier) });
  Object.assign(f.operation, { summary: 'Hourly rain', [history]: [wanted.operation] });
  Object.assign(f.written, { 'x-removed': [{ labels: [wanted.operation] }] });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('invalid_publication'));
});

it('refuses a repeated identity before a historical tie', () => {
  const f = fixture({ depth: field(earlier) });
  const identity = { id: 'hourly', version: '1' };
  Object.assign(f.operation, {
    summary: 'Hourly rain',
    [history]: [wanted.operation],
    'x-identity': identity,
  });
  Object.assign(f.written.paths, {
    '/other': { get: { ...f.operation, summary: wanted.operation, operationId: 'other' } },
  });
  expect(() => session().read('A', f.source, wanted)).toThrow(refusal('invalid_publication'));
});

it.each([
  ['a title', { ...field(earlier), 'x-scope': undefined, allOf: [{ 'x-scope': 'Observed' }] }],
  ['a title beside an object', {
    'x-scope': 'Observed',
    anyOf: [{ ...field(earlier), 'x-scope': undefined }, report],
  }],
  ['a list beside an object', {
    'x-scope': 'Observed',
    anyOf: [{ ...field('Total', [earlier]), 'x-scope': undefined }, report],
  }],
])('a known ID settles a tie without learning a listed label that another field has as %s', (
  _name,
  other,
) => {
  const identified = { ...field(), 'x-identity': { id: 'a14', version: '1' } };
  const first = fixture({ depth: identified });
  const second = fixture({ depth: { ...identified, [history]: [earlier] }, other });
  const both = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
  const remembered =
    validate(both, first.doc, new Map(), propose(both, first.doc, new Map())).identities;
  const found = validate(both, second.doc, remembered, propose(both, second.doc, remembered));
  expect(found.proof.outputs).toEqual({ amount: 'id' });
  expect(found.identities.get('["output","a14"]')?.labels).toEqual([current.toLowerCase()]);
});

it.each(['allOf', 'anyOf', 'oneOf'])(
  'a known ID settles a tie without learning a label that the definition lists in %s',
  keyword => {
    const identified = { ...field(earlier), 'x-identity': { id: 'a14', version: '1' } };
    const first = fixture({ depth: identified });
    const other = {
      'x-scope': 'Observed',
      [keyword]: [{ ...field(), 'x-scope': undefined }, report],
    };
    const second = fixture({ depth: { $ref: '#/components/schemas/Rain', title: current }, other });
    const Rain = { ...identified, title: 'Total', [history]: [current] };
    Object.assign(second.written, { components: { schemas: { Rain } } });
    const both = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
    const remembered =
      validate(wanted, first.doc, new Map(), propose(wanted, first.doc, new Map())).identities;
    const found = validate(both, second.doc, remembered, propose(both, second.doc, remembered));
    expect(found.proof.outputs).toEqual({ amount: 'id' });
    expect(found.identities.get('["output","a14"]')?.labels).toEqual([earlier.toLowerCase()]);
  },
);

it.each(['3.0.3', '3.1.0'])(
  'a scope beside a nested reference does not hide a tie in %s',
  openapi => {
    const identity = { 'x-identity': { id: 'a14', version: '1' } };
    const Rain = { ...field(earlier), 'x-scope': undefined };
    const beside = { $ref: '#/components/schemas/Rain', 'x-scope': 'Forecast' };
    const second = fixture({
      depth: { ...listed(), ...identity },
      other: { 'x-scope': 'Observed', allOf: [beside] },
    });
    Object.assign(second.written, { openapi, components: { schemas: { Rain } } });
    expect(() => session().read('A', second.source, wanted)).toThrow(refusal('ambiguous_match'));
    // A known ID settles it, and the shared label is not learned.
    const first = fixture({ depth: { ...field(), ...identity } });
    const asked = { ...wanted, outputs: [{ ...amount, label: current, aliases: [earlier] }] };
    const remembered =
      validate(asked, first.doc, new Map(), propose(asked, first.doc, new Map())).identities;
    const found = validate(asked, second.doc, remembered, propose(asked, second.doc, remembered));
    expect(found.proof.outputs).toEqual({ amount: 'id' });
    expect(found.identities.get('["output","a14"]')?.labels).toEqual([current.toLowerCase()]);
  },
);

it('asks for no scope, and compares what OpenAPI 3.0 or an object leaves without one', () => {
  const unscoped = (schema: Written) => ({ ...schema, 'x-scope': undefined });
  const Rain = unscoped(field(earlier));
  const beside = { $ref: '#/components/schemas/Rain', 'x-scope': 'Forecast' };
  const none = { ...wanted, outputs: [{ ...amount, scope: null }] };
  const read = (openapi: string, other: Written) => {
    const f = fixture({ depth: unscoped(listed()), other });
    Object.assign(f.written, { openapi, components: { schemas: { Rain } } });
    return () => session().read('A', f.source, none);
  };
  // From 3.1 on, the scope beside the reference counts, but one of its parts still has none.
  for (const version of ['3.0.3', '3.1.0']) {
    expect(read(version, { allOf: [beside] })).toThrow(refusal('ambiguous_match'));
  }
  // Written in full, it is a forecast.
  expect(read('3.1.0', { ...Rain, 'x-scope': 'Forecast' })()).toEqual({ amount: 14 });
  const mixed = { anyOf: [Rain, { ...report, 'x-scope': 'Forecast' }] };
  expect(read('3.1.0', mixed)).toThrow(refusal('ambiguous_match'));
});

it.each([['number', 'string'], ['integer', 'boolean'], 'string', undefined])(
  'a value of type %j competes by an earlier label beside an object',
  type => {
    for (const label of [{ title: 'Total', [history]: [earlier] }, { title: earlier }]) {
      const other = { 'x-scope': 'Observed', anyOf: [{ ...label, type }, report] };
      const f = fixture({ depth: listed(), other });
      const client = session();
      expect(() => client.read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
      expect(client.counts.dispatches).toBe(0);
    }
    // The title of an object labels no value.
    const objects = { 'x-scope': 'Observed', anyOf: [{ ...report, title: earlier }, report] };
    const f = fixture({ depth: listed(), other: objects });
    expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
  },
);

it.each(['allOf', 'anyOf', 'oneOf'])(
  'what a map at the root of a reply holds competes by a label in %s',
  keyword => {
    for (const [title, list] of [['Total', [earlier]], [earlier, undefined]] as const) {
      const f = fixture({ depth: listed() });
      const schema: Written = f.operation.responses[200].content['application/json'].schema;
      schema.additionalProperties = {
        'x-scope': 'Observed',
        [keyword]: [{ ...field(title, list), 'x-scope': undefined }],
      };
      const client = session();
      expect(() => client.read('A', f.source, wanted)).toThrow(refusal('ambiguous_match'));
      expect(client.counts.dispatches).toBe(0);
    }
  },
);

it('a list that OpenAPI 3.0 ignores does not make a tie', () => {
  for (const list of [[earlier], ['Snowfall']]) {
    const beside = { $ref: '#/components/schemas/Any', [history]: list };
    const other = {
      'x-scope': 'Observed',
      anyOf: [beside, report],
    };
    const f = fixture({ depth: listed(), other });
    Object.assign(f.written, { openapi: '3.0.3', components: { schemas: { Any: {} } } });
    expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
  }
});

it('an unrelated earlier label does not change what a session learns', () => {
  const identity = { 'x-identity': { id: 'a14', version: '1' } };
  const first = fixture({ depth: { ...field(earlier), ...identity } });
  const other = { 'x-scope': 'Observed', anyOf: [{ ...field(), 'x-scope': undefined }, report] };
  const remembered =
    validate(wanted, first.doc, new Map(), propose(wanted, first.doc, new Map())).identities;
  const both = { ...wanted, outputs: [{ ...amount, aliases: [current] }] };
  for (const list of [undefined, ['Rain depth']]) {
    const second = fixture({ depth: { ...field(current, list), ...identity }, other });
    const found = validate(both, second.doc, remembered, propose(both, second.doc, remembered));
    expect(found.identities.get('["output","a14"]')?.labels)
      .toEqual([earlier.toLowerCase(), current.toLowerCase()]);
  }
});

it('ignores the history of an object behind an OpenAPI 3.0 reference with words beside it', () => {
  const Report = { ...report, title: 'Report', 'x-scope': 'Observed', [history]: [earlier] };
  const other = { $ref: '#/components/schemas/Report', title: 'Totals' };
  const f = fixture({ depth: listed(), other });
  Object.assign(f.written, { openapi: '3.0.3', components: { schemas: { Report } } });
  expect(session().read('A', f.source, wanted)).toEqual({ amount: 14 });
});

it('a known ID settles a tie without learning a label that a branch lists', () => {
  const depth = { ...listed(), 'x-identity': { id: 'a14', version: '1' } };
  const first = fixture({ depth });
  const second = fixture({
    depth: { ...depth, title: 'Measured rain' },
    other: { ...field('Gauge catch'), allOf: [{ [history]: ['Measured rain'] }] },
  });
  const remembered =
    validate(wanted, first.doc, new Map(), propose(wanted, first.doc, new Map())).identities;
  const both = { ...wanted, outputs: [{ ...amount, aliases: ['Measured rain'] }] };
  const found = validate(both, second.doc, remembered, propose(both, second.doc, remembered));
  expect(found.proof.outputs).toEqual({ amount: 'id' });
  expect(found.identities.get('["output","a14"]')?.labels).toEqual(['precipitation amount']);
});
