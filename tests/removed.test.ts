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

// A station that reports rain has retired its wind sensors, and the publisher says so.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const reference = { $ref: '#/components/schemas/Other' };
const wind = {
  title: 'Wind run',
  'x-scope': 'Observed',
  type: 'number',
  'x-unit': 'km',
  'x-identity': { id: 'wind', version: '1' },
};
const notice = {
  labels: ['Wind run', 'Wind distance'],
  scope: 'Observed',
  unit: 'km',
  parent: 'observed',
  reason: 'The stations no longer have wind sensors.',
};

function fixture() {
  const doc: Loose = structuredClone(original);
  const { get } = doc.paths['/stations/{code}/rain'];
  const { schema } = get.responses['200'].content['application/json'];
  const { observed } = schema.properties;
  get['x-removed'] = [notice];
  const caller: Requirement = structuredClone(requirement);
  const [rain] = caller.outputs;
  const wanted = { ...rain, name: 'wind', label: 'Wind run', unit: 'km' };
  caller.outputs = [wanted];
  const body: Loose = { observed: { rain: 13, wind: 40 }, forecast: { wind: 55 } };
  const execute = jest.fn(() => body);
  const source = offline(() => doc as Publication, execute);
  const client = session();
  const held = () => {
    const { contexts, outputs } = caller;
    return { operationId: 'readRain', contexts, outputs };
  };
  const ways = {
    read: () => client.read('A', source, caller),
    check: () => client.checkOutputs('A', doc, held()),
    reply: () =>
      client.readReply('A', doc, held(), { contractVersion: doc.info.version, body }) as unknown,
  };
  return { doc, get, schema, observed, caller, wanted, rain, execute, ...ways, ways };
}
type Fixture = ReturnType<typeof fixture>;
type Change = (f: Fixture) => void;

function caught(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return error as ReadError;
  }
  throw Error('expected a refusal');
}
// Whoever makes the call, the refusal is the same and comes before it.
function refusesEachWay({ ways, execute }: Fixture, code: FailureCode, fragment?: string) {
  for (const run of Object.values(ways)) {
    const error = caught(run);
    expect(error).toEqual(refusal(code, fragment));
    expect(error.dispatched).toBe(false);
  }
  expect(execute).not.toHaveBeenCalled();
}

const leftovers: [string, FailureCode, Change][] = [
  ['nothing with its label', 'no_match', () => {}],
  ['its label in another scope', 'incompatible_definition', ({ schema }) => {
    const forecast = { ...wind, 'x-scope': 'Forecast' };
    schema.properties.forecast = { type: 'object', properties: { wind: forecast } };
  }],
  ['its label in another unit', 'incompatible_definition', ({ observed }) => {
    observed.properties.wind = { ...wind, 'x-unit': 'mi' };
  }],
  ['its label on a list', 'incompatible_definition', ({ observed }) => {
    observed.properties.wind = { ...wind, type: 'array' };
  }],
  ['a reference elsewhere', 'invalid_publication', ({ observed }) => {
    observed.properties.gusts = reference;
  }],
  ['its label beside a reference', 'invalid_publication', ({ observed }) => {
    observed.properties.wind = { ...wind, ...reference };
  }],
  ['its label beside a reference in another scope', 'invalid_publication', ({ observed }) => {
    observed.properties.wind = { ...wind, 'x-scope': 'Forecast', ...reference };
  }],
];
it.each(leftovers)('reports a removed output when the reply holds %s', (_, without, change) => {
  const f = fixture();
  change(f);
  refusesEachWay(f, 'removed', 'output: wind');
  expect(caught(f.read)).toMatchObject({ target: { kind: 'output', name: 'wind' } });
  // Without the notice, each of these is another refusal.
  delete f.get['x-removed'];
  refusesEachWay(f, without);
});

it('returns the other outputs once the host stops asking for the removed one', () => {
  const { caller, wanted, rain, execute, read, reply } = fixture();
  caller.outputs = [rain, wanted];
  expect(read).toThrow(refusal('removed', 'wind'));
  expect(reply).toThrow(refusal('removed', 'wind'));
  caller.outputs = [rain];
  // The same reply, so the host did not have to call again.
  expect(reply()).toEqual({ amount: 13 });
  expect(execute).not.toHaveBeenCalled();
  expect(read()).toEqual({ amount: 13 });
  expect(execute).toHaveBeenCalledTimes(1);
});

const contradictions: [string, Change][] = [
  ['the output itself', ({ observed }) => {
    observed.properties.wind = wind;
  }],
  ['an output that took its label', ({ observed }) => {
    observed.properties.gusts = { ...wind, 'x-identity': undefined };
  }],
  ['two outputs with its label', ({ observed }) => {
    observed.properties.wind = wind;
    observed.properties.gusts = { ...wind, 'x-identity': undefined };
  }],
];
it.each(contradictions)('refuses a contract that has a notice and still holds %s', (_, change) => {
  const f = fixture();
  change(f);
  refusesEachWay(f, 'invalid_publication', 'removal notice for a live output: wind');
});

it('matches a live output by the ID that an earlier read taught', () => {
  const f = fixture();
  delete f.get['x-removed'];
  f.observed.properties.wind = wind;
  expect(f.reply()).toEqual({ wind: 40 });
  f.observed.properties.wind = { ...wind, title: 'Reworded' };
  f.get['x-removed'] = [notice];
  refusesEachWay(f, 'invalid_publication', 'removal notice');
});

it('still reads what the notice does not describe', () => {
  const { schema, wanted, read, reply } = fixture();
  schema.properties.forecast = {
    type: 'object',
    properties: { wind: { ...wind, 'x-scope': 'Forecast' } },
  };
  wanted.scope = 'Forecast';
  expect(read()).toEqual({ wind: 55 });
  expect(reply()).toEqual({ wind: 55 });
});

it('tells a client that has already read the output what changed', () => {
  const { doc, get, observed, read, execute } = fixture();
  delete get['x-removed'];
  observed.properties.wind = wind;
  expect(read()).toEqual({ wind: 40 });
  // Another field takes the label, and the session knows the ID of the one that went.
  observed.properties = { gusts: { ...wind, 'x-identity': { id: 'gusts', version: '1' } } };
  get['x-removed'] = [notice];
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('invalid_publication', 'removal notice'));
  observed.properties = {};
  doc.info.version = 'v3';
  expect(read).toThrow(refusal('removed', 'wind'));
  expect(execute).toHaveBeenCalledTimes(1);
});

// The notice describes the wanted output in each of these.
const standing: [string, FailureCode, Change][] = [
  ['a reference around the whole reply', 'invalid_publication', ({ get }) => {
    get.responses['200'].content['application/json'].schema = reference;
  }],
  ['no JSON reply', 'incompatible_definition', ({ get }) => {
    get.responses['200'].content = {};
  }],
  ['an unsupported type', 'invalid_request', ({ wanted }) => {
    wanted.type = 'string';
  }],
  ['a missing scope', 'invalid_request', ({ wanted }) => {
    wanted.scope = undefined as never;
  }],
];
it.each(standing)('keeps the refusal for %s', (_, code, change) => {
  const f = fixture();
  change(f);
  refusesEachWay(f, code);
});

const taught: [string, FailureCode, Loose][] = [
  ['a changed meaning version', 'incompatible_definition', {
    title: 'Reworded',
    'x-identity': { id: 'wind', version: '2' },
  }],
  ['a known ID under another meaning', 'invalid_publication', {
    'x-identity': { id: 'a14', version: '1' },
  }],
];
it.each(taught)('keeps the refusal for %s', (_, code, change) => {
  const f = fixture();
  const { get, observed, caller, rain, wanted, reply } = f;
  delete get['x-removed'];
  observed.properties.wind = wind;
  caller.outputs = [rain, wanted];
  expect(reply()).toEqual({ amount: 13, wind: 40 });
  observed.properties = { wind: { ...wind, ...change } };
  get['x-removed'] = [notice];
  caller.outputs = [wanted];
  refusesEachWay(f, code);
});

const unsound: [string, FailureCode, Change][] = [
  // The first of them is not necessarily the one the caller wants.
  ['two operations with the label', 'ambiguous_match', ({ doc, get }) => {
    const other = { ...get, operationId: 'archive', 'x-identity': undefined };
    doc.paths['/archive'] = { get: other };
  }],
  ['a parameter the caller never described', 'incompatible_definition', ({ get }) => {
    get.parameters.push({ ...get.parameters[1], name: 'zone', description: 'Zone' });
    delete get.parameters.at(-1)['x-identity'];
  }],
  ['two inputs with one label', 'ambiguous_match', ({ get }) => {
    get.parameters.push({ ...get.parameters[1], name: 'since', 'x-identity': undefined });
  }],
  ['an unsafe station', 'invalid_request', ({ caller }) => {
    caller.inputs.station.value = '..';
  }],
];
it.each(unsound)('reports %s ahead of a removed output', (_, code, change) => {
  const f = fixture();
  change(f);
  expect(f.read).toThrow(refusal(code));
});

it.each(
  [
    // What the notice declares, what a live output declares, and what each caller gets.
    [undefined, 'Observed', { wind: 40 }, 'removed'],
    ['Observed', undefined, 'removed', { wind: 40 }],
  ] as const,
)('compares a notice in scope %s with a live output in scope %s', (gone, live, scoped, none) => {
  const { get, observed, wanted, ways } = fixture();
  const { parent: _, ...rest } = notice;
  get['x-removed'] = [{ ...rest, scope: gone }];
  observed.properties.wind = { ...wind, 'x-scope': live };
  for (const [scope, result] of [['Observed', scoped], [null, none]] as const) {
    wanted.scope = scope;
    for (const run of [ways.read, ways.reply]) {
      if (result === 'removed') expect(run).toThrow(refusal('removed'));
      else expect(run()).toEqual(result);
    }
  }
});

const wording: [string, FailureCode, Loose, Change][] = [
  ['an earlier label', 'removed', {}, ({ wanted }) => {
    wanted.label = 'Wind distance';
  }],
  ['an alias, in other case and spacing', 'removed', {}, ({ wanted }) => {
    wanted.label = 'Air movement';
    wanted.aliases = [' wind  RUN'];
  }],
  ['a label nobody listed', 'no_match', {}, ({ wanted }) => {
    wanted.label = 'Air movement';
  }],
  ['a unit in another case', 'no_match', {}, ({ wanted }) => {
    wanted.unit = 'KM';
  }],
  ['a scope in another case', 'no_match', {}, ({ wanted }) => {
    wanted.scope = 'observed';
  }],
  ['a scope from the parent’s name', 'removed', { scope: undefined }, ({ caller, wanted }) => {
    caller.contexts = { Measured: ['OBSERVED'] };
    wanted.scope = 'Measured';
  }],
  [
    'a scope from the operation’s description',
    'removed',
    { scope: undefined, parent: undefined },
    ({ caller, get, wanted }) => {
      get.description = 'Gauge readings';
      caller.contexts = { Measured: ['gauge readings'] };
      wanted.scope = 'Measured';
    },
  ],
  ['scopes that disagree', 'no_match', {}, ({ caller }) => {
    caller.contexts = { Measured: ['observed'] };
  }],
];
it.each(wording)('answers %s with %s', (_, code, change, ask) => {
  const f = fixture();
  f.get['x-removed'] = [{ ...notice, ...change }];
  ask(f);
  refusesEachWay(f, code);
});

const malformed: [string, unknown][] = [
  ['a list that is an object', { 0: notice }],
  ['an empty entry', [null]],
  ['no labels', [{ ...notice, labels: undefined }]],
  ['labels that are text', [{ ...notice, labels: 'Wind run' }]],
  ['a label that is not text', [{ ...notice, labels: ['Wind run', 5] }]],
  ['no unit', [{ ...notice, unit: undefined }]],
  ['a unit that is not text', [{ ...notice, unit: ['km'] }]],
  ['a null scope', [{ ...notice, scope: null }]],
  ['a parent that is not text', [{ ...notice, parent: 5 }]],
];
it.each(malformed)('ignores a notice with %s, but not the ones beside it', (_, listed) => {
  const f = fixture();
  const { get, caller, rain, wanted, reply } = f;
  get['x-removed'] = listed;
  refusesEachWay(f, 'no_match');
  caller.outputs = [rain];
  expect(reply()).toEqual({ amount: 13 });
  if (!Array.isArray(listed)) return;
  caller.outputs = [wanted];
  get['x-removed'] = [...listed, notice];
  refusesEachWay(f, 'removed');
});

it('refuses an empty unit in a notice even for a caller that asks for one', () => {
  const f = fixture();
  f.get['x-removed'] = [{ ...notice, unit: '' }];
  f.wanted.unit = '';
  refusesEachWay(f, 'no_match');
});

it('reports a removal to a proposer that still points at the old output', () => {
  const { doc, get, observed, caller, wanted } = fixture();
  observed.properties.wind = wind;
  delete get['x-removed'];
  const binding = propose(caller, doc, new Map());
  delete observed.properties.wind;
  get['x-removed'] = [notice];
  const error = caught(() => validate(caller, doc, new Map(), binding));
  expect(error).toEqual(refusal('removed', wanted.name));
  expect(error.stage).toBe('validate');
});

// The whole operation is gone, so its notice is at the top of the document.
const retired = {
  labels: ['Hourly precipitation', 'Rain totals'],
  operationIds: ['readRain', 'rainTotals'],
};
function withoutOperation() {
  const f = fixture();
  f.doc.paths = {};
  f.doc['x-removed'] = [retired];
  return f;
}

const others: [string, FailureCode, Change][] = [
  ['no other operation', 'no_match', () => {}],
  ['a reference on another path', 'invalid_publication', ({ doc }) => {
    doc.paths['/moved'] = reference;
  }],
  ['the operation beside a reference', 'invalid_publication', ({ doc, get }) => {
    doc.paths['/moved'] = { ...reference, get };
  }],
];
it.each(others)('reports a removed operation when there is %s', (_, without, change) => {
  const f = withoutOperation();
  change(f);
  // Nothing else in the request matters once the operation is gone.
  f.caller.inputs.station.label = 'Unknown';
  f.wanted.label = 'Unknown';
  refusesEachWay(f, 'removed', 'removed operation');
  expect(caught(f.read).target).toEqual({ kind: 'operation' });
  expect(caught(f.check).target).toEqual({ kind: 'operation' });
  delete f.doc['x-removed'];
  refusesEachWay(f, without);
});

it('refuses a contract that has a notice for a live operation', () => {
  const f = fixture();
  f.doc['x-removed'] = [retired];
  refusesEachWay(f, 'invalid_publication', 'removal notice for a live operation');
});

it('counts a POST as live only for a host that makes the call', () => {
  const { doc, get, read, check, reply } = withoutOperation();
  doc.paths['/rain'] = { post: get };
  expect(read).toThrow(refusal('removed', 'operation'));
  expect(check).toThrow(refusal('invalid_publication', 'removal notice'));
  expect(reply).toThrow(refusal('invalid_publication', 'removal notice'));
});

const lists: [string, unknown, FailureCode, FailureCode][] = [
  [
    'earlier names',
    { labels: ['HOURLY precipitation'], operationIds: ['readRain'] },
    'removed',
    'removed',
  ],
  ['only labels', { labels: retired.labels }, 'removed', 'no_match'],
  ['only IDs', { labels: [], operationIds: retired.operationIds }, 'no_match', 'removed'],
  ['an ID in another case', { ...retired, operationIds: ['READRAIN'] }, 'removed', 'no_match'],
  [
    'malformed lists',
    { labels: [5, ...retired.labels], operationIds: 'readRain' },
    'no_match',
    'no_match',
  ],
];
it.each(lists)('matches a notice with %s by label or by operation ID', (_, listed, own, held) => {
  const { doc, read, check, reply } = withoutOperation();
  doc['x-removed'] = [null, listed];
  expect(read).toThrow(refusal(own));
  expect(check).toThrow(refusal(held));
  expect(reply).toThrow(refusal(held));
});
