import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type Alias,
  catalog,
  offline,
  propose,
  type Requirement,
  session,
  symbolic,
  validate,
} from '../src';
import { refusal } from './failure';
import { originalKey } from './keys';

// An output that declares no scope, and a caller that asks for none.
function fixture() {
  const doc = structuredClone(original);
  const { get } = doc.paths['/stations/{code}/rain'];
  const { observed } = get.responses['200'].content['application/json'].schema.properties;
  if (observed.type !== 'object') throw Error('fixture');
  const { rain } = observed.properties;
  if (rain.type !== 'number') throw Error('fixture');
  delete rain['x-scope'];
  const caller: Requirement = structuredClone(requirement);
  caller.outputs[0].scope = null;
  const execute = jest.fn((_: unknown) => ({ observed: { rain: 13, declared: 99 } }));
  const source = offline(() => doc, execute);
  const client = session();
  const read = () => client.read('A', source, caller);
  return { doc, get, observed, rain, caller, execute, read };
}
type Fixture = ReturnType<typeof fixture>;

it('reads an undeclared output only for a caller that asks for no scope', () => {
  const { caller, read, execute } = fixture();
  expect(read()).toEqual({ amount: 13 });
  expect(execute).toHaveBeenCalledWith(expect.objectContaining(originalKey.request));
  caller.outputs[0].scope = 'Observed';
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  expect(execute).toHaveBeenCalledTimes(1);
});

const declared: [string, (f: Fixture) => void][] = [
  ['declares a scope', ({ rain }) => {
    rain['x-scope'] = 'Forecast';
  }],
  ['gets a scope from the caller’s wording', ({ caller }) => {
    caller.contexts = { Measured: ['observed'] };
  }],
  ['declares scopes that disagree', ({ rain, caller }) => {
    rain['x-scope'] = 'Forecast';
    caller.contexts = { Measured: ['observed'] };
  }],
  ['declares a null scope', ({ rain }) => {
    rain['x-scope'] = null as never;
  }],
  ['declares a scope that is a list', ({ rain }) => {
    rain['x-scope'] = ['Forecast'] as never;
  }],
];
it.each(declared)('refuses an output that %s when asked for none', (_, change) => {
  const f = fixture();
  change(f);
  expect(f.read).toThrow(refusal('incompatible_definition', 'scope'));
  expect(f.execute).not.toHaveBeenCalled();
});

// The publisher contract tells publishers that a scope in these places does nothing.
it.each(['holder', 'operation', 'allOf', 'oneOf'])('ignores a scope declared on the %s', place => {
  const { get, observed, rain, read } = fixture();
  const forecast = { 'x-scope': 'Forecast' };
  if (place.endsWith('Of')) Object.assign(rain, { [place]: [forecast] });
  else Object.assign(place === 'holder' ? observed : get, forecast);
  expect(read()).toEqual({ amount: 13 });
});

it.each(['number', undefined])('refuses a scope inside an anyOf beside the type %s', type => {
  const { rain, read, execute } = fixture();
  const anyOf = [{ type: 'number', 'x-scope': 'Forecast' }, { type: 'null' }];
  Object.assign(rain, { type, anyOf });
  expect(read).toThrow(refusal('incompatible_definition', 'representation'));
  expect(execute).not.toHaveBeenCalled();
});

it('refuses a tie between two undeclared outputs', () => {
  const { observed, rain, read, execute } = fixture();
  observed.properties.second = { ...rain, 'x-identity': { id: 'second', version: '1' } };
  expect(read).toThrow(refusal('ambiguous_match', 'output'));
  expect(execute).not.toHaveBeenCalled();
});

it('tells an undeclared output from a declared one with the same label and unit', () => {
  const { observed, rain, caller, read } = fixture();
  // First in the document, so taking the first match would return it.
  observed.properties = { declared: { ...rain, 'x-scope': 'Observed' }, rain };
  expect(read()).toEqual({ amount: 13 });
  caller.outputs.push({ ...caller.outputs[0], name: 'observed', scope: 'Observed' });
  expect(read()).toEqual({ amount: 13, observed: 99 });
});

it.each([true, false])('refuses an output that gains a scope, ID known=%s', known => {
  const { doc, rain, read, execute } = fixture();
  if (!known) delete rain['x-identity'];
  expect(read()).toEqual({ amount: 13 });
  rain['x-scope'] = 'Observed';
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  expect(execute).toHaveBeenCalledTimes(1);
});

it('remembers that a known ID was read with no scope', () => {
  const { doc, observed, rain, read, execute } = fixture();
  expect(read()).toEqual({ amount: 13 });
  const { id } = rain['x-identity']!;
  observed.properties.declared = {
    ...rain,
    'x-scope': 'Forecast',
    'x-identity': { id, version: '2' },
  };
  rain['x-identity'] = { id: 'replacement', version: '1' };
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(execute).toHaveBeenCalledTimes(1);
});

it.each([undefined, 5])('refuses a request whose scope is %s', scope => {
  const { doc, rain, caller, read, execute } = fixture();
  const binding = propose(caller, doc, new Map());
  const [{ scope: _, ...unscoped }] = binding.outputs;
  // No request can match this output, so nothing may be read from it.
  rain['x-scope'] = 5 as never;
  caller.outputs[0].scope = scope as never;
  expect(read).toThrow(refusal('invalid_request', 'scope'));
  expect(() => propose(caller, doc, new Map())).toThrow(refusal('invalid_request', 'scope'));
  // A proposal that also leaves the scope out is not to blame.
  const proposal = { ...binding, outputs: [unscoped] } as never;
  expect(() => validate(caller, doc, new Map(), proposal)).toThrow(
    refusal('invalid_request', 'scope'),
  );
  expect(execute).not.toHaveBeenCalled();
});

it('uses a catalog fact only for the scope it names, including none', () => {
  const { doc, rain, caller } = fixture();
  rain.title = 'Gauge catch';
  const fact: Alias = {
    provider: 'A',
    contractVersion: 'v1',
    operationId: 'readRain',
    kind: 'output',
    scope: null,
    ...rain['x-identity']!,
    alias: 'Precipitation amount',
  };
  const query = symbolic(caller);
  const { binding, facts } = catalog(doc, [fact])(query)!;
  const checked = validate(caller, doc, new Map(), binding, facts);
  expect(checked.usedCatalog).toBe(true);
  expect(checked.decode({ observed: { rain: 13 } })).toEqual({ amount: 13 });
  const other = [{ ...fact, scope: 'Observed' }];
  expect(catalog(doc, other)(query)).toBeNull();
  expect(() => validate(caller, doc, new Map(), binding, other)).toThrow(refusal('no_match'));
});
