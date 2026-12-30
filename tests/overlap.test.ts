import { expect, it } from '@jest/globals';
import * as fc from 'fast-check';
import { setImmediate } from 'node:timers/promises';
import {
  type AsyncProvider,
  type HeldReply,
  offline,
  type Prior,
  propose,
  type Publication,
  ReadError,
  type Request,
  type Requirement,
  session,
  validate,
} from '../src';

const name = 'Rain office';
const versions = ['original', 'moved', 'rerouted', 'swapped'] as const;
type Version = typeof versions[number];

function publication(version: Version, title = name): Publication {
  const field = (label: string, id: string) => ({
    type: 'number' as const,
    title: label,
    description: 'Unit: mm',
    'x-identity': { id, version: '1' },
    'x-scope': 'Observed',
  });
  const properties: Record<string, ReturnType<typeof field>> = version === 'swapped'
    ? { rain: field('Rain', 'other'), wet: field('Damp', 'rain') }
    : { [version === 'moved' ? 'wet' : 'rain']: field('Rain', 'rain') };
  return {
    openapi: '3.1.0',
    info: { title, version },
    paths: {
      [version === 'rerouted' ? '/hourly/{station}' : '/rain/{station}']: {
        get: {
          operationId: 'rain',
          summary: 'Hourly rain',
          parameters: [
            {
              name: 'station',
              in: 'path',
              description: 'Station',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'OK',
              content: { 'application/json': { schema: { type: 'object', properties } } },
            },
          },
        },
      },
    },
  };
}

function requirement(station = 'S1'): Requirement {
  return {
    allowedProviders: [name],
    operation: 'Hourly rain',
    inputs: { station: { label: 'Station', type: 'string', value: station } },
    mediaType: 'application/json',
    outputs: [{
      name: 'amount',
      label: 'Rain',
      scope: 'Observed',
      type: 'number' as const,
      unit: 'mm',
    }],
  };
}

type Values = Record<string, number | null>;
type Outcome = { value: Values } | { error: unknown };

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function observe(promise: Promise<Values>) {
  let result: Outcome | undefined;
  void promise.then(value => result = { value }, error => result = { error });
  return () => result;
}

function host() {
  const contracts: ReturnType<typeof pending<Publication>>[] = [];
  const replies: (ReturnType<typeof pending<HeldReply>> & { request: Request })[] = [];
  const client = session();
  const source: AsyncProvider = {
    discover() {
      const download = pending<Publication>();
      contracts.push(download);
      return download.promise;
    },
    dispatch(request) {
      const reply = pending<HeldReply>();
      replies.push({ ...reply, request });
      return reply.promise;
    },
  };
  const start = (c = requirement()) => observe(client.readAsync(name, source, c));
  return { contracts, replies, client, source, start };
}

const original = publication('original');
const moved = publication('moved');
const swapped = publication('swapped');
function reply(contractVersion: Version, rain = 11, wet = 22): HeldReply {
  return { contractVersion, body: { rain, wet } };
}
const value = (amount: number): Outcome => ({ value: { amount } });
const failure = (code: string, fields = {}) => ({
  error: expect.objectContaining({ code, ...fields }),
});

it('shares the first download and reads replies that still fit in either delivery order', async () => {
  const { start, contracts, replies } = host();
  const first = start();
  const second = start(requirement('S2'));
  expect(contracts.length).toBe(1);
  expect(replies.length).toBe(0);
  contracts[0].resolve(original);
  await setImmediate();
  expect(replies.map(({ request }) => request.path)).toEqual(['/rain/S1', '/rain/S2']);
  replies[1].resolve(reply('original', 20));
  replies[0].resolve(reply('original', 10));
  await setImmediate();
  expect([first(), second()]).toEqual([value(10), value(20)]);
});

it('reads a field selected by an ID taught while the reply was waiting', async () => {
  const { start, contracts, replies, client } = host();
  const read = start();
  contracts[0].resolve(swapped);
  await setImmediate();
  client.readReply(name, original, {
    operationId: 'rain',
    outputs: requirement().outputs,
  }, reply('original'));
  replies[0].resolve(reply('swapped'));
  await setImmediate();
  expect(read()).toEqual(value(22));
});

it('refuses a waiting reply when two learned IDs now fit', async () => {
  const { start, contracts, replies, client } = host();
  const lesson = start();
  const read = start();
  contracts[0].resolve(swapped);
  await setImmediate();
  replies[0].resolve(reply('swapped'));
  await setImmediate();
  expect(lesson()).toEqual(value(11));
  client.readReply(name, original, {
    operationId: 'rain',
    outputs: requirement().outputs,
  }, reply('original'));
  replies[1].resolve(reply('swapped'));
  await setImmediate();
  expect(read()).toEqual(failure('stale_reply'));
});

it.each(['moved', 'rerouted'] as const)(
  'checks a reply from the %s contract against the request that was sent',
  async version => {
    const { start, contracts, replies } = host();
    const late = start();
    const changed = start();
    contracts[0].resolve(original);
    await setImmediate();
    replies[1].resolve(reply(version));
    await setImmediate();
    const joined = start();
    expect(replies.length).toBe(2);
    expect(contracts.length).toBe(2);
    contracts[1].resolve(publication(version));
    await setImmediate();
    expect(changed()).toEqual(version === 'moved' ? value(22) : failure('stale_reply'));
    expect(replies[2].request.expectedContractVersion).toBe(version);
    replies[0].resolve(reply('original'));
    replies[2].resolve(reply(version));
    await setImmediate();
    expect(late()).toEqual(failure('stale_reply'));
    expect(joined()).toEqual(value(version === 'moved' ? 22 : 11));
    expect(contracts.length).toBe(2);
  },
);

it('reads a reply from the held contract while a refresh is waiting', async () => {
  const { start, contracts, replies } = host();
  const held = start();
  const changed = start();
  contracts[0].resolve(original);
  await setImmediate();
  replies[1].resolve(reply('moved'));
  await setImmediate();
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(held()).toEqual(value(11));
  expect(changed()).toBeUndefined();
  contracts[1].resolve(moved);
  await setImmediate();
  expect(changed()).toEqual(value(22));
});

it('shares a failed refresh with new reads and reports whether each sent a request', async () => {
  const { start, contracts, replies } = host();
  const changed = start();
  contracts[0].resolve(original);
  await setImmediate();
  replies[0].resolve({});
  await setImmediate();
  const joined = start();
  const cause = new Error('offline');
  contracts[1].reject(cause);
  await setImmediate();
  expect(changed()).toEqual(
    failure('provider_failed', { stage: 'refresh', dispatched: true, cause }),
  );
  expect(joined()).toEqual(
    failure('provider_failed', { stage: 'discover', dispatched: false, cause }),
  );
  const next = start();
  expect(contracts.length).toBe(3);
  contracts[2].resolve(moved);
  await setImmediate();
  replies[1].resolve(reply('moved'));
  await setImmediate();
  expect(next()).toEqual(value(22));
});

it('lets a read use its contract while another requirement looks for a newer one', async () => {
  const { start, contracts, replies } = host();
  const absent = { ...requirement(), operation: 'Daily rain' };
  const refused = start(absent);
  contracts[0].resolve(original);
  await setImmediate();
  expect(refused()).toEqual(failure('no_match'));
  const searching = start(absent);
  const usable = start();
  expect(contracts.length).toBe(2);
  expect(replies.length).toBe(1);
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(usable()).toEqual(value(11));
  expect(searching()).toBeUndefined();
});

it('does not block other reads when dispatch fails or never settles', async () => {
  const { start, contracts, replies } = host();
  const hung = start();
  const fails = start();
  const works = start();
  contracts[0].resolve(original);
  await setImmediate();
  const cause = new Error('request timeout');
  replies[1].reject(cause);
  replies[2].resolve(reply('original'));
  await setImmediate();
  expect(hung()).toBeUndefined();
  expect(fails()).toEqual(failure('provider_failed', { stage: 'dispatch', cause }));
  expect(works()).toEqual(value(11));
  expect(replies.length).toBe(3);
});

it('leaves all reads needing discovery waiting for a hung download', async () => {
  const { start, contracts, replies } = host();
  const first = start();
  const second = start();
  await setImmediate();
  expect(contracts.length).toBe(1);
  expect(replies.length).toBe(0);
  expect([first(), second()]).toEqual([undefined, undefined]);
});

it('shares a thrown discovery failure and forgets it for the next read', async () => {
  const client = session();
  const cause = new Error('offline');
  let calls = 0;
  const source: AsyncProvider = {
    discover() {
      if (++calls === 1) throw cause;
      return original;
    },
    dispatch() {
      return reply('original');
    },
  };
  const first = observe(client.readAsync(name, source, requirement()));
  const second = observe(client.readAsync(name, source, requirement()));
  await setImmediate();
  expect([first(), second()]).toEqual([
    failure('provider_failed', { cause }),
    failure('provider_failed', { cause }),
  ]);
  expect(calls).toBe(1);
  expect(await client.readAsync(name, source, requirement())).toEqual({ amount: 11 });
  expect(calls).toBe(2);
});

it('rejects a dispatch that throws before returning a promise', async () => {
  const client = session();
  const cause = new Error('offline');
  const result = observe(client.readAsync(name, {
    discover: () => original,
    dispatch() {
      throw cause;
    },
  }, requirement()));
  await setImmediate();
  expect(result()).toEqual(failure('provider_failed', { stage: 'dispatch', cause }));
});

it('uses the original requirement and checks current permission at each wait', async () => {
  const { start, contracts, replies } = host();
  const withdrawn = requirement();
  const changed = requirement();
  const refused = start(withdrawn);
  const snapshot = start(changed);
  withdrawn.allowedProviders = [];
  changed.inputs.station.value = 'S9';
  changed.outputs[0].label = 'Snow';
  contracts[0].resolve(original);
  await setImmediate();
  expect(refused()).toEqual(failure('permission_denied', { dispatched: false }));
  expect(replies.map(({ request }) => request.path)).toEqual(['/rain/S1']);
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(snapshot()).toEqual(value(11));
  const live = requirement();
  const untilReply = start(live);
  live.allowedProviders = [];
  replies[1].resolve(reply('moved'));
  await setImmediate();
  expect(untilReply()).toEqual(failure('stale_reply'));
  const next = start(live);
  await setImmediate();
  expect(next()).toEqual(failure('permission_denied'));
  expect(contracts.length).toBe(1);
  expect(replies.length).toBe(2);
  const allowed = start();
  expect(contracts.length).toBe(2);
  expect(replies.length).toBe(2);
  contracts[1].resolve(moved);
  await setImmediate();
  replies[2].resolve(reply('moved'));
  await setImmediate();
  expect(allowed()).toEqual(value(22));
});

it('does not send a waiting read after a synchronous read replaces and then invalidates the contract', async () => {
  const { start, client, contracts, replies } = host();
  const waiting = start();
  const cause = new Error('synchronous outage');
  let discovers = 0;
  expect(() =>
    client.read(name, {
      discover() {
        if (++discovers === 1) return moved;
        throw cause;
      },
      dispatch: () => reply('rerouted'),
    }, requirement())
  ).toThrow(expect.objectContaining({ code: 'provider_failed', stage: 'refresh' }));
  contracts[0].resolve(original);
  await setImmediate();
  expect(waiting()).toEqual(failure('stale_reply', { dispatched: false }));
  expect(replies.length).toBe(0);
});

it('lets a synchronous provider serve readAsync and prefers a contract installed by read during discovery', async () => {
  const { start, client, contracts, replies } = host();
  const waiting = start();
  const source = offline(() => moved, () => ({ wet: 22 }));
  expect(client.read(name, source, requirement())).toEqual({ amount: 22 });
  contracts[0].resolve(original);
  await setImmediate();
  expect(replies[0].request.expectedContractVersion).toBe('moved');
  replies[0].resolve(reply('moved'));
  await setImmediate();
  expect(waiting()).toEqual(value(22));
  expect(await client.readAsync(name, source, requirement())).toEqual({ amount: 22 });
});

it('reports an invalid publication at the stage that needed it', async () => {
  const { start, contracts, replies } = host();
  const wrong = start();
  contracts[0].resolve(publication('original', 'Another office'));
  await setImmediate();
  expect(wrong()).toEqual(failure('invalid_publication', { stage: 'discover' }));
  const changed = start();
  contracts[1].resolve(original);
  await setImmediate();
  replies[0].resolve(reply('moved'));
  await setImmediate();
  contracts[2].resolve(publication('moved', 'Another office'));
  await setImmediate();
  expect(changed()).toEqual(failure('invalid_publication', { stage: 'refresh' }));
});

it('discards a bodyless reply even when discovery finds the version it named', async () => {
  const { start, contracts, replies } = host();
  const declined = start();
  contracts[0].resolve(original);
  await setImmediate();
  replies[0].resolve({ contractVersion: 'moved' });
  await setImmediate();
  contracts[1].resolve(moved);
  await setImmediate();
  expect(declined()).toEqual(failure('stale_reply'));
  expect(replies.length).toBe(1);
});

it('checks permission again if a proposer changes it just before dispatch', async () => {
  const caller = requirement();
  const client = session((...args) => {
    caller.allowedProviders = [];
    return propose(...args);
  });
  let sent = false;
  const read = observe(client.readAsync(name, {
    discover: () => original,
    dispatch() {
      sent = true;
      return reply('original');
    },
  }, caller));
  await setImmediate();
  expect(read()).toEqual(failure('permission_denied'));
  expect(sent).toBe(false);
});

// The host sees requests, publications and replies. Compute expectations with fresh proposals
// and keep only the identities from replies the oracle decoded successfully.
function oracle() {
  const history: Prior = new Map();
  return {
    select(doc: Publication, c: Requirement) {
      return validate(c, doc, history, propose(c, doc, history));
    },
    decode(checked: ReturnType<typeof validate>, incoming: HeldReply) {
      const values = checked.decode(incoming.body);
      for (const [id, meaning] of checked.identities) history.set(id, meaning);
      return { value: values };
    },
  };
}

const schedules = fc.record({
  initial: fc.constantFrom<Version>('original', 'original', 'swapped', 'rerouted'),
  next: fc.constantFrom(...versions),
  delivery: fc.constantFrom('before', 'during', 'after'),
  first: fc.nat(1),
  permission: fc.boolean(),
  dispatchFails: fc.boolean(),
  sync: fc.constantFrom('none', 'none', 'teach', 'invalidate'),
  station: fc.integer({ min: 10, max: 99 }),
  rain: fc.integer({ min: 1, max: 99 }),
  wet: fc.integer({ min: 100, max: 199 }),
});

it('reads what a fresh proposal allows under randomly ordered deliveries', async () => {
  const seed = Number(process.env.OVERLAP_SEED ?? 118);
  const runs = Number(process.env.OVERLAP_RUNS ?? 800);
  const path = process.env.OVERLAP_PATH;
  const reached = { overtaken: 0, shared: 0, followed: 0, withdrawn: 0, failed: 0, invalidated: 0 };
  const cause = new Error('transport failed');
  await fc.assert(
    fc.asyncProperty(schedules, async order => {
      const { start, client, contracts, replies } = host();
      const fresh = oracle();
      let held = publication(order.initial);
      const published = publication(order.next);
      const callers = [requirement(), requirement('S' + order.station)];
      const reads = callers.map(start);
      expect(contracts.length).toBe(1);
      reached.shared++;
      if (order.sync === 'invalidate') {
        let discovers = 0;
        expect(() =>
          client.read(name, {
            discover() {
              if (++discovers === 1) return held;
              throw cause;
            },
            dispatch: () => reply(order.initial === 'moved' ? 'original' : 'moved'),
          }, requirement())
        ).toThrow(ReadError);
        contracts[0].resolve(published);
        await setImmediate();
        expect(replies.length).toBe(0);
        for (const read of reads) {
          expect(read()).toEqual(failure('stale_reply', { dispatched: false }));
        }
        reached.invalidated++;
        return;
      }
      const lead = order.first;
      const peer = 1 - lead;
      if (order.permission) callers[peer].allowedProviders = [];
      contracts[0].resolve(held);
      await setImmediate();
      const sent = new Map<number, Request>();
      let cursor = 0;
      for (const [index, c] of callers.entries()) {
        if (!c.allowedProviders.length) {
          expect(reads[index]()).toEqual(failure('permission_denied', { dispatched: false }));
          reached.withdrawn++;
        } else {
          const request = {
            ...fresh.select(held, c).request,
            provider: name,
            expectedContractVersion: order.initial,
          };
          expect(replies[cursor]?.request).toEqual(request);
          sent.set(index, request);
          cursor++;
        }
      }
      expect(replies.length).toBe(cursor);
      if (order.sync === 'teach') {
        // A synchronous read serves the already held contract and teaches an ID during dispatch.
        const incoming = reply(order.initial, order.rain, order.wet);
        expect({
          value: client.read(name, offline(() => held, () => incoming.body), requirement()),
        })
          .toEqual(fresh.decode(fresh.select(held, requirement()), incoming));
      }
      const at = (index: number) => replies[order.permission ? 0 : index];
      async function give(index: number, version: Version) {
        const incoming = reply(version, order.rain + index, order.wet + index);
        at(index).resolve(incoming);
        await setImmediate();
        if (index === lead && version !== order.initial) {
          expect(contracts.length).toBe(2);
          expect(reads[index]()).toBeUndefined();
          return incoming;
        }
        check(index, incoming);
        return incoming;
      }
      function check(index: number, incoming: HeldReply) {
        let expected: ReturnType<typeof fresh.decode> | ReturnType<typeof failure> = failure(
          'stale_reply',
        );
        if (incoming.contractVersion === held.info.version) {
          const checked = fresh.select(held, callers[index]);
          const { method, path, query } = sent.get(index)!;
          if (JSON.stringify({ method, path, query }) === JSON.stringify(checked.request)) {
            expected = fresh.decode(checked, incoming);
            if (held.info.version !== order.initial) reached.followed++;
          }
        } else if (incoming.contractVersion === order.initial) {
          reached.overtaken++;
        }
        expect(reads[index]()).toEqual(expected);
      }
      const givePeer = async () => {
        if (order.permission) return;
        if (!order.dispatchFails) {
          await give(peer, order.initial);
          return;
        }
        at(peer).reject(cause);
        await setImmediate();
        expect(reads[peer]()).toEqual(failure('provider_failed', { stage: 'dispatch', cause }));
        reached.failed++;
      };
      if (order.delivery === 'before') await givePeer();
      const incoming = await give(lead, order.next);
      if (order.delivery === 'during') await givePeer();
      if (order.next !== order.initial) {
        held = published;
        contracts[1].resolve(published);
        await setImmediate();
        check(lead, incoming);
      }
      if (order.delivery === 'after') await givePeer();
      expect(contracts.length).toBe(order.next === order.initial ? 1 : 2);
      expect(replies.length).toBe(cursor);
    }),
    { seed, numRuns: runs, path },
  );
  if (process.env.OVERLAP_RUNS) console.log({ seed, runs, reached });
  if (!path) {
    const missed = Object.entries(reached).filter(([, times]) => times < 5);
    if (missed.length) {
      throw new Error(
        'Insufficient overlap coverage for seed ' + seed + ': ' + JSON.stringify(missed),
      );
    }
  }
}, 120_000);
