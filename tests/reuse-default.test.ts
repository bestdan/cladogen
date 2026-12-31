import { expect, it } from '@jest/globals';
import { evolve } from '../dev_docs/research/experiments/weather/evolving';
import { type Prior, propose, type Request, session, type UpdateSource } from '../src';
import { ask, attempt, plain, reply, search } from './reuse';

it(
  'reads what a fresh proposal from the same evidence would, whatever the cache holds (default proposer)',
  () => search('default'),
  3_600_000,
);

it('warms a session without teaching it and preserves bindings on an unchanged update', async () => {
  const doc = evolve('A', plain);
  const body = reply(doc, 'none');
  const observed = ask({ outputs: ['Observed'], alias: false }, 'S17');
  const forecast = ask({ outputs: ['Forecast'], alias: false }, 'S17');
  const histories: Prior[] = [];
  const client = session((c, publication, prior) => {
    histories.push(prior);
    return propose(c, publication, prior);
  });
  const source = {
    discover: () => doc,
    dispatch: () => body,
  };
  expect(await client.update('A', source)).toEqual({ changed: true, kept: 0, dropped: 0 });
  expect(client.counts.dispatches).toBe(0);
  expect(client.read('A', source, observed)).toEqual(
    session().read('A', source, observed),
  );
  expect(histories).toEqual([new Map()]);
  expect(client.counts.discoveries).toBe(1);
  expect(attempt(() => client.read('A', source, forecast))).toEqual({
    code: 'incompatible_definition',
  });

  const conditional: UpdateSource = {
    discover(knownVersion) {
      expect(knownVersion).toBe(doc.info.version);
      return 'unchanged';
    },
  };
  const sameVersion = evolve('A', { ...plain, extra: 'forecast', moved: true });
  sameVersion.info.version = doc.info.version;
  const before = { ...client.counts };
  for (const source of [conditional, { discover: () => sameVersion }]) {
    expect(await client.update('A', source)).toEqual({ changed: false, kept: 1, dropped: 0 });
  }
  expect(client.counts.revalidations).toBe(before.revalidations);
  expect(client.counts.dispatches).toBe(before.dispatches);
  expect(client.counts.discoveries).toBe(before.discoveries + 1);
  expect(client.read('A', {
    ...source,
    dispatch: request => {
      expect(request.path).toBe('/stations/S17/rain');
      return body;
    },
  }, observed)).toHaveProperty('Observed');
  expect(client.counts.hits).toBe(before.hits + 1);
  const refusedAt = client.counts.discoveries;
  expect(attempt(() => client.read('A', source, forecast))).toEqual({
    code: 'incompatible_definition',
  });
  expect(client.counts.discoveries).toBe(refusedAt + 1);
  const fresh = session();
  await expect(fresh.update('A', { discover: () => 'unchanged' })).rejects.toMatchObject({
    code: 'provider_failed',
    stage: 'discover',
    cause: { code: 'invalid_publication', stage: 'discover' },
  });
  const { discoveries } = fresh.counts;
  expect(fresh.read('A', source, observed)).toHaveProperty('Observed');
  expect(fresh.counts.discoveries).toBe(discoveries + 1);
});

it('rechecks each binding when an update changes the contract and agrees with discovery during a read', async () => {
  const first = evolve('A', { ...plain, extra: 'forecast' });
  const next = evolve('A', { ...plain, release: 2 });
  const observed = ask({ outputs: ['Observed'], alias: false }, 'S17');
  const forecast = ask({ outputs: ['Forecast'], alias: false }, 'S17');
  const both = { ...observed, outputs: [...observed.outputs, ...forecast.outputs] };
  const absent = { ...observed, operation: 'Daily weather' };
  let doc = first;
  let response = reply(first, 'none');
  const requests: Request[] = [];
  const source = {
    discover: () => doc,
    dispatch(request: Request) {
      requests.push(request);
      return response;
    },
  };
  const client = session();
  const comparison = session();
  for (const reader of [client, comparison]) {
    reader.read('A', source, both);
    expect(attempt(() => reader.read('A', source, absent))).toEqual({ code: 'no_match' });
  }
  doc = next;
  response = reply(next, 'none');
  const before = { ...client.counts };
  expect(await client.update('A', source)).toEqual({ changed: true, kept: 1, dropped: 1 });
  expect(client.counts.revalidations).toBe(before.revalidations + 2);
  expect(client.counts.dispatches).toBe(before.dispatches);

  // The comparison learns of the new version from a reply and refreshes.
  const counts = { ...client.counts };
  for (const wanted of [observed, forecast, absent]) {
    requests.length = 0;
    const result = attempt(() => client.read('A', source, wanted));
    const sent = requests.splice(0);
    expect(result).toEqual(attempt(() => comparison.read('A', source, wanted)));
    expect(sent).toEqual(requests.map(request => ({
      ...request,
      expectedContractVersion: next.info.version,
    })));
  }
  expect(client.counts.hits).toBe(counts.hits + 1);
  expect(client.counts.proposals).toBeGreaterThan(counts.proposals);
  expect(client.counts.discoveries).toBe(counts.discoveries);
});
