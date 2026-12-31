import { expect, it } from '@jest/globals';
import * as fc from 'fast-check';
import { getEventListeners } from 'node:events';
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
  type UpdateSource,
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
const errorOf = (result?: Outcome) => result && 'error' in result ? result.error : undefined;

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
  type Found = Publication | 'unchanged';
  const contracts: (ReturnType<typeof pending<Found>> & { known?: string })[] = [];
  const replies: (ReturnType<typeof pending<HeldReply>> & { request: Request })[] = [];
  const client = session();
  const source: AsyncProvider & UpdateSource = {
    discover(known?: string) {
      const download = pending<Found>();
      contracts.push({ ...download, known });
      // A host written in plain JavaScript could give `unchanged` to a read as well.
      return download.promise as Promise<Publication>;
    },
    dispatch(request) {
      const reply = pending<HeldReply>();
      replies.push({ ...reply, request });
      return reply.promise;
    },
  };
  const start = (c = requirement(), signal?: AbortSignal) =>
    observe(client.readAsync(name, source, c, { signal }));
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

it.each([true, false])(
  'shares startup discovery between reads and updates (update first: %s)',
  async updateFirst => {
    const { start, contracts, replies, client, source } = host();
    const first = updateFirst ? client.update(name, source) : undefined;
    const cancelled = new AbortController();
    const stopped = start(requirement(), cancelled.signal);
    const update = first ?? client.update(name, source);
    const joined = client.update(name, source);
    cancelled.abort('screen closed');
    await setImmediate();
    expect(stopped()).toEqual({ error: 'screen closed' });
    expect(contracts).toHaveLength(1);
    expect(replies).toHaveLength(0);
    expect(getEventListeners(cancelled.signal, 'abort')).toHaveLength(0);
    const waiting = start();
    expect(contracts).toHaveLength(1);
    expect(replies).toHaveLength(0);
    contracts[0].resolve(original);
    const installed = { changed: true, kept: 0, dropped: 0 };
    await expect(update).resolves.toEqual(installed);
    await expect(joined).resolves.toEqual(installed);
    await setImmediate();
    expect(replies).toHaveLength(1);
    replies[0].resolve(reply('original'));
    await setImmediate();
    expect(waiting()).toEqual(value(11));
  },
);

it('keeps reading during a background update and checks a late reply against the new contract', async () => {
  const { start, contracts, replies, client, source } = host();
  const startup = client.update(name, source);
  contracts[0].resolve(original);
  await startup;

  const update = client.update(name, source);
  const before = start();
  const late = start();
  expect(contracts).toHaveLength(2);
  expect(replies.map(({ request }) => request.expectedContractVersion)).toEqual([
    'original',
    'original',
  ]);
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(before()).toEqual(value(11));
  contracts[1].resolve(moved);
  await expect(update).resolves.toEqual({ changed: true, kept: 0, dropped: 1 });

  replies[1].resolve(reply('original'));
  const fresh = start();
  expect(replies[2].request.expectedContractVersion).toBe('moved');
  replies[2].resolve(reply('moved'));
  await setImmediate();
  expect(late()).toEqual(failure('stale_reply'));
  expect(fresh()).toEqual(value(22));
  expect(contracts).toHaveLength(2);
});

it('shares a failed update with reads that need discovery and keeps a usable contract', async () => {
  const { start, contracts, replies, client, source } = host();
  const cold = client.update(name, source);
  const waiting = start();
  const cause = new Error('offline');
  contracts[0].reject(cause);
  await expect(cold).rejects.toMatchObject({ code: 'provider_failed', stage: 'discover', cause });
  await setImmediate();
  expect(waiting()).toEqual(failure('provider_failed', { stage: 'discover', cause }));
  expect(replies).toHaveLength(0);

  const startup = client.update(name, source);
  contracts[1].resolve(original);
  await startup;
  const background = client.update(name, source);
  contracts[2].reject(cause);
  await expect(background).rejects.toMatchObject({ code: 'provider_failed', cause });
  const working = start();
  expect(contracts).toHaveLength(3);
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(working()).toEqual(value(11));

  const refresh = client.update(name, source);
  const drifted = start();
  replies[1].resolve(reply('moved'));
  await setImmediate();
  const next = start();
  expect(contracts).toHaveLength(4);
  expect(replies).toHaveLength(2);
  contracts[3].reject(cause);
  await expect(refresh).rejects.toMatchObject({ code: 'provider_failed', cause });
  await setImmediate();
  expect(drifted()).toEqual(
    failure('provider_failed', { stage: 'refresh', dispatched: true, cause }),
  );
  expect(next()).toEqual(
    failure('provider_failed', { stage: 'discover', dispatched: false, cause }),
  );
  start();
  expect(contracts).toHaveLength(5);
});

it('keeps a contract that no reply has contradicted when an update joins a download that fails', async () => {
  const { start, contracts, replies, client, source } = host();
  const startup = client.update(name, source);
  contracts[0].resolve(original);
  await startup;
  const absent = { ...requirement(), operation: 'Daily rain' };
  start(absent);
  const refused = start(absent);
  const update = client.update(name, source);
  expect(contracts).toHaveLength(2);
  const cause = new Error('offline');
  contracts[1].reject(cause);
  await expect(update).rejects.toMatchObject({ code: 'provider_failed', stage: 'discover', cause });
  await setImmediate();
  expect(refused()).toEqual(failure('provider_failed', { stage: 'discover', cause }));
  start();
  expect(replies).toHaveLength(1);
  expect(contracts).toHaveLength(2);
});

it.each<Publication | 'unchanged'>([
  'unchanged',
  original,
])(
  'believes that a contract is unchanged only if no reply has contradicted it since the question (%#)',
  async answer => {
    const { start, contracts, replies, client, source } = host();
    const startup = client.update(name, source);
    contracts[0].resolve(original);
    await startup;
    const drifted = start();
    const update = client.update(name, source);
    replies[0].resolve(reply('moved'));
    await setImmediate();
    contracts[1].resolve(answer);
    await expect(update).rejects.toMatchObject({ code: 'provider_failed', stage: 'discover' });
    await setImmediate();
    expect(drifted()).toEqual(failure('stale_reply'));

    // This question comes after the reply, so its answer can bring the contract back into use.
    const again = client.update(name, source);
    expect(contracts[2].known).toBe('original');
    contracts[2].resolve(answer);
    await expect(again).resolves.toEqual({ changed: false, kept: 0, dropped: 0 });
    start();
    expect(replies[1].request.expectedContractVersion).toBe('original');
    expect(contracts).toHaveLength(3);
  },
);

it('forgets every refusal when another contract arrives', async () => {
  const { start, contracts, replies } = host();
  const without = structuredClone(original);
  without.paths['/rain/{station}'].get!.summary = 'Hourly wind';
  const [first, second] = [start(requirement('S1')), start(requirement('S2'))];
  contracts[0].resolve(without);
  await setImmediate();
  expect(first()).toEqual(failure('no_match'));
  expect(second()).toEqual(failure('no_match'));
  start(requirement('S1'));
  contracts[1].resolve(moved);
  await setImmediate();
  start(requirement('S2'));
  expect(replies).toHaveLength(2);
  expect(contracts).toHaveLength(2);
});

it('does not report success when a read leaves no usable contract during an update', async () => {
  const { contracts, client, source } = host();
  const update = client.update(name, source);
  const discover = [() => original, () => {
    throw new Error('offline');
  }];
  expect(() =>
    client.read(name, {
      discover: () => discover.shift()!(),
      dispatch: () => reply('moved'),
    }, requirement())
  ).toThrow(expect.objectContaining({ code: 'provider_failed', stage: 'refresh' }));
  contracts[0].resolve(moved);
  await expect(update).rejects.toMatchObject({ code: 'provider_failed', stage: 'discover' });
});

it('does not report success when a read finds the contract out of date just after an update confirms it', async () => {
  const client = session();
  await client.update(name, { discover: () => original });
  const update = client.update(name, { discover: () => 'unchanged' });
  await null;
  expect(() =>
    client.read(name, {
      discover: () => {
        throw new Error('offline');
      },
      dispatch: () => reply('moved'),
    }, requirement())
  ).toThrow(expect.objectContaining({ code: 'provider_failed', stage: 'refresh' }));
  await expect(update).rejects.toMatchObject({ code: 'provider_failed', stage: 'discover' });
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

it('downloads again before any read is sent once a download failed', async () => {
  const { start, contracts, replies } = host();
  const absent = { ...requirement(), operation: 'Daily rain' };
  start(absent);
  contracts[0].resolve(original);
  await setImmediate();
  start(absent);
  contracts[1].reject(new Error('offline'));
  await setImmediate();
  start();
  expect(contracts.length).toBe(3);
  expect(replies.length).toBe(0);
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

it('refuses an ordinary reply if permission was withdrawn while it was on its way', async () => {
  const { start, contracts, replies } = host();
  const caller = requirement();
  const read = start(caller);
  contracts[0].resolve(original);
  await setImmediate();
  caller.allowedProviders = [];
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(read()).toEqual(failure('stale_reply', { dispatched: true }));
});

it('compares a reply with the request that was sent, not with what the adapter made of it', async () => {
  const { start, contracts, replies } = host();
  const read = start();
  contracts[0].resolve(original);
  await setImmediate();
  Object.assign(replies[0].request.query, { trace: '1' });
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(read()).toEqual(value(11));
});

it('shares the download with a read that discover starts', async () => {
  const client = session();
  let inner: (() => Outcome | undefined) | undefined;
  let calls = 0;
  const source: AsyncProvider = {
    discover() {
      if (++calls === 1) inner = observe(client.readAsync(name, source, requirement()));
      return original;
    },
    dispatch: () => reply('original'),
  };
  expect(await client.readAsync(name, source, requirement())).toEqual({ amount: 11 });
  await setImmediate();
  expect(inner!()).toEqual(value(11));
  expect(calls).toBe(1);
});

it('rejects an already cancelled read before asking the provider for anything', async () => {
  const { start, contracts, replies } = host();
  const reason = { screen: 'closed' };
  const read = start(requirement(), AbortSignal.abort(reason));
  await setImmediate();
  expect(errorOf(read())).toBe(reason);
  expect(contracts).toHaveLength(0);
  expect(replies).toHaveLength(0);
});

it('leaves a shared download running and removes each finished read’s listener', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const alive = new AbortController();
  const cancelled = start(requirement(), screen.signal);
  const surviving = start(requirement('S2'), alive.signal);
  screen.abort();
  await setImmediate();
  expect(errorOf(cancelled())).toBe(screen.signal.reason);
  expect(getEventListeners(screen.signal, 'abort')).toHaveLength(0);
  expect(surviving()).toBeUndefined();
  expect(contracts).toHaveLength(1);
  contracts[0].resolve(original);
  await setImmediate();
  expect(replies.map(({ request }) => request.path)).toEqual(['/rain/S2']);
  expect(getEventListeners(alive.signal, 'abort')).toHaveLength(1);
  replies[0].resolve(reply('original'));
  await setImmediate();
  expect(surviving()).toEqual(value(11));
  expect(getEventListeners(alive.signal, 'abort')).toHaveLength(0);
  alive.abort();
  expect(surviving()).toEqual(value(11));
});

it.each(['resolves', 'rejects'] as const)(
  'ignores a dropped download that later %s while its replacement waits',
  async outcome => {
    const { start, client, contracts, replies } = host();
    const screen = new AbortController();
    const abandoned = start(requirement(), screen.signal);
    screen.abort();
    const next = start(requirement('S2'));
    expect(contracts).toHaveLength(2);
    if (outcome === 'resolves') contracts[0].resolve(original);
    else contracts[0].reject(new Error('late discovery failure'));
    await setImmediate();
    expect(errorOf(abandoned())).toBe(screen.signal.reason);
    expect(client.counts.discoveries).toBe(0);
    expect(next()).toBeUndefined();
    const another = start();
    expect(contracts).toHaveLength(2);
    contracts[1].resolve(publication('rerouted'));
    await setImmediate();
    expect(replies.map(({ request }) => request.path)).toEqual(['/hourly/S2', '/hourly/S1']);
    replies[0].resolve(reply('rerouted'));
    replies[1].resolve(reply('rerouted', 12));
    await setImmediate();
    expect(next()).toEqual(value(11));
    expect(another()).toEqual(value(12));
  },
);

it('keeps a usable contract when a dropped download fails later', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const absent = { ...requirement(), operation: 'Daily rain' };
  start(absent);
  contracts[0].resolve(original);
  await setImmediate();
  const searching = start(absent, screen.signal);
  expect(contracts).toHaveLength(2);
  screen.abort();
  contracts[1].reject(new Error('late discovery failure'));
  await setImmediate();
  expect(errorOf(searching())).toBe(screen.signal.reason);
  start();
  expect(contracts).toHaveLength(2);
  expect(replies).toHaveLength(1);
});

it.each(['late reply', 'late rejection', 'reply just delivered'] as const)(
  'cancels its dispatch with a %s and lets another dispatch finish',
  async delivery => {
    const { start, contracts, replies } = host();
    const screen = new AbortController();
    const first = start(requirement(), screen.signal);
    const second = start(requirement('S2'));
    contracts[0].resolve(original);
    await setImmediate();
    if (delivery === 'reply just delivered') replies[0].resolve(reply('swapped'));
    screen.abort();
    await setImmediate();
    expect(errorOf(first())).toBe(screen.signal.reason);
    expect(second()).toBeUndefined();
    expect(getEventListeners(screen.signal, 'abort')).toHaveLength(0);
    if (delivery === 'late reply') replies[0].resolve(reply('swapped'));
    if (delivery === 'late rejection') replies[0].reject(new Error('late request failure'));
    replies[1].resolve(reply('original', 23));
    await setImmediate();
    expect(contracts).toHaveLength(1);
    expect(second()).toEqual(value(23));
  },
);

it('drops rediscovery if a read cancels after receiving a reply from a newer contract', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const read = start(requirement(), screen.signal);
  contracts[0].resolve(original);
  await setImmediate();
  replies[0].resolve(reply('moved'));
  await setImmediate();
  expect(contracts).toHaveLength(2);
  screen.abort();
  await setImmediate();
  expect(errorOf(read())).toBe(screen.signal.reason);
  expect(getEventListeners(screen.signal, 'abort')).toHaveLength(0);
  contracts[1].resolve(moved);
  await setImmediate();
  const next = start();
  expect(contracts).toHaveLength(3);
  contracts[2].resolve(swapped);
  await setImmediate();
  replies[1].resolve(reply('swapped'));
  await setImmediate();
  expect(next()).toEqual(value(11));
});

// Aborts at the moment that the session stops listening, so that no listener hears it.
function abortOnceUnheard(screen: AbortController) {
  const { signal } = screen;
  const { removeEventListener } = signal;
  signal.removeEventListener = (...listener: Parameters<typeof removeEventListener>) => {
    removeEventListener.apply(signal, listener);
    screen.abort();
  };
}

it('rejects with the reason when a cancel comes just after rediscovery ends', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const read = start(requirement(), screen.signal);
  contracts[0].resolve(original);
  await setImmediate();
  replies[0].resolve({ contractVersion: 'moved' });
  await setImmediate();
  abortOnceUnheard(screen);
  contracts[1].resolve(moved);
  await setImmediate();
  expect(errorOf(read())).toBe(screen.signal.reason);
});

it('does not start rediscovery for a read that is cancelled just before it', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const read = start(requirement(), screen.signal);
  contracts[0].resolve(original);
  await setImmediate();
  abortOnceUnheard(screen);
  replies[0].resolve(reply('moved'));
  await setImmediate();
  expect(errorOf(read())).toBe(screen.signal.reason);
  expect(contracts).toHaveLength(1);
});

it('cancels every read that shares a signal, whatever the provider does with it', async () => {
  const { client, start, contracts, replies, source } = host();
  const screen = new AbortController();
  const fault = new Error('the provider stopped');
  const stops: AsyncProvider = {
    discover() {
      screen.signal.addEventListener('abort', () => contracts.at(-1)!.reject(fault));
      return source.discover();
    },
    dispatch(request) {
      const at = replies.length;
      screen.signal.addEventListener('abort', () => replies[at].reject(fault));
      return source.dispatch(request);
    },
  };
  const ask = (c = requirement()) =>
    observe(client.readAsync(name, stops, c, { signal: screen.signal }));
  const sent = ask();
  contracts[0].resolve(original);
  await setImmediate();
  const absent = { ...requirement(), operation: 'Daily rain' };
  const refused = ask(absent);
  await setImmediate();
  expect(refused()).toEqual(failure('no_match'));
  const discovering = [ask(absent), ask(absent)];
  expect(contracts).toHaveLength(2);
  screen.abort();
  const next = start(absent);
  expect(contracts).toHaveLength(3);
  await setImmediate();
  for (const read of [sent, ...discovering]) expect(errorOf(read())).toBe(screen.signal.reason);
  expect(next()).toBeUndefined();
});

it('judges a delivered reply before a lesson queued after its delivery', async () => {
  const { start, client, contracts, replies } = host();
  const screen = new AbortController();
  const read = start(requirement(), screen.signal);
  contracts[0].resolve(swapped);
  await setImmediate();
  replies[0].resolve(reply('swapped'));
  queueMicrotask(() => {
    const lesson = { operationId: 'rain', outputs: requirement().outputs };
    client.readReply(name, original, lesson, reply('original'));
    screen.abort();
  });
  await setImmediate();
  expect(read()).toEqual(value(11));
});

it('learns nothing when reading the delivered body cancels the read', async () => {
  const { start, contracts, replies } = host();
  const screen = new AbortController();
  const read = start(requirement(), screen.signal);
  contracts[0].resolve(original);
  await setImmediate();
  replies[0].resolve({
    contractVersion: 'original',
    body: {
      get rain() {
        screen.abort();
        return 11;
      },
    },
  });
  await setImmediate();
  expect(errorOf(read())).toBe(screen.signal.reason);
  const next = start();
  replies[1].resolve(reply('swapped'));
  await setImmediate();
  contracts[1].resolve(swapped);
  await setImmediate();
  expect(next()).toEqual(value(11));
});

it('keeps caller inputs, reply contents and provider errors out of async refusal messages', async () => {
  const station = 'private-station';
  const body = 'private-reading';
  const cause = new Error('private-transport-detail');
  const signal = new AbortController().signal;
  const { client, source, contracts, replies } = host();
  const read = () => client.readAsync(name, source, requirement(station), { signal });
  async function refusal(promise: Promise<Values>, code: string, stage: string, from?: Error) {
    const error = await promise.catch((error: unknown) => error) as ReadError;
    expect(error).toBeInstanceOf(ReadError);
    expect(error).toMatchObject({ code, stage });
    expect(error.cause).toBe(from);
    for (const privateValue of [station, body, cause.message]) {
      expect(error.message).not.toContain(privateValue);
    }
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  }
  const discovering = read();
  contracts[0].reject(cause);
  await refusal(discovering, 'provider_failed', 'discover', cause);
  const dispatching = read();
  contracts[1].resolve(original);
  await setImmediate();
  replies[0].reject(cause);
  await refusal(dispatching, 'provider_failed', 'dispatch', cause);
  const decoding = read();
  replies[1].resolve({ contractVersion: 'original', body: { rain: body } });
  await refusal(decoding, 'invalid_reply', 'decode');
  const refreshing = read();
  replies[2].resolve({ contractVersion: 'moved', body: { wet: body } });
  await setImmediate();
  contracts[2].reject(cause);
  await refusal(refreshing, 'provider_failed', 'refresh', cause);
  const outdated = read();
  contracts[3].resolve(original);
  await setImmediate();
  replies[3].resolve({ contractVersion: 'rerouted', body: { rain: body } });
  await setImmediate();
  contracts[4].resolve(publication('rerouted'));
  await refusal(outdated, 'stale_reply', 'dispatch');
});

// What a host can see, worked out from the rule in the usage guide and a fresh proposal for each
// selection. It shares no state with the session, and keeps only the IDs that a decoded reply taught.
type Read = {
  live: Requirement;
  asked: Requirement;
  phase: 'discover' | 'dispatch' | 'refresh' | 'done';
  sent?: { request: Request; index: number; delivered?: boolean };
  incoming?: HeldReply;
  outcome?: Outcome | ReturnType<typeof failure>;
};
function model() {
  const history: Prior = new Map();
  const reads: Read[] = [];
  const requests: Request[] = [];
  const refused = new Set<string>();
  const updates: { outcome?: boolean | 'provider_failed' }[] = [];
  const reached = {
    overtaken: 0,
    shared: 0,
    followed: 0,
    withdrawn: 0,
    failed: 0,
    invalidated: 0,
    relearned: 0,
    undecoded: 0,
    cancelledDiscovery: 0,
    cancelledDispatch: 0,
    cancelledRefresh: 0,
    keptDownload: 0,
    droppedDownload: 0,
    lateDownload: 0,
    lateReply: 0,
    updated: 0,
    sharedUpdate: 0,
    confirmed: 0,
    unconfirmed: 0,
    unusableUpdate: 0,
    failedUpdate: 0,
  };
  // `arrivals` tells one contract from another that names the same version.
  let held: Publication | undefined;
  let usable = false;
  let arrivals = 0;
  const downloads: {
    since: number;
    waiting: Read[];
    updates: typeof updates;
    // The version that an update asked its source about.
    known?: string;
    // Whether the contract stopped being usable after that.
    doubted?: boolean;
    delivered?: boolean;
  }[] = [];
  let running: typeof downloads[number] | undefined;

  const select = (c: Requirement) => validate(c, held!, history, propose(c, held!, history));
  function adopt(found: Publication) {
    held = found;
    usable = true;
    arrivals++;
    refused.clear();
  }
  function distrust() {
    usable = false;
    if (running) running.doubted = true;
  }
  function end(read: Read, outcome: Read['outcome']) {
    read.phase = 'done';
    read.outcome = outcome;
  }
  function decode(checked: ReturnType<typeof validate>, incoming: HeldReply) {
    const values = checked.decode(incoming.body) as Values;
    for (const [id, meaning] of checked.identities) history.set(id, meaning);
    return values;
  }
  function download(byUpdate: boolean) {
    if (!running) {
      const known = byUpdate ? held?.info.version : undefined;
      running = { since: arrivals, waiting: [], updates: [], known };
      downloads.push(running);
    }
    return running;
  }
  function join(read: Read, phase: 'discover' | 'refresh') {
    read.phase = phase;
    if (running) reached.shared++;
    download(false).waiting.push(read);
  }
  const usableFor = (c: Requirement) => usable && !refused.has(JSON.stringify(c));
  function send(read: Read) {
    let checked: ReturnType<typeof validate>;
    try {
      checked = select(read.asked);
    } catch (error) {
      refused.add(JSON.stringify(read.asked));
      return end(read, failure((error as ReadError).code, { dispatched: false }));
    }
    if (!read.live.allowedProviders.length) {
      reached.withdrawn++;
      return end(read, failure('permission_denied', { dispatched: false }));
    }
    const request = {
      ...checked.request,
      provider: name,
      expectedContractVersion: held!.info.version,
    };
    read.phase = 'dispatch';
    read.sent = { request, index: requests.push(request) - 1 };
  }
  function judge(read: Read) {
    const { incoming, sent } = read;
    const named = incoming!.contractVersion;
    const { expectedContractVersion, provider: _, ...asked } = sent!.request;
    const stale = failure('stale_reply', { dispatched: true });
    if (!read.live.allowedProviders.length) return end(read, stale);
    if (named !== held!.info.version) {
      if (named === expectedContractVersion) reached.overtaken++;
      return end(read, stale);
    }
    const followed = named !== expectedContractVersion;
    if (followed && !incoming!.body) return end(read, stale);
    let checked: ReturnType<typeof validate>;
    try {
      checked = select(read.asked);
    } catch {
      return end(read, stale);
    }
    if (JSON.stringify(checked.request) !== JSON.stringify(asked)) return end(read, stale);
    try {
      const amount = decode(checked, incoming!);
      if (followed) reached.followed++;
      if (named === 'swapped' && amount.amount === (incoming!.body as { wet: number }).wet) {
        reached.relearned++;
      }
      end(read, { value: amount });
    } catch (error) {
      reached.undecoded++;
      end(read, failure((error as ReadError).code, { stage: 'decode' }));
    }
  }
  return {
    reads,
    requests,
    reached,
    history,
    select,
    decode,
    adopt,
    usableFor,
    downloads,
    updates,
    update() {
      if (running) reached.sharedUpdate++;
      const update = {};
      updates.push(update);
      download(true).updates.push(update);
    },
    refuse: (c: Requirement) => refused.add(JSON.stringify(c)),
    invalidate() {
      distrust();
      reached.invalidated++;
    },
    start(live: Requirement) {
      const read: Read = { live, asked: JSON.parse(JSON.stringify(live)), phase: 'discover' };
      reads.push(read);
      if (usableFor(read.asked)) send(read);
      else join(read, 'discover');
      return read;
    },
    cancel(read: Read, reason: unknown) {
      if (read.phase === 'dispatch') reached.cancelledDispatch++;
      else {
        if (read.phase === 'discover') reached.cancelledDiscovery++;
        else reached.cancelledRefresh++;
        const waiting = running!.waiting;
        waiting.splice(waiting.indexOf(read), 1);
        if (waiting.length || running!.updates.length) reached.keptDownload++;
        else {
          reached.droppedDownload++;
          running = undefined;
        }
      }
      end(read, { error: reason });
    },
    finishDownload(
      download: typeof downloads[number],
      found: Publication | 'unchanged' | undefined,
      error?: object,
    ) {
      download.delivered = true;
      if (download !== running) {
        reached.lateDownload++;
        return;
      }
      const { since, waiting, updates } = download;
      running = undefined;
      const current = since === arrivals;
      const doc = found === 'unchanged' ? undefined : found;
      const changed = current && doc !== undefined && doc.info.version !== held?.info.version;
      if (current && doc) {
        if (!updates.length || changed) adopt(doc);
        else if (!download.doubted) usable = true;
      }
      if (current && found === 'unchanged' && !download.doubted) usable = true;
      // No reply has shown that the contract is out of date, so a failed update leaves it as it is.
      if (current && !found && !updates.length) usable = false;
      if (found === 'unchanged') {
        if (usable) reached.confirmed++;
        else reached.unconfirmed++;
      }
      for (const update of updates) {
        update.outcome = found && usable ? changed : 'provider_failed';
        if (changed) reached.updated++;
        else if (doc && !usable) reached.unusableUpdate++;
        else if (!found && usable) reached.failedUpdate++;
      }
      for (const read of waiting) {
        if (!found) {
          reached.failed++;
          end(read, failure((error as { code: string }).code, { ...error, stage: read.phase }));
        } else if (read.phase === 'refresh') judge(read);
        else if (usable) send(read);
        else end(read, failure('stale_reply', { dispatched: false }));
      }
    },
    answer(read: Read, incoming?: HeldReply, cause?: Error) {
      read.sent!.delivered = true;
      if (read.phase === 'done') {
        reached.lateReply++;
        return;
      }
      if (!incoming) return end(read, failure('provider_failed', { stage: 'dispatch', cause }));
      read.incoming = incoming;
      const named = incoming.contractVersion;
      if (
        named === read.sent!.request.expectedContractVersion || named === held!.info.version
      ) return judge(read);
      distrust();
      if (!read.live.allowedProviders.length) return judge(read);
      join(read, 'refresh');
    },
  };
}

const pick = fc.nat(99);
const steps = fc.array(
  fc.oneof(
    { weight: 6, arbitrary: fc.record({ do: fc.constant('start' as const), pick }) },
    { weight: 3, arbitrary: fc.constant({ do: 'update' as const }) },
    {
      weight: 4,
      arbitrary: fc.record({
        do: fc.constant('download' as const),
        pick,
        found: fc.constantFrom(
          ...Array(8).fill('named') as 'named'[],
          ...versions,
          ...['swapped', 'swapped', 'swapped', 'swapped', 'fails', 'nothing', 'stranger'] as const,
          ...Array(6).fill('unchanged') as 'unchanged'[],
        ),
      }),
    },
    {
      weight: 8,
      arbitrary: fc.record({
        do: fc.constant('reply' as const),
        pick,
        named: fc.constantFrom(
          'sent',
          'sent',
          'sent',
          'sent',
          'none',
          ...versions,
          'moved',
          'swapped',
        ),
        body: fc.constantFrom('good', 'good', 'good', 'good', 'bad', 'bad', 'absent', 'fails'),
      }),
    },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('withdraw' as const), pick }) },
    { weight: 3, arbitrary: fc.record({ do: fc.constant('cancel' as const), pick }) },
    { weight: 1, arbitrary: fc.record({ do: fc.constant('teach' as const) }) },
    {
      weight: 1,
      arbitrary: fc.record({
        do: fc.constant('read' as const),
        found: fc.constantFrom(...versions),
        outage: fc.boolean(),
      }),
    },
  ),
  { minLength: 10, maxLength: 35 },
);

it('does what a fresh proposal allows in any order of reads, contracts and replies', async () => {
  const seed = Number(process.env.OVERLAP_SEED ?? 118);
  const runs = Number(process.env.OVERLAP_RUNS ?? 2400);
  const path = process.env.OVERLAP_PATH;
  const total: Record<string, number> = {};
  const cause = new Error('transport failed');
  const cancelled = new Error('screen closed');
  await fc.assert(
    // A read without a signal takes another path, so in half of the orders no read has one.
    // Most hosts never update, and an update can hide a mistake that only they would meet. So in two
    // thirds of the orders there is none.
    fc.asyncProperty(fc.boolean(), fc.nat(2), steps, async (signals, updating, all) => {
      const order = updating ? all.filter(step => step.do !== 'update') : all;
      const { client, contracts, replies, start, source } = host();
      const expected = model();
      const actual: (() => Outcome | undefined)[] = [];
      const updates: { outcome?: boolean | 'provider_failed' }[] = [];
      const screens = new Map<Read, AbortController>();
      const lesson = { operationId: 'rain', outputs: requirement().outputs };
      for (const [at, step] of order.entries()) {
        // Each reply holds its own numbers, so a value shows which one it came from.
        const [rain, wet] = [1000 + at, 2000 + at];
        if (step.do === 'start') {
          // Every contract refuses the last one, which then looks for a newer contract each time.
          const live = [requirement('S1'), requirement('S2'), {
            ...requirement(),
            operation: 'Daily rain',
          }][[0, 0, 0, 1, 1, 1, 2][step.pick % 7]];
          const read = expected.start(live);
          if (signals && step.pick % 4) screens.set(read, new AbortController());
          actual.push(start(live, screens.get(read)?.signal));
        } else if (step.do === 'update') {
          expected.update();
          const result: typeof updates[number] = {};
          updates.push(result);
          void client.update(name, source).then(
            report => result.outcome = report.changed,
            error => result.outcome = error.code,
          );
        } else if (step.do === 'download') {
          const deliveries = expected.downloads.filter(download => !download.delivered);
          if (!deliveries.length) continue;
          const pending = deliveries[step.pick % deliveries.length];
          const download = contracts[expected.downloads.indexOf(pending)];
          // Usually the version that a waiting reply names, as a publisher would give.
          const waiting = pending.waiting.find(read => read.incoming?.contractVersion);
          const found = step.found === 'named' && pending.known && pending.doubted && step.pick % 2
            // Without this, too few answers are older than a reply that contradicts them.
            ? 'unchanged'
            : step.found === 'named'
                // Few sources would say so without being asked about a version.
                || step.found === 'unchanged' && !pending.known && step.pick % 6
            ? (waiting?.incoming!.contractVersion ?? 'original') as Version
            : step.found;
          if (found === 'unchanged') {
            const error = { code: 'invalid_publication' };
            expected.finishDownload(pending, pending.known ? found : undefined, error);
            download.resolve(found);
          } else if (found === 'fails') {
            expected.finishDownload(pending, undefined, { code: 'provider_failed', cause });
            download.reject(cause);
          } else if (found === 'nothing' || found === 'stranger') {
            expected.finishDownload(pending, undefined, { code: 'invalid_publication' });
            download.resolve(
              found === 'nothing'
                ? undefined as unknown as Publication
                : publication('original', 'Another office'),
            );
          } else {
            expected.finishDownload(pending, publication(found));
            download.resolve(publication(found));
          }
        } else if (step.do === 'teach') {
          const doc = publication('original');
          const incoming = reply('original', rain, wet);
          client.readReply(name, doc, lesson, incoming);
          const c = requirement();
          const checked = validate(c, doc, expected.history, propose(c, doc, expected.history));
          expected.decode(checked, incoming);
        } else if (step.do === 'read') {
          syncRead(client, expected, step, reply('original', rain, wet).body, cause);
        } else {
          const open = expected.reads.filter(read =>
            step.do === 'reply'
              ? read.sent && !read.sent.delivered
              : read.phase !== 'done' && (step.do === 'withdraw' || screens.has(read))
          );
          if (!open.length) continue;
          const read = open[step.pick % open.length];
          if (step.do === 'withdraw') {
            read.live.allowedProviders = [];
            continue;
          }
          if (step.do === 'cancel') {
            expected.cancel(read, cancelled);
            screens.get(read)!.abort(cancelled);
          } else {
            const { request, index } = read.sent!;
            if (step.body === 'fails') {
              expected.answer(read, undefined, cause);
              replies[index].reject(cause);
            } else {
              const contractVersion = step.named === 'none'
                ? undefined
                : step.named === 'sent'
                ? request.expectedContractVersion
                : step.named;
              const body = {
                good: { rain, wet },
                bad: { rain: 'x', wet: 'x' },
                absent: undefined,
              };
              const incoming = { contractVersion, body: body[step.body] };
              expected.answer(read, incoming);
              replies[index].resolve(incoming);
            }
          }
        }
        await setImmediate();
        expect(replies.map(({ request }) => request)).toEqual(expected.requests);
        expect(contracts.map(({ known }) => known)).toEqual(expected.downloads.map(d => d.known));
        expect(actual.map(result => result())).toEqual(expected.reads.map(r => r.outcome));
        expect(updates).toEqual(expected.updates);
        // Only a read that still waits listens to its signal.
        const cancellable = [...screens];
        expect(cancellable.map(([, { signal }]) => getEventListeners(signal, 'abort').length))
          .toEqual(cancellable.map(([read]) => read.phase === 'done' ? 0 : 1));
      }
      for (const [state, times] of Object.entries(expected.reached)) {
        total[state] = (total[state] ?? 0) + times;
      }
    }),
    { seed, numRuns: runs, path },
  );
  if (process.env.OVERLAP_RUNS) console.log({ seed, runs, reached: total });
  if (!path) {
    const missed = Object.entries(total).filter(([, times]) => times < 10);
    if (missed.length) {
      throw new Error(`Seed ${seed} reaches too little: ${JSON.stringify(missed)}`);
    }
  }
}, 120_000);

// A synchronous read of the same provider, which cannot join a download. It always asks for S9, so
// that it is never the read whose reply is late.
function syncRead(
  client: ReturnType<typeof session>,
  expected: ReturnType<typeof model>,
  { found, outage }: { found: Version; outage: boolean },
  body: unknown,
  cause: Error,
) {
  const c = requirement('S9');
  const first = !expected.usableFor(c);
  let discovers = 0;
  const run = () =>
    client.read(name, {
      discover() {
        if (outage && ++discovers === (first ? 2 : 1)) throw cause;
        return publication(found);
      },
      dispatch: ({ expectedContractVersion }) => ({
        contractVersion: outage ? undefined : expectedContractVersion,
        body,
      }),
    }, c);
  if (first) expected.adopt(publication(found));
  let checked: ReturnType<typeof validate>;
  try {
    checked = expected.select(c);
  } catch (error) {
    expected.refuse(c);
    expect(run).toThrow(expect.objectContaining({ code: (error as ReadError).code }));
    return;
  }
  if (outage) {
    expected.invalidate();
    expect(run).toThrow(expect.objectContaining({ code: 'provider_failed', stage: 'refresh' }));
  } else expect(run()).toEqual(expected.decode(checked, { body }));
}
