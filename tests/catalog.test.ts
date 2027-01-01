import { expect, it } from '@jest/globals';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import { interpretive } from '../dev_docs/research/experiments/weather/publications';
import { type Alias, catalog, offline, propose, session, symbolic, validate } from '../src';
import { refusal } from './failure';
import { interpretiveKey, responses } from './keys';

const gauge: Alias = {
  provider: 'B',
  contractVersion: 'r2',
  operationId: 'readTotals',
  kind: 'output',
  scope: 'Observed',
  id: 'b05',
  version: '1',
  alias: 'Precipitation amount',
};
const query = symbolic(requirement);
const lookup = catalog(interpretive, [gauge]);

it('projects a symbolic query and validates the returned evidence independently', () => {
  expect(query).not.toHaveProperty('allowedProviders');
  for (const input of Object.values(query.inputs)) expect(input).not.toHaveProperty('value');
  expect(() => propose(requirement, interpretive, new Map())).toThrow(
    refusal('no_match', 'output'),
  );
  const answer = lookup(query)!;
  const checked = validate(requirement, interpretive, new Map(), answer.binding, answer.facts);
  expect(checked.usedCatalog).toBe(true);
  expect(checked.request).toEqual(interpretiveKey.request);
  expect(checked.decode(responses.interpretive)).toEqual({ amount: 49 });
  expect(() =>
    validate(
      { ...requirement, allowedProviders: ['A'] },
      interpretive,
      new Map(),
      answer.binding,
      answer.facts,
    )
  ).toThrow(refusal('permission_denied'));
});

it.each(
  [
    [{ contractVersion: 'r1' }, 'stale_binding'],
    [{ provider: 'A' }, 'invalid_proposal'],
    [{ operationId: 'other' }, 'no_match'],
    [{ version: '2' }, 'no_match'],
    [{ scope: 'Forecast' }, 'no_match'],
    [{ id: 'unknown' }, 'no_match'],
  ] as const,
)('rejects mismatched alias metadata %j', (change, code) => {
  const facts = [{ ...gauge, ...change }];
  expect(catalog(interpretive, facts)(query)).toBeNull();
  expect(() => validate(requirement, interpretive, new Map(), lookup(query)!.binding, facts))
    .toThrow(refusal(code));
});

it('counts UTF-8 bytes and reuses only the binding for repeated reads', () => {
  const doc = structuredClone(interpretive);
  doc.paths['/totals/{sensor}'].get.description = 'é 雨 🌧';
  const caller = structuredClone(requirement);
  caller.outputs[0].label = 'Gauge catch';
  const client = session();
  let total = 0;
  const source = offline(() => doc, () => ({ observed: { total: ++total } }));
  expect(client.read('B', source, caller)).toEqual({ amount: 1 });
  expect(client.read('B', source, caller)).toEqual({ amount: 2 });
  expect(client.counts).toMatchObject({
    hits: 1,
    dispatches: 2,
    discoveryBytes: Buffer.byteLength(JSON.stringify(doc)),
  });
});

it('resolves renamed operations and inputs only with matching catalog facts', () => {
  const doc = structuredClone(interpretive);
  const get = doc.paths['/totals/{sensor}'].get;
  get.summary = 'Water data';
  get.parameters[0].description = 'Instrument';
  const shared = { provider: 'B', contractVersion: 'r2', operationId: 'readTotals', version: '1' };
  const facts: Alias[] = [
    gauge,
    { ...shared, kind: 'operation', id: 'b01', alias: 'Hourly precipitation' },
    { ...shared, kind: 'input', id: 'b02', alias: 'Station' },
  ];
  const answer = catalog(doc, facts)(query)!;
  const checked = validate(requirement, doc, new Map(), answer.binding, answer.facts);
  expect(checked.request).toEqual(interpretiveKey.request);
  expect(checked.proof.operation).toBe('catalog');
  expect(checked.proof.inputs.station).toBe('catalog');
  // No fact can give this input a parameter whose current or earlier label names another input.
  const renamed = { description: 'Interval finish', 'x-earlier-labels': ['Interval end'] };
  for (const labels of [{ description: 'Interval end' }, renamed]) {
    Object.assign(get.parameters[0], labels);
    expect(catalog(doc, facts)(query)).toBeNull();
    expect(() => validate(requirement, doc, new Map(), answer.binding, answer.facts)).toThrow(
      refusal('incompatible_definition', 'station'),
    );
  }
});

it('refuses an optional parameter that catalog facts name as an input', () => {
  const doc = structuredClone(interpretive);
  // A header cannot carry an input, so only the rule for what is left out can notice this one.
  const other = { name: 'x-gauge', in: 'header', 'x-identity': { id: 'b09', version: '1' } };
  doc.paths['/totals/{sensor}'].get.parameters.push(other as never);
  const facts: Alias[] = [gauge, { ...gauge, kind: 'input', id: 'b09', alias: 'Station' }];
  const { binding } = catalog(doc, facts)(query)!;
  expect(validate(requirement, doc, new Map(), binding, [gauge]).request)
    .toEqual(interpretiveKey.request);
  expect(() => validate(requirement, doc, new Map(), binding, facts)).toThrow(
    refusal('ambiguous_match', 'station'),
  );
});

it('separates a miss from a fault while searching', () => {
  expect(catalog(interpretive, [])(query)).toBeNull();
  const fault = new RangeError('bug');
  const faulty = Object.defineProperty({ ...interpretive }, 'paths', {
    get() {
      throw fault;
    },
  });
  expect(() => catalog(faulty, [gauge])(query)).toThrow(fault);
});
