import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type FailureCode,
  offline,
  propose,
  type Publication,
  ReadError,
  type Requirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';
import { originalKey, responses } from './keys';

// Real documents hold parts that Cladogen does not read. These tests write them as a publisher
// would, so they go around the types.

// The documents are malformed on purpose.
type Loose = any;
const route = '/stations/{code}/rain';
const reference = { $ref: '#/components/schemas/Other' };

function fixture() {
  const doc: Loose = structuredClone(original);
  const get = doc.paths[route].get;
  const content = get.responses['200'].content['application/json'];
  const { observed } = content.schema.properties;
  const { rain } = observed.properties;
  const caller: Requirement = structuredClone(requirement);
  const execute = jest.fn((_: unknown): unknown => responses.original);
  const source = offline(() => doc as Publication, execute);
  const client = session();
  const read = () => client.read('A', source, caller);
  return { doc, get, content, observed, rain, caller, execute, read };
}
type Fixture = ReturnType<typeof fixture>;

const elsewhere: [string, (f: Fixture) => void][] = [
  ['a path with no get', ({ doc }) => {
    doc.paths['/stored'] = { post: { operationId: 'store' }, parameters: [reference] };
  }],
  ['a path item that is a reference', ({ doc }) => {
    const Moved = { get: { operationId: 'moved', summary: 'Moved' } };
    doc.components = { ...doc.components, pathItems: { Moved } };
    doc.paths['/moved'] = { $ref: '#/components/pathItems/Moved' };
  }],
  ['another operation with no summary', ({ doc }) => {
    doc.paths['/unnamed'] = { get: { operationId: 'archive' } };
  }],
  ['a parameter with no description, and one that is a reference', ({ doc }) => {
    const parameters = [{ name: 'zone', in: 'query' }, reference];
    doc.paths['/zoned'] = { get: { operationId: 'archive', summary: 'Archive', parameters } };
  }],
  ['another method on the same path', ({ doc }) => {
    doc.paths[route].put = { operationId: 'correct', summary: 'Correct a reading' };
  }],
  ['optional parameters of kinds it cannot fill', ({ doc }) => {
    doc.paths[route].get.parameters.push(
      { name: 'zone', in: 'query' },
      { name: 'round', in: 'query', required: false, schema: { type: 'integer' } },
      { name: 'sources', in: 'query', description: 'Sources', schema: reference },
      // The same wire name as an input, but not in the query.
      { name: 'from', in: 'header', description: 'Contact', schema: { type: 'string' } },
      { name: 'visit', in: 'cookie', content: { 'application/json': { schema: reference } } },
    );
  }],
  ['a field with no title', ({ observed }) => {
    observed.properties.note = { type: 'string' };
  }],
  ['a field that is a reference', ({ doc, observed }) => {
    const schemas = { Snow: { type: 'number', title: 'Snowfall' } };
    doc.components = { ...doc.components, schemas };
    observed.properties.snow = { $ref: '#/components/schemas/Snow' };
  }],
  ['an object whose keys follow a pattern', ({ observed }) => {
    observed.properties.levels = {
      type: 'object',
      patternProperties: { '^p\\d+$': { type: 'number', title: 'Level' } },
    };
  }],
  ['an object that lists no keys', ({ observed }) => {
    observed.properties.tags = { type: 'object', additionalProperties: true };
  }],
  ['the object around the output allowing no other keys', ({ observed }) => {
    observed.additionalProperties = false;
  }],
];
it.each(elsewhere)('reads the output beside %s', (_, change) => {
  const f = fixture();
  change(f);
  expect(f.read()).toEqual({ amount: 13 });
  expect(f.execute).toHaveBeenCalledWith(expect.objectContaining(originalKey.request));
});

it('ignores the title of an object that lists its fields', () => {
  const { observed, rain, read } = fixture();
  Object.assign(observed, { title: rain.title, 'x-scope': 'Observed' });
  expect(read()).toEqual({ amount: 13 });
});

const refused: [string, FailureCode, (f: Fixture) => void][] = [
  // A part that cannot be read can still make the wanted one ambiguous.
  ['the wanted label on another method', 'ambiguous_match', ({ doc, get }) => {
    doc.paths[route].post = { operationId: 'record', summary: get.summary };
  }],
  ['the wanted ID on another method', 'invalid_publication', ({ doc, get }) => {
    doc.paths['/archive'] = { delete: { operationId: 'clear', 'x-identity': get['x-identity'] } };
  }],
  ['the wanted operation ID on another method', 'invalid_publication', ({ doc, get }) => {
    doc.paths['/archive'] = { patch: { operationId: get.operationId, summary: 'Archive' } };
  }],
  ['the wanted label on a query operation', 'ambiguous_match', ({ doc, get }) => {
    doc.paths['/search'] = { query: { operationId: 'search', summary: get.summary } };
  }],
  ['the wanted label on an additional operation', 'ambiguous_match', ({ doc, get }) => {
    const copy = { operationId: 'copy', summary: get.summary };
    doc.paths['/archive'] = { additionalOperations: { COPY: copy } };
  }],
  ['the wanted operation as an additional operation', 'incompatible_definition', f => {
    f.doc.paths[route] = { additionalOperations: { GET: f.get } };
  }],
  ['a field that is a reference to nothing', 'invalid_publication', ({ observed }) => {
    observed.properties.snow = reference;
  }],
  ['the wanted label on one of several schemas', 'ambiguous_match', ({ observed, rain }) => {
    const { 'x-identity': _, ...copy } = rain;
    observed.properties.copy = { anyOf: [copy, { type: 'null' }] };
  }],
  ['the wanted ID under a key pattern', 'invalid_publication', ({ observed, rain }) => {
    const copy = { ...rain, title: 'Level' };
    observed.properties.levels = { type: 'object', patternProperties: { '^p': copy } };
  }],
  ['the wanted ID on an object that lists its fields', 'invalid_publication', f => {
    const properties = { depth: { type: 'number', title: 'Depth' } };
    const identity = { 'x-identity': f.rain['x-identity'], 'x-scope': 'Observed' };
    f.observed.properties.depths = { type: 'object', ...identity, properties };
  }],
  ['the wanted ID on the object around the output', 'invalid_publication', ({ observed, rain }) => {
    Object.assign(observed, { 'x-identity': rain['x-identity'], 'x-scope': 'Observed' });
  }],
  ['the wanted label on a path that lists parameters', 'ambiguous_match', ({ doc, get }) => {
    const copy = { operationId: 'copy', summary: get.summary };
    // First in the document, so the proposer meets it before the one it can read.
    doc.paths = {
      '/{zone}': { get: copy, parameters: [{ name: 'zone', in: 'path' }] },
      ...doc.paths,
    };
  }],
  ['the wanted label on a schema inside a plain value', 'ambiguous_match', f => {
    const { title } = f.rain;
    const anyOf = [{ title, 'x-scope': 'Observed' }];
    f.observed.properties.depth = { type: 'number', title: 'Depth', anyOf };
  }],
  ['the wanted ID on a schema inside a plain value', 'invalid_publication', f => {
    const allOf = [{ 'x-identity': f.rain['x-identity'], 'x-scope': 'Observed' }];
    f.observed.properties.depth = { type: 'number', title: 'Depth', allOf };
  }],
  // The caller's own wording gives these their scope, through the name of what holds them.
  ['the wanted ID on the items of a list', 'invalid_publication', f => {
    f.caller.contexts = { Observed: ['hours'] };
    const items = { type: 'number', 'x-identity': f.rain['x-identity'] };
    f.observed.properties.hours = { type: 'array', items };
  }],
  ['the wanted label only inside the items of a list', 'incompatible_definition', f => {
    f.caller.contexts = { Observed: ['hours'] };
    const properties = { depth: { type: 'number', title: f.rain.title } };
    f.observed.properties = {
      hours: { type: 'array', items: { type: 'object', properties } },
    };
  }],

  // The fault is in what the caller asked for.
  ['no paths', 'invalid_publication', ({ doc }) => {
    delete doc.paths;
  }],
  ['the wanted operation under another method', 'incompatible_definition', ({ doc, get }) => {
    doc.paths[route] = { post: get };
  }],
  ['the wanted operation with no operation ID', 'invalid_publication', ({ get }) => {
    delete get.operationId;
  }],
  ['the wanted operation perhaps behind a reference', 'invalid_publication', ({ doc }) => {
    doc.paths[route] = reference;
  }],
  ['parameters shared by the whole path', 'incompatible_definition', ({ doc }) => {
    doc.paths[route].parameters = [{ name: 'zone', in: 'query', required: true }];
  }],
  ['a wanted parameter listed on the path', 'incompatible_definition', ({ doc, get }) => {
    doc.paths[route].parameters = [get.parameters.shift()];
  }],
  ['a parameter that is a reference', 'invalid_publication', ({ get }) => {
    get.parameters[0] = { $ref: '#/components/parameters/Station' };
  }],
  ['a parameter whose schema is a reference', 'invalid_publication', ({ get }) => {
    get.parameters[0].schema = reference;
  }],
  ['a parameter in a header', 'incompatible_definition', ({ get }) => {
    get.parameters[1].in = 'header';
  }],
  ['the wanted label on a header parameter', 'incompatible_definition', ({ get }) => {
    const [station] = get.parameters;
    get.parameters.push({ ...station, 'x-identity': undefined, name: 'trace', in: 'header' });
  }],
  ['an undescribed required parameter', 'incompatible_definition', ({ get }) => {
    get.parameters.push({ name: 'zone', in: 'query', required: true, schema: { type: 'string' } });
  }],

  // An optional parameter is left out only if it is plainly optional and no input can mean it.
  ['a parameter that may be optional behind a reference', 'invalid_publication', ({ get }) => {
    get.parameters.push({ $ref: '#/components/parameters/Zone' });
  }],
  ['an unfilled parameter whose need is not a boolean', 'incompatible_definition', ({ get }) => {
    get.parameters.push({ name: 'zone', in: 'query', required: 'false' });
  }],
  ['an unfilled path parameter that says it is optional', 'incompatible_definition', f => {
    f.get.parameters.push({ name: 'zone', in: 'path', required: false });
  }],
  ['an unfilled parameter in an unknown place', 'incompatible_definition', ({ get }) => {
    get.parameters.push({ name: 'zone', in: 'querystring', required: false });
  }],
  ['an optional parameter with the wire name of an input', 'invalid_publication', ({ get }) => {
    get.parameters.push({ name: 'from', in: 'query', description: 'Rounding' });
  }],
  // No other input could repair it, so this is the publisher's fault even though one is required.
  ['a required parameter with the wire name of an input', 'invalid_publication', ({ get }) => {
    get.parameters.push({ name: 'from', in: 'query', required: true, description: 'Rounding' });
  }],
  ['an optional parameter with the ID of an input', 'invalid_publication', ({ get }) => {
    const { 'x-identity': identity } = get.parameters[1];
    get.parameters.push({ name: 'zone', in: 'query', 'x-identity': identity });
  }],
  ['a wanted optional parameter whose schema is a reference', 'invalid_publication', ({ get }) => {
    Object.assign(get.parameters[1], { required: false, schema: reference });
  }],
  ['no parameters', 'no_match', ({ get }) => {
    delete get.parameters;
  }],
  ['parameters that are null', 'invalid_publication', ({ get }) => {
    get.parameters = null;
  }],
  ['a response that is a reference', 'invalid_publication', ({ get }) => {
    get.responses['200'] = { $ref: '#/components/responses/Rain' };
  }],
  ['no successful response', 'incompatible_definition', ({ get }) => {
    get.responses = { default: get.responses['200'] };
  }],
  ['the output perhaps behind a reference', 'invalid_publication', ({ content }) => {
    content.schema.properties.observed = reference;
  }],
  ['a reference beside the properties that hold the output', 'invalid_publication', f => {
    f.observed.$ref = reference.$ref;
  }],
  ['the wanted output in a shape it does not read', 'incompatible_definition', ({ rain }) => {
    rain.type = ['number', 'string'];
  }],
  ['a reply that is one bare number', 'incompatible_definition', ({ content, rain }) => {
    content.schema = rain;
  }],
];
it.each(refused)('refuses %s as %s without dispatching', (_, code, change) => {
  const f = fixture();
  change(f);
  expect(f.read).toThrow(refusal(code));
  expect(f.execute).not.toHaveBeenCalled();
});

const rival = { name: 'since', in: 'query', description: 'interval  START' };
const rivals: [string, object][] = [
  ['of the same kind', { schema: { type: 'string', format: 'date-time' } }],
  ['of another format', { schema: { type: 'string', format: 'date' } }],
  ['with no schema', {}],
  ['whose schema is a reference', { schema: reference }],
  ['in a header', { in: 'header' }],
];
it.each(rivals)('refuses an optional parameter %s that shares the label of an input', (_, kind) => {
  for (const place of ['unshift', 'push'] as const) {
    const { get, read, execute } = fixture();
    get.parameters[place]({ ...rival, ...kind });
    expect(read).toThrow(refusal('ambiguous_match', 'ambiguous input: start'));
    expect(execute).not.toHaveBeenCalled();
  }
});

const badInfo = [
  undefined,
  null,
  5,
  [],
  ...[undefined, '', 5, {}].flatMap(bad => [
    { title: bad, version: 'v1' },
    { title: original.info.title, version: bad },
  ]),
];
it.each(badInfo.map(info => ({ info })))('refuses a document whose info is $info', ({ info }) => {
  const { doc, caller, read, execute } = fixture();
  const binding = propose(caller, doc, new Map());
  doc.info = info;
  expect(() => propose(caller, doc, new Map())).toThrow(refusal('invalid_publication'));
  expect(() => validate(caller, doc, new Map(), binding)).toThrow(refusal('invalid_publication'));
  expect(read).toThrow(refusal('invalid_publication'));
  expect(execute).not.toHaveBeenCalled();
});

// Following one of these would return another measure once the label moves on.
const noId = [{}, { id: 5, version: '1' }, { id: '', version: '1' }, 'rain'];
it.each(noId.map(identity => ({ identity })))('learns no ID from $identity', ({ identity }) => {
  for (const relabel of ['operation', 'output']) {
    const { doc, get, rain, read, execute } = fixture();
    get['x-identity'] = identity;
    rain['x-identity'] = identity;
    expect(read()).toEqual({ amount: 13 });
    if (relabel === 'operation') get.summary = 'Forecast rain';
    else rain.title = 'Forecast rain';
    doc.info.version = 'v2';
    expect(read).toThrow(refusal('stale_reply'));
    expect(read).toThrow(refusal('no_match'));
    expect(execute).toHaveBeenCalledTimes(1);
  }
});

it('follows a known ID after every label is gone', () => {
  const { doc, get, rain, read } = fixture();
  expect(read()).toEqual({ amount: 13 });
  delete get.summary;
  for (const parameter of get.parameters) delete parameter.description;
  delete rain.title;
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 13 });
});

// Puts each malformed value in every place of a document, one at a time.
const junk = [undefined, null, 5, '', 'text', [], [null], {}, reference];
type Corruption = { place: string[]; value: unknown; change: (copy: Loose) => void };
function corruptions(node: Loose): Corruption[] {
  if (!node || typeof node !== 'object') return [];
  return Object.keys(node).flatMap(key => [
    ...junk.map(value => ({
      place: [key],
      value,
      change: (copy: Loose) => {
        copy[key] = value;
      },
    })),
    ...corruptions(node[key]).map(({ place, value, change }) => ({
      place: [key, ...place],
      value,
      change: (copy: Loose) => change(copy[key]),
    })),
  ]);
}
it('answers a document with any one part malformed by the right value or a coded refusal', () => {
  const { doc, observed, content, execute } = fixture();
  for (const [, change] of elsewhere) change({ doc, observed } as Fixture);
  observed.properties.either = { anyOf: [{ type: 'number', title: 'Either' }, { type: 'null' }] };
  observed.properties.list = { type: 'array', items: { type: 'number', title: 'List' } };
  execute.mockReturnValue({ ...responses.original, other: 99 });
  content.schema.properties.other = { type: 'number', title: 'Other', description: 'Unit: mm' };

  // The keys that lead to parts the caller did not ask for.
  const unread = [
    ...Object.keys(doc.paths).filter(path => path !== route),
    'put',
    'additionalProperties',
    'components',
    ...['note', 'snow', 'levels', 'tags', 'either', 'list', 'other'],
  ];
  // The same document with the wanted output in the form that has the most places to go wrong.
  const nested = structuredClone(doc);
  const { rain } = nested.paths[route].get.responses['200'].content['application/json'].schema
    .properties.observed.properties;
  delete rain.type;
  rain.description = 'Water collected by the gauge.';
  rain.anyOf = [{ type: 'number', 'x-unit': 'mm' }, { type: 'null' }];
  const results = [doc, nested].flatMap(whole =>
    corruptions(whole).map(corruption => ({ whole, ...corruption }))
  ).map(({ whole, place, value, change }) => {
    const copy = structuredClone(whole);
    change(copy);
    try {
      const { amount } = session().read('A', offline(() => copy, execute), requirement);
      return { place, value, outcome: amount };
    } catch (error) {
      if (error instanceof ReadError) return { place, value, outcome: error.code };
      throw error;
    }
  });
  const beside = results.filter(({ place }) => place.some(key => unread.includes(key)));
  expect(beside.length).toBeGreaterThan(0);
  // A reference that leads nowhere could hide the wanted output, so it may refuse the read.
  const mayRefuse = ({ place, value }: (typeof beside)[0]) =>
    value === reference || place.includes('components') || place.at(-1) === '$ref';
  expect(
    beside.filter(result =>
      result.outcome !== 13 && !(mayRefuse(result) && result.outcome === 'invalid_publication')
    ),
  ).toEqual([]);
  const outcomes = results.map(({ outcome }) => outcome);
  expect(new Set(outcomes.filter(outcome => typeof outcome !== 'string'))).toEqual(new Set([13]));
  // Any other code would blame the caller or the proposer for the publisher's fault.
  expect(new Set(outcomes.filter(outcome => typeof outcome === 'string'))).toEqual(
    new Set(['invalid_publication', 'incompatible_definition', 'no_match']),
  );
});
