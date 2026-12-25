import { describe, expect, it } from '@jest/globals';
import { original, reading, requirement } from '../dev_docs/research/experiments/overhead/fixtures';
import {
  originalClient,
  type Values,
} from '../dev_docs/research/experiments/overhead/hand-written';
import { count, probe, scenarios } from '../dev_docs/research/experiments/overhead/harness';
import { differences, summarize, time } from '../dev_docs/research/experiments/overhead/timing';
import { catalog, offline, session, symbolic, validate } from '../src';
import { originalKey, revisedKey } from './keys';

const steps = 4;
const start = '2030-05-10T08:00:00Z';
const end = '2030-05-10T09:00:00Z';
const usual = { ...originalKey.request, provider: 'A', expectedContractVersion: 'v1' };
const at = (code: number) => ({ ...usual, path: '/stations/S' + code + '/rain' });
const between = (from: string, until: string) => ({ ...usual, query: { from, until } });
const stations = [1001, 1002, 1003, 1004].map(at);
const reissued = { ...usual, expectedContractVersion: 'v1-reissued' };
const moved = { ...revisedKey.request, provider: 'A', expectedContractVersion: 'v2' };

const same = Array(steps).fill(usual);
const single = (n: number): Values => ({ amount: n });
const several = (n: number): Values => ({
  amount: n,
  snow: n + 0.25,
  nextAmount: n + 0.125,
  nextSnow: n + 0.0625,
});
// The refused GET names the old contract version, then the retry names the current one.
const reissues = [usual, reissued, reissued, usual, usual, reissued, reissued, usual];

type Expected = { requests: unknown[]; primed: number; value?: (n: number) => Values };
const stable: Record<string, Expected> = {
  cold: { requests: same, primed: 0 },
  'cold-multiple': { requests: same, primed: 0, value: several },
  warm: { requests: same, primed: 1 },
  'warm-multiple': { requests: same, primed: 1, value: several },
  station: { requests: stations, primed: 1 },
  interval: {
    requests: [
      between('2030-05-10T09:00:00Z', '2030-05-10T10:00:00Z'),
      between('2030-05-10T10:00:00Z', '2030-05-10T11:00:00Z'),
      between('2030-05-10T11:00:00Z', '2030-05-10T12:00:00Z'),
      between('2030-05-10T12:00:00Z', '2030-05-10T13:00:00Z'),
    ],
    primed: 1,
  },
  'station-multiple': { requests: stations, primed: 1, value: several },
};
const drifting: Record<string, Expected> = {
  'drift-reissued': { requests: reissues, primed: 1 },
  'drift-moved': {
    requests: [usual, moved, moved, usual, usual, moved, moved, usual],
    primed: 1,
  },
  'drift-retained-100': { requests: reissues, primed: 100 },
};

it('covers every scenario the measurement runs', () => {
  expect(Object.keys({ ...stable, ...drifting }).sort()).toEqual(Object.keys(scenarios).sort());
});

// The provider numbers its executions, so a reused or skipped result breaks the sequence.
function sequence({ primed, value = single }: Expected) {
  return Array.from({ length: steps }, (_, i) => value(primed + i + 1));
}

it.each(Object.entries(stable))(
  '%s: one fresh GET per read of a stable contract',
  (name, expected) => {
    const hand = count(name, 'handWritten', steps);
    const client = count(name, 'session', steps);
    for (const arm of [hand, client]) {
      expect(arm.requests).toEqual(expected.requests);
      expect(arm.values).toEqual(sequence(expected));
      expect(arm.totals.executions).toBe(steps);
    }
    // Only a new client discovers. The cold and drift rows show this counter can move.
    expect(client.totals.discoveries).toBe(name.startsWith('cold') ? steps : 0);
    expect(client.totals.assisted).toBe(0);
    expect(client.totals.validations).toBeGreaterThanOrEqual(steps);
  },
);

it.each(Object.entries(drifting))(
  '%s: one refused GET, one discovery, one read',
  (name, expected) => {
    const hand = count(name, 'handWritten', steps);
    const client = count(name, 'session', steps);
    // The moved contract reads another field, whose readings end in a half.
    const values = name === 'drift-moved'
      ? [{ amount: 2.5 }, { amount: 3 }, { amount: 4.5 }, { amount: 5 }]
      : sequence(expected);
    for (const arm of [hand, client]) {
      expect(arm.requests).toEqual(expected.requests);
      expect(arm.values).toEqual(values);
    }
    expect(client.totals).toMatchObject({ discoveries: steps, executions: steps, assisted: 0 });
  },
);

// These follow from the cache keeping one entry per output, whatever the input values. Change
// them only with that policy. The last scenario reads 100 stations before the first drift.
it.each([
  ['warm', 1, 0],
  ['warm-multiple', 4, 0],
  ['station', 1, 0],
  ['interval', 1, 0],
  ['station-multiple', 4, 0],
  ['drift-retained-100', 1, steps],
])('%s: holds %i entries after %i revalidations', (name, held, revalidations) => {
  const { retained, totals } = count(name, 'session', steps);
  expect(totals.revalidations).toBe(revalidations);
  expect(retained()).toBe(held);
});

it('counts catalog assistance when a caller asks for it', () => {
  const doc = structuredClone(original);
  const get = doc.paths['/stations/{code}/rain'].get;
  get.summary = 'Gauge readout';
  const answer = catalog(doc, [{
    kind: 'operation',
    provider: 'A',
    contractVersion: 'v1',
    operationId: get.operationId,
    alias: requirement.operation,
    ...get['x-identity']!,
  }])(symbolic(requirement));
  if (!answer) throw Error('fixture');
  const seen = probe(() => {
    validate(requirement, doc, new Map(), answer.binding, answer.facts);
  });
  expect(seen).toMatchObject({ validations: 1, assisted: 1 });
});

describe('the hand-written client accepts and refuses what a session does', () => {
  const inputs = { station: 'S17', start, end };
  function both(reply: { contractVersion?: string; body?: unknown }, station = 'S17') {
    const source = { ...offline(() => original, () => undefined), dispatch: () => reply };
    const caller = {
      ...requirement,
      inputs: { ...requirement.inputs, station: { ...requirement.inputs.station, value: station } },
    };
    const outcome = (read: () => Values) => {
      try {
        return read();
      } catch {
        return 'refused';
      }
    };
    return [
      outcome(() => originalClient(source, 'v1')({ ...inputs, station })),
      outcome(() => session().read('A', source, caller)),
    ];
  }
  const body = (rain: unknown) => ({ contractVersion: 'v1', body: { observed: { rain } } });

  it.each([
    ['zero', body(0), { amount: 0 }],
    ['null', body(null), 'refused'],
    ['a string', body('13'), 'refused'],
    ['an infinite number', body(Infinity), 'refused'],
    ['a missing field', { contractVersion: 'v1', body: { observed: {} } }, 'refused'],
    ['another contract version', { ...body(13), contractVersion: 'v2' }, 'refused'],
    ['no contract version', { body: { observed: { rain: 13 } } }, 'refused'],
  ])('%s', (_, reply, expected) => {
    expect(both(reply)).toEqual([expected, expected]);
  });

  it.each(['', '.', '..'])('station %j', station => {
    expect(both({ contractVersion: 'v1', body: reading(1) }, station)).toEqual([
      'refused',
      'refused',
    ]);
  });
});

it('alternates which arm goes first, drops warmup and pairs batches by index', () => {
  const order: string[] = [];
  let now = 0n;
  const arm = (name: string, cost: bigint) => () => {
    order.push(name);
    now += 1000n;
    return {
      steps: 2,
      step() {
        now += cost;
        return 1;
      },
    };
  };
  const samples = time(
    { a: arm('a', 10n), b: arm('b', 25n) },
    { warmup: 1, batches: 3 },
    () => now,
  );
  expect(order).toEqual(['a', 'b', 'b', 'a', 'a', 'b', 'b', 'a']);
  expect(samples).toEqual({ a: [10, 10, 10], b: [25, 25, 25] });
  expect(differences(samples.b, samples.a)).toEqual([15, 15, 15]);
  expect(summarize([50, 10, 40, 20, 30])).toEqual({
    p5: 12,
    p25: 20,
    median: 30,
    p75: 40,
    p95: 48,
  });
});
