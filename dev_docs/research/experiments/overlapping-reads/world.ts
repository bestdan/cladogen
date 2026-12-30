// A small world around `readAsync`: one provider, four contracts, two stations. It judges each read only by what
// the host saw. run.mjs copies it beside a prototype, for the random search and for tla-ts.
import type { Publication, SeriesRequirement } from '../../../../src';

export type Contract = 'base' | 'moved' | 'rerouted' | 'swapped';
export type Station = 'S1' | 'S2';
export type Fault = 'none' | 'outage' | 'thrown' | 'garbled' | 'withdrawn';
type Request = { path: string; expectedContractVersion: string };
type Reply = { contractVersion?: string; body?: unknown };
type Provider = {
  discover(): Publication | Promise<Publication>;
  dispatch(request: Request): Promise<Reply>;
};
// An `AbortSignal` without its events, so that tla-ts can follow it.
type Signal = {
  aborted: boolean;
  reason: unknown;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
};
export type Session = {
  readAsync(
    name: string,
    source: Provider,
    caller: SeriesRequirement,
    options: { signal: Signal },
  ): Promise<unknown>;
  readReply(name: string, doc: Publication, wanted: unknown, reply: Reply): unknown;
};

// Each field with its label and ID. `moved` renames the field and `rerouted` the route. `swapped` gives the label to
// another measure, so what it means depends on whether the session knows the ID `first`.
const fields: Record<Contract, Record<string, [label: string, id: string]>> = {
  base: { rain: ['Rain', 'first'] },
  moved: { wet: ['Rain', 'first'] },
  rerouted: { rain: ['Rain', 'first'] },
  swapped: { rain: ['Rain', 'second'], wet: ['Damp', 'first'] },
};
const contracts = Object.keys(fields) as Contract[];
const route = (contract: Contract) => contract === 'rerouted' ? '/hourly' : '/rain';

export function publication(contract: Contract): Publication {
  const properties = Object.fromEntries(
    Object.entries(fields[contract]).map(([field, [label, id]]) => [field, {
      type: 'number',
      title: label,
      description: 'Unit: mm',
      'x-identity': { id, version: '1' },
      'x-scope': 'Observed',
    }]),
  );
  const schema = { type: 'object', properties };
  const get = {
    operationId: 'rain',
    summary: 'Hourly rain',
    parameters: [{
      name: 'station',
      in: 'path',
      description: 'Station',
      required: true,
      schema: { type: 'string' },
    }],
    responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } },
  };
  return {
    openapi: '3.1.0',
    info: { title: 'A', version: contract },
    paths: { [route(contract) + '/{station}']: { get } },
  } as unknown as Publication;
}
const wanted = { name: 'amount', label: 'Rain', scope: 'Observed', type: 'number', unit: 'mm' };
const ask = (station: Station) => ({
  allowedProviders: ['A'],
  operation: 'Hourly rain',
  inputs: { station: { label: 'Station', type: 'string', value: station } },
  mediaType: 'application/json',
  outputs: [wanted],
} as unknown as SeriesRequirement);

// A value names the contract, field and station that it came from.
const value = (contract: Contract, field: string, station: Station) =>
  (contracts.indexOf(contract) + 1) * 100 + (field === 'wet' ? 10 : 0) + (station === 'S1' ? 1 : 2);
const answer = (contract: Contract, station: Station) =>
  Object.fromEntries(
    Object.keys(fields[contract]).map(field => [field, value(contract, field, station)]),
  );

// `travel` is the network. It delivers what the effect returns at a moment that the search chooses.
export function world(
  client: Session,
  travel: <T>(label: string, effect: () => T) => Promise<T>,
) {
  let live: Contract = 'base';
  let held: Contract | undefined; // The last contract that arrived.
  let usable = false; // Whether a new read may still send a request with it.
  let current: object | undefined; // The download that the session waits for.
  // Every read that has not ended. One that has sent nothing, or has its reply, waits for a contract.
  const running: { cancel: () => void; cancelled: boolean; sent: boolean; named: boolean }[] = [];
  let failures = 0;
  let first = false; // Which IDs the session has learned.
  let second = false;
  let bad = 'none';
  const seen = {
    values: 0,
    stale: 0,
    followed: 0,
    overtaken: 0,
    shared: 0,
    failed: 0,
    cancelled: 0,
  };
  const wrong = (what: string) => {
    if (bad === 'none') bad = what;
  };
  // What a read made now, alone, would take from a contract.
  const field = (contract: Contract) =>
    contract === 'moved'
      ? 'wet'
      : contract !== 'swapped'
      ? 'rain'
      : first && second
      ? undefined
      : first
      ? 'wet'
      : 'rain';
  const learn = (contract: Contract, from: string) => {
    if (fields[contract][from][1] === 'first') first = true;
    else second = true;
  };

  async function read(station: Station, fault: Fault) {
    const caller = ask(station);
    const failuresBefore = failures;
    const downloading = current !== undefined;
    let sent: Request | undefined;
    let named: Contract | undefined;
    let heldWhenSent: Contract | undefined;
    const cancelled = { reason: 'cancelled' };
    const listeners: (() => void)[] = [];
    const signal: Signal = {
      aborted: false,
      reason: cancelled,
      addEventListener: (_type, listener) => {
        listeners.push(listener);
      },
      removeEventListener: (_type, listener) => {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      },
    };
    const me = {
      cancelled: false,
      sent: false,
      named: false,
      cancel: () => {
        me.cancelled = signal.aborted = true;
        // The session drops a download that no read waits for.
        if (!running.some(r => !r.cancelled && (!r.sent || r.named))) current = undefined;
        for (const listener of [...listeners]) listener();
      },
    };
    running.push(me);
    const download = async () => {
      const mine = {};
      if (current) wrong('two downloads at once');
      current = mine;
      try {
        const found = await travel('the server gives its contract', () => {
          if (fault === 'outage') throw new Error('outage');
          return live;
        });
        await travel('the contract arrives', () => null);
        if (current === mine) {
          held = found;
          usable = true;
        }
        return publication(found);
      } catch (error) {
        if (current === mine) {
          usable = false;
          failures++;
        }
        throw error;
      } finally {
        if (current === mine) current = undefined;
      }
    };
    const source: Provider = {
      discover: () => {
        if (fault !== 'thrown') return download();
        if (current) wrong('two downloads at once');
        usable = false;
        failures++;
        throw new Error('thrown');
      },
      dispatch: async request => {
        if (sent) wrong('sent twice');
        if (me.cancelled) wrong('sent after it was cancelled');
        me.sent = true;
        if (!usable) wrong('sent with a contract that must be downloaded again');
        if (request.expectedContractVersion !== held) {
          wrong('sent with a contract it does not hold');
        }
        sent = { ...request };
        heldWhenSent = held;
        const from = await travel('the server answers', () => live);
        await travel('the reply arrives', () => null);
        const body = fault === 'garbled' ? {} : answer(from, station);
        // This host cannot stop a request, so a reply still arrives after a cancel.
        if (me.cancelled) return { contractVersion: from, body };
        me.named = true;
        named = from;
        if (from !== heldWhenSent && from !== held) usable = false;
        if (fault === 'withdrawn') caller.allowedProviders = [];
        return { contractVersion: from, body };
      },
    };
    let amount: number | undefined;
    let code = '';
    try {
      ({ amount } = await client.readAsync('A', source, caller, { signal }) as { amount: number });
    } catch (error) {
      code = error === cancelled ? 'cancelled' : (error as { code?: string }).code ?? 'unexpected';
      if (code === 'unexpected') throw error;
    }
    running.splice(running.indexOf(me), 1);
    if (downloading && !sent) seen.shared++;
    const now = held && field(held);
    const same = named === held && held && sent?.path === route(held) + '/' + station;
    if (code === 'cancelled' || me.cancelled) {
      seen.cancelled++;
      if (code !== 'cancelled') wrong('a cancelled read ended in another way');
    } else if (amount !== undefined) {
      seen.values++;
      if (named !== heldWhenSent) seen.followed++;
      if (named !== held) wrong('a value from a contract that the session replaced');
      else if (!same) wrong('a value for a request that the contract would not make');
      else if (!now || amount !== value(held!, now, station)) {
        wrong('a value that a read alone would not give');
      }
      if (fault === 'garbled' || fault === 'withdrawn') {
        wrong('a value from a reply it had to refuse');
      }
      if (named) learn(named, amount % 100 >= 10 ? 'wet' : 'rain');
    } else if (code === 'stale_reply') {
      seen.stale++;
      if (named === heldWhenSent && named !== held) seen.overtaken++;
      if (same && now && fault === 'none') wrong('a needless refusal');
    } else if (code === 'provider_failed') {
      seen.failed++;
      if (failures === failuresBefore) wrong('a failure that no download had');
    } else if (code === 'ambiguous_match') {
      if (now) wrong('a needless ambiguity');
    } else if (code !== 'invalid_reply' || fault !== 'garbled') {
      wrong('refused as ' + code);
    }
  }

  return {
    publish: (contract: Contract) => {
      live = contract;
    },
    read,
    cancel: (index: number) => running[index]?.cancel(),
    // The host made this call itself, some time ago, and reads the reply now. It teaches `first` at any moment.
    readOldReply: () => {
      const reply = { contractVersion: 'base', body: answer('base', 'S1') };
      const { outputs } = ask('S1');
      try {
        client.readReply('A', publication('base'), { operationId: 'rain', outputs }, reply);
        first = true;
      } catch (error) {
        if ((error as { code?: string }).code !== 'ambiguous_match') throw error;
      }
    },
    bad: () => bad,
    seen,
  };
}
