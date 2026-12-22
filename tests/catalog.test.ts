import { expect, it } from '@jest/globals';
import { requirement } from '../experiments/weather/client/requirement';
import { interpretive } from '../experiments/weather/publications';
import { type Alias, catalog, offline, propose, session, symbolic, validate } from '../src';
import { interpretiveKey, responses } from './keys';

const gauge: Alias = {
  provider: 'B',
  revision: 'r2',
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
  expect(() => propose(requirement, interpretive, new Map())).toThrow('unresolved output');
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
  ).toThrow('unauthorized provider');
});

it.each([
  { revision: 'r1' },
  { provider: 'A' },
  { operationId: 'other' },
  { version: '2' },
  { scope: 'Forecast' },
  { id: 'unknown' },
])('rejects mismatched alias metadata %j', change => {
  const facts = [{ ...gauge, ...change }];
  expect(catalog(interpretive, facts)(query)).toBeNull();
  expect(() => validate(requirement, interpretive, new Map(), lookup(query)!.binding, facts))
    .toThrow();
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
