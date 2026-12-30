import type {
  Case,
  Change,
  Expectation,
  Field,
  Inputs,
  Keys,
  Read,
  Reply,
  Result,
  Step,
  Variant,
} from '../dev_docs/research/experiments/independent/check';
import { amount, input, publish } from '../dev_docs/research/experiments/weather/builders';
import { binding, original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  interpretive,
  ordinary,
  revised,
} from '../dev_docs/research/experiments/weather/publications';
import type { Publication } from '../src';
import { interpretiveKey, ordinaryKey, originalKey, revisedKey } from './keys';

// A complete case set made only of weather changes that other tests already exercise. It proves that
// the kit can express, key and run every mechanism. It says nothing new about the runtime.

const { allowedProviders: _, inputs: described, ...rest } = requirement;
const rain = {
  ...rest,
  inputs: Object.fromEntries(
    Object.entries(described).map(([role, { value: _, ...input }]) => [role, input]),
  ),
};
const values = Object.fromEntries(
  Object.entries(described).map(([role, { value }]) => [role, value]),
);
const [wanted] = rain.outputs;
const next = { ...wanted, name: 'next', scope: 'Forecast' };
const snow = { ...rain, outputs: [{ ...wanted, name: 'snow', label: 'Snowfall' }] };

const live = (provider: string, contractVersion: string): Step => ({
  act: 'publish',
  provider,
  contractVersion,
});
const read = (id: string, provider = 'A', change: Partial<Read> = {}): Read => ({
  act: 'read',
  id,
  provider,
  requirement: 'rain',
  allowedProviders: [provider],
  inputs: values,
  ...change,
});

function versioned(doc: Publication, version: string): Publication {
  return { ...doc, info: { ...doc.info, version } };
}
const measure = (title: string, id: string, scope = 'Observed') => ({
  type: 'number' as const,
  title,
  description: 'Unit: mm',
  'x-scope': scope,
  'x-identity': { id, version: '1' },
});
type Measure = ReturnType<typeof measure>;
const label = 'Precipitation amount';
function stations(version: string, observed: Record<string, Measure>, outlook?: Measure) {
  return publish(
    'A',
    version,
    '/stations/{code}/rain',
    'readRain',
    'Hourly precipitation',
    { id: 'a10', version: '1' },
    [
      input('code', 'path', 'Station', 'a11'),
      input('from', 'query', 'Interval start', 'a12', 'date-time'),
      input('until', 'query', 'Interval end', 'a13', 'date-time'),
    ],
    {
      type: 'object',
      properties: {
        ...amount('observed', 'rain', label, 'Observed', { id: 'a14', version: '1' }).properties,
        observed: { type: 'object', properties: observed },
        ...(outlook && { forecast: { type: 'object', properties: { outlook } } }),
      },
    },
  );
}
const anonymous: Publication = JSON.parse(
  JSON.stringify(stations('v1', { rain: measure(label, 'a14'), snow: measure('Snowfall', 's1') })),
  (key, value) => key === 'x-identity' ? undefined : value,
);

const fact = { provider: 'B', contractVersion: 'r2', operationId: 'readTotals', version: '1' };
const facts: Read['catalog'] = [
  { ...fact, kind: 'operation', id: 'b01', alias: 'Hourly precipitation' },
  { ...fact, kind: 'input', id: 'b02', alias: 'Station' },
  { ...fact, kind: 'input', id: 'b03', alias: 'Interval start' },
  { ...fact, kind: 'input', id: 'a11', alias: 'Interval end' },
  { ...fact, kind: 'output', id: 'b05', alias: label, scope: 'Observed' },
];

const moves: Case = {
  id: 'weather-01',
  shows: 'A measure moves after a contract version that the session never reads',
  publications: [
    { document: original, reply: { observed: { rain: 13 } } },
    { document: versioned(original, 'v2'), reply: { observed: { rain: 20 } } },
    { document: versioned(revised, 'v3'), reply: { observed: { depth: 27 } } },
  ],
  requirements: { rain },
  starts: [
    { name: 'new', steps: [live('A', 'v3')] },
    {
      name: 'used',
      steps: [live('A', 'v1'), read('before'), live('A', 'v2'), live('A', 'v3'), read('drifted')],
    },
  ],
  steps: [read('after')],
};
const outage: Case = {
  ...moves,
  id: 'weather-20',
  shows: 'Discovery fails once after a new contract version',
  starts: [{
    name: 'used',
    steps: [
      live('A', 'v1'),
      read('before'),
      live('A', 'v3'),
      read('drifted', 'A', { reply: { fault: 'discover' } }),
    ],
  }],
};
const steady: Case = {
  id: 'weather-30',
  shows: 'One contract read for two stations',
  publications: [moves.publications[0]],
  requirements: { rain },
  starts: [{ name: 'used', steps: [live('A', 'v1'), read('first')] }],
  steps: [read('second', 'A', { inputs: { ...values, station: 'S18' } })],
};
const alias: Case = {
  id: 'weather-40',
  shows: 'The provider uses another name for the measure',
  publications: [{
    document: stations('v1', { rain: measure('Gauge catch', 'a14') }),
    reply: { observed: { rain: 13 } },
  }],
  requirements: {
    rain: { ...rain, outputs: [{ ...wanted, aliases: ['Gauge catch'] }] },
    strict: rain,
  },
  starts: [{ name: 'used', steps: [live('A', 'v1'), read('first')] }],
  steps: [read('second')],
};
const unnamed: Case = {
  id: 'weather-50',
  shows: 'A contract without any IDs',
  publications: [{ document: anonymous, reply: { observed: { rain: 13, snow: 14 } } }],
  requirements: { rain },
  starts: [
    { name: 'new', steps: [live('A', 'v1')] },
    { name: 'mapped', installed: binding, steps: [live('A', 'v1')] },
  ],
  steps: [read('first')],
};
const siblings: Case = {
  id: 'weather-60',
  shows: 'Other measures appear beside the one in use',
  publications: [
    {
      document: stations(
        'v1',
        { rain: measure(label, 'a14') },
        measure(label, 'f1', 'Forecast'),
      ),
      reply: { observed: { rain: 13 }, forecast: { outlook: 22 } },
    },
    {
      document: stations('v2', {
        rain: measure(label, 'a14'),
        twin: measure(label, 'f1'),
        snow: measure('Snowfall', 's1'),
      }),
      reply: { observed: { rain: 31, twin: 32, snow: 33 } },
    },
  ],
  requirements: { rain, both: { ...rain, outputs: [wanted, next] }, snow },
  starts: [{
    name: 'used',
    steps: [live('A', 'v1'), read('before'), live('A', 'v2'), read('drifted')],
  }],
  steps: [read('after'), read('snow', 'A', { requirement: 'snow' })],
};
const providers: Case = {
  id: 'weather-70',
  shows: 'Two providers, each read again after it changes',
  publications: [
    moves.publications[0],
    { document: revised, reply: { observed: { depth: 27 } } },
    { document: ordinary, reply: { observed: { total: 38 } } },
    { document: interpretive, reply: { observed: { total: 49 } } },
  ],
  requirements: { rain },
  starts: [{ name: 'used', steps: [live('A', 'v1'), live('B', 'r1'), read('a1')] }],
  steps: [
    read('b1', 'B'),
    live('A', 'v2'),
    read('a2'),
    read('a3'),
    live('B', 'r2'),
    read('b2', 'B'),
    read('b3', 'B'),
  ],
};
const named: Case = {
  id: 'weather-80',
  shows: 'A publisher supplies its own names for a contract',
  publications: [providers.publications[3]],
  requirements: { rain },
  starts: [{ name: 'new', steps: [live('B', 'r2')] }],
  steps: [read('lookup', 'B', { catalog: facts })],
};

type At = Change['at'];
const operation = (publication: number, route: string): At => [
  'publications',
  publication,
  'document',
  'paths',
  route,
  'get',
];
const observed = (publication: number, route: string, field: string): At => [
  ...operation(publication, route),
  ...['responses', '200', 'content', 'application/json', 'schema', 'properties'],
  ...['observed', 'properties', field],
];
const old = '/stations/{code}/rain';
const totals = '/totals/{sensor}';
const moved = observed(2, '/hourly', 'depth');

const set = (at: At, value: unknown): Change => ({ op: 'set', at, value });
const remove = (at: At): Change => ({ op: 'remove', at });
const behave = (at: At, reply: Reply) => set([...at, 'reply'], reply);
function pair(
  id: string,
  { id: variantOf }: Case,
  mechanism: string,
  [start, read]: [start: string, read: string],
  change: Change,
): Variant {
  return { id, variantOf, mechanism, varies: 'One edit', tests: { start, read }, change };
}
const after: [string, string] = ['used', 'after'];
const inputs: Inputs = {
  domain: 'weather',
  cases: [
    moves,
    pair(
      'weather-02',
      moves,
      'contract-version-skip',
      after,
      set([...moved, 'x-identity', 'id'], 'a99'),
    ),
    pair('weather-03', moves, 'moved-field', after, remove([...moved, 'x-identity'])),
    pair('weather-04', moves, 'scope-conflict', after, set([...moved, 'x-scope'], 'Forecast')),
    pair('weather-05', moves, 'unit-conflict', after, set([...moved, 'description'], 'Unit: in')),
    pair(
      'weather-06',
      moves,
      'format-conflict',
      after,
      remove([...operation(2, '/hourly'), 'parameters', 0, 'schema', 'format']),
    ),
    pair(
      'weather-07',
      moves,
      'meaning-version',
      after,
      set([...moved, 'x-identity', 'version'], '2'),
    ),
    pair(
      'weather-08',
      moves,
      'permission-withdrawal',
      after,
      set(['steps', 0, 'allowedProviders', 0], 'B'),
    ),
    pair(
      'weather-09',
      moves,
      'failed-decode',
      after,
      behave(['starts', 1, 'steps', 1], { body: { observed: {} } }),
    ),
    pair(
      'weather-10',
      moves,
      'stale-reply',
      ['used', 'drifted'],
      set(['starts', 1, 'steps', 3, 'contractVersion'], 'v1'),
    ),
    outage,
    pair(
      'weather-21',
      outage,
      'failed-rediscovery',
      after,
      behave(['steps', 0], { fault: 'discover' }),
    ),
    steady,
    pair(
      'weather-31',
      steady,
      'changed-input',
      ['used', 'second'],
      set(['steps', 0, 'inputs', 'station'], '..'),
    ),
    alias,
    pair(
      'weather-41',
      alias,
      'caller-alias',
      ['used', 'first'],
      remove(['requirements', 'rain', 'outputs', 0, 'aliases']),
    ),
    pair(
      'weather-42',
      alias,
      'alias-withdrawal',
      ['used', 'second'],
      set(['steps', 0, 'requirement'], 'strict'),
    ),
    unnamed,
    pair(
      'weather-51',
      unnamed,
      'missing-ids',
      ['new', 'first'],
      set([...observed(0, old, 'rain'), 'title'], 'Water'),
    ),
    pair(
      'weather-52',
      unnamed,
      'label-tie',
      ['new', 'first'],
      set([...observed(0, old, 'snow'), 'title'], label),
    ),
    pair(
      'weather-53',
      unnamed,
      'installed-mapping',
      ['mapped', 'first'],
      set(['starts', 1, 'installed', 'outputs', 0, 'path', 1], 'snow'),
    ),
    siblings,
    pair(
      'weather-61',
      siblings,
      'known-id-tie',
      after,
      set(['starts', 0, 'steps', 1, 'requirement'], 'both'),
    ),
    pair(
      'weather-62',
      siblings,
      'new-sibling',
      after,
      remove([...observed(1, old, 'rain'), 'x-identity']),
    ),
    pair(
      'weather-63',
      siblings,
      'reused-id',
      ['used', 'snow'],
      set([...observed(1, old, 'snow'), 'x-identity', 'id'], 'a14'),
    ),
    providers,
    pair(
      'weather-71',
      providers,
      'second-provider',
      ['used', 'b1'],
      set([...observed(2, totals, 'total'), 'title'], 'Gauge catch'),
    ),
    pair(
      'weather-72',
      providers,
      'return-to-provider',
      ['used', 'a3'],
      set([...observed(1, '/hourly', 'depth'), 'x-identity', 'id'], 'b05'),
    ),
    pair(
      'weather-73',
      providers,
      'changed-second-provider',
      ['used', 'b3'],
      set([...observed(3, totals, 'total'), 'x-identity', 'version'], '2'),
    ),
    named,
    pair(
      'weather-81',
      named,
      'catalog',
      ['new', 'lookup'],
      set(['steps', 0, 'catalog', 4, 'alias'], 'Snowfall'),
    ),
  ],
};

// The expectations come from the documentation and from the literals in keys.ts.
type Expected = Result & Pick<Expectation, 'disputed'>;
type Selected = Record<string, { path: string[]; value: number }>;
const got = (
  key: { request: typeof originalKey.request | object; path: string[]; value: number },
  provider: string,
  expectedContractVersion: string,
  outputs: Selected = { amount: { path: key.path, value: key.value } },
): Expected => {
  const request = key.request as typeof originalKey.request;
  return {
    outcome: 'accept',
    request: { ...request, provider, expectedContractVersion },
    outputs,
  };
};
type Target = Extract<Result, { outcome: 'refuse' }>['target'];
const refused = (code: string, stage: string, target: Target = null, open?: Field[]): Expected => ({
  outcome: 'refuse',
  code,
  stage,
  target,
  dispatched: ['dispatch', 'refresh', 'decode'].includes(stage),
  ...(open && { disputed: { fields: open, why: 'Open 3' } }),
});
const output: Target = { kind: 'output', name: 'amount' };
const role = (name: string): Target => ({ kind: 'input', name });
const stale = refused('stale_reply', 'dispatch');
const nothing = refused('no_match', 'propose', output);
const unlike = refused('incompatible_definition', 'propose', output);
const tied = refused('ambiguous_match', 'validate', output);
const denied = refused('permission_denied', 'request');
const outOfReach = refused('provider_failed', 'refresh');
const v1 = got(originalKey, 'A', 'v1');
const v2 = got(revisedKey, 'A', 'v2');
const v3 = got(revisedKey, 'A', 'v3');
const r1 = got(ordinaryKey, 'B', 'r1');
const r2 = got(interpretiveKey, 'B', 'r2');
// The new contract leads to the same request, so the reply to the old one is read.
const r2Early = got(interpretiveKey, 'B', 'r1');
const beside = (selected: Selected) => got(originalKey, 'A', 'v2', selected);
const twin = { amount: { path: ['observed', 'rain'], value: 31 } };
const known = beside(twin);
const knownEarly = got(originalKey, 'A', 'v1', twin);
const snowfall = beside({ snow: { path: ['observed', 'snow'], value: 33 } });
const both = got(originalKey, 'A', 'v1', {
  amount: { path: ['observed', 'rain'], value: 13 },
  next: { path: ['forecast', 'outlook'], value: 22 },
});
const elsewhere = { ...originalKey.request, path: '/stations/S18/rain' };

const expected: Record<string, Record<string, Record<string, Expected>>> = {
  'weather-01': { new: { after: nothing }, used: { before: v1, drifted: stale, after: v3 } },
  'weather-02': { new: { after: nothing }, used: { before: v1, drifted: stale, after: nothing } },
  'weather-03': { new: { after: nothing }, used: { before: v1, drifted: stale, after: nothing } },
  'weather-04': { new: { after: nothing }, used: { before: v1, drifted: stale, after: unlike } },
  'weather-05': { new: { after: nothing }, used: { before: v1, drifted: stale, after: unlike } },
  'weather-06': {
    // A new session has two faults here, and the documentation does not say which it reports.
    new: { after: { ...nothing, disputed: { fields: ['code', 'target'], why: 'Open 3' } } },
    used: {
      before: v1,
      drifted: stale,
      after: refused('incompatible_definition', 'propose', role('start')),
    },
  },
  'weather-07': { new: { after: nothing }, used: { before: v1, drifted: stale, after: unlike } },
  'weather-08': { new: { after: denied }, used: { before: v1, drifted: stale, after: denied } },
  'weather-09': {
    new: { after: nothing },
    used: { before: refused('invalid_reply', 'decode', output), drifted: stale, after: nothing },
  },
  'weather-10': { new: { after: nothing }, used: { before: v1, drifted: v1, after: v1 } },
  'weather-20': { used: { before: v1, drifted: outOfReach, after: v3 } },
  'weather-21': {
    used: { before: v1, drifted: outOfReach, after: refused('provider_failed', 'discover') },
  },
  'weather-30': {
    used: { first: v1, second: got({ ...originalKey, request: elsewhere }, 'A', 'v1') },
  },
  'weather-31': {
    used: { first: v1, second: refused('invalid_request', 'validate', role('station')) },
  },
  'weather-40': { used: { first: v1, second: v1 } },
  'weather-41': { used: { first: nothing, second: nothing } },
  'weather-42': { used: { first: v1, second: nothing } },
  'weather-50': { new: { first: v1 }, mapped: { first: v1 } },
  'weather-51': {
    new: { first: nothing },
    mapped: { first: refused('no_match', 'validate', output) },
  },
  'weather-52': { new: { first: tied }, mapped: { first: tied } },
  'weather-53': {
    new: { first: v1 },
    mapped: { first: refused('invalid_proposal', 'validate', output) },
  },
  'weather-60': { used: { before: v1, drifted: knownEarly, after: known, snow: snowfall } },
  'weather-61': { used: { before: both, drifted: stale, after: tied, snow: snowfall } },
  'weather-62': { used: { before: v1, drifted: stale, after: tied, snow: snowfall } },
  'weather-63': {
    used: {
      before: v1,
      drifted: stale,
      after: refused('invalid_publication', 'validate', output),
      snow: refused('invalid_publication', 'propose', { kind: 'output', name: 'snow' }),
    },
  },
  'weather-70': { used: { a1: v1, b1: r1, a2: stale, a3: v2, b2: r2Early, b3: r2 } },
  // A read refused before dispatch discovers when it is tried again, so b2 never sees a reply from r2.
  'weather-71': { used: { a1: v1, b1: nothing, a2: stale, a3: v2, b2: nothing, b3: nothing } },
  'weather-72': { used: { a1: v1, b1: r1, a2: stale, a3: nothing, b2: r2Early, b3: r2 } },
  'weather-73': { used: { a1: v1, b1: r1, a2: stale, a3: v2, b2: stale, b3: unlike } },
  'weather-80': { new: { lookup: r2 } },
  'weather-81': { new: { lookup: { outcome: 'miss' } } },
};
const keys: Keys = {
  expectations: Object.entries(expected).flatMap(([id, starts]) =>
    Object.entries(starts).flatMap(([start, reads]) =>
      Object.entries(reads).map(([read, result]): Expectation => ({
        case: id,
        start,
        read,
        evidence: 'An exposed weather control',
        ...result,
      }))
    )
  ),
};

// JSON copies, as an author would hand them in, for each test to break.
export function completeSet() {
  const copy = <T>(data: T): T => JSON.parse(JSON.stringify(data));
  return { inputs: copy(inputs), keys: copy(keys), second: copy(keys) };
}
