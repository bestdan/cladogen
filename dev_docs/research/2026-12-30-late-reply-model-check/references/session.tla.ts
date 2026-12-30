// A bounded world around `session`, checked by tla-ts. Exported functions that change state are
// actions. `safe` is the invariant. run.mjs copies this beside a copy of `src` and runs it.
//
// It follows the harness of the first trial, and covers a reply that names a newer contract version than its
// request was built from. The expectations track only what the host saw. They never call the library's own
// `propose` or `validate`, and never look inside the session.
import { ReadError } from './src/errors.ts';
import { session } from './src/session.ts';

const depth = 4;

// `twin` adds a second measure under the same label, so it is readable only by a known ID. `moved` keeps the
// ID and the request, and puts another measure in the old field. `rerouted` changes only the request.
type Contract = 'base' | 'twin' | 'moved' | 'rerouted';
type Station = 'S1' | 'S2';
// The last three happen once the request is on its way.
type Trouble = 'none' | 'garbled' | 'outage' | 'bodiless' | 'replaced' | 'withdrawn';

const measure = (id: string, title = 'Rain') => ({
  type: 'number',
  title,
  description: 'Unit: mm',
  'x-identity': { id, version: '1' },
  'x-scope': 'Observed',
});
const rain = { rain: measure('first') };
const properties: Record<Contract, object> = {
  base: rain,
  twin: { other: measure('second'), ...rain },
  moved: { wet: measure('first'), rain: measure('third', 'Snow') },
  rerouted: rain,
};
const route = (contract: Contract) => contract === 'rerouted' ? '/wet/' : '/rain/';
function publication(contract: Contract): any {
  const schema = { type: 'object', properties: properties[contract] };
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
    paths: { [route(contract) + '{station}']: { get } },
  };
}
const ask = (station: Station): any => ({
  allowedProviders: ['A'],
  operation: 'Hourly rain',
  inputs: { station: { label: 'Station', type: 'string', value: station } },
  mediaType: 'application/json',
  outputs: [{ name: 'amount', label: 'Rain', scope: 'Observed', type: 'number', unit: 'mm' }],
});
// A value names the contract, field and station it came from.
const value = (contract: Contract, field: string, station: string) =>
  ({ base: 100, twin: 200, moved: 300, rerouted: 400 })[contract]
  + ({ rain: 0, other: 10, wet: 20 } as any)[field] + (station === 'S1' ? 1 : 2);
const after: Record<Contract, Contract> = {
  base: 'moved',
  twin: 'base',
  moved: 'base',
  rerouted: 'base',
};

let live: Contract = 'base';
let steps = 0;
let held = ''; // The version last discovered, or nothing after a failed discovery.
let knows = false; // Whether a decoded read has taught the ID `first`.
let late = 0; // Values read from a reply that names a newer version than its request.
let lateMoved = false;
let bad = 'none';
const reader = session();

function attempt(station: Station, trouble: Trouble) {
  const now = live;
  const current = held === now;
  const known = knows;
  const caller = ask(station);
  let sent = 0;
  let downloads = 0;
  let expected = '';
  let path = '';
  const source: any = {
    discover: () => {
      if (sent) downloads += 1;
      if (sent && trouble === 'replaced') live = after[now];
      held = trouble === 'outage' ? '' : live;
      if (trouble === 'outage') throw new Error('outage');
      return publication(live);
    },
    dispatch: (request: any) => {
      sent += 1;
      expected = request.expectedContractVersion;
      path = request.path;
      if (expected !== held) bad = 'dispatched against a publication it does not hold';
      if (path !== route(held as Contract) + station) bad = 'wrong request';
      if (trouble === 'withdrawn') caller.allowedProviders = [];
      if (trouble === 'bodiless') return { contractVersion: now };
      const body: any = {};
      if (trouble !== 'garbled') {
        for (const name of Object.keys(properties[now])) body[name] = value(now, name, station);
      }
      return { contractVersion: now, body };
    },
  };
  const readable = known || now !== 'twin';
  try {
    const { amount }: any = reader.read('A', source, caller);
    if (amount !== value(now, now === 'moved' ? 'wet' : 'rain', station)) bad = 'wrong value';
    if (!readable) bad = 'used an ID no decoded read taught';
    if (expected !== now) {
      if (held !== now) bad = 'read with a contract of another version';
      if (path !== route(now) + station) bad = 'read a reply to another request';
      if (trouble === 'withdrawn') bad = 'read without permission';
      late += 1;
      if (now === 'moved') lateMoved = true;
    }
    knows = true;
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    const same = path === route(now) + station;
    if (trouble === 'none' && readable && (sent ? same : current)) bad = 'needless refusal';
    if (trouble === 'bodiless' && expected !== now && sent && error.code !== 'stale_reply') {
      bad = 'read a reply with no body';
    }
  }
  if (sent > 1) bad = 'dispatched twice';
  if (downloads > 1) bad = 'downloaded twice';
}
// The session begins with a contract and no history, because its first reply did not decode.
attempt('S1', 'garbled');

export const publish = (contract: Contract) => {
  if (steps >= depth || live === contract) return;
  steps += 1;
  live = contract;
};

export const read = (station: Station, trouble: Trouble) => {
  if (steps >= depth) return;
  steps += 1;
  attempt(station, trouble);
};

export const safe = () => bad === 'none';
