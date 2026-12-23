// A bounded world around `session`, checked by tla-ts. Exported functions that change state are
// actions. `safe` is the invariant. run.mjs copies this beside a copy of `src` and runs it.
//
// The expectations below track only what the host saw. They never call the library's own
// `propose` or `validate`, and never look inside the session.
import { ReadError } from './src/errors.ts';
import { session } from './src/session.ts';

const depth = 4;

// `twin` adds a second measure under the same label, so it is readable only by a known ID.
// `moved` keeps the ID and renames the field.
type Contract = 'base' | 'twin' | 'moved';
type Station = 'S1' | 'S2';
type Trouble = 'none' | 'garbled' | 'denied' | 'revoked' | 'outage';

const measure = (id: string) => ({
  type: 'number',
  title: 'Rain',
  description: 'Unit: mm',
  'x-identity': { id, version: '1' },
  'x-scope': 'Observed',
});
const fields = { base: ['rain'], twin: ['other', 'rain'], moved: ['wet'] };
function publication(contract: Contract): any {
  const properties = Object.fromEntries(
    fields[contract].map(name => [name, measure(name === 'other' ? 'second' : 'first')]),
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
    paths: { '/rain/{station}': { get } },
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
  ({ base: 100, twin: 200, moved: 300 })[contract] + (field === 'other' ? 10 : 0)
  + (station === 'S1' ? 1 : 2);

let live: Contract = 'base';
let steps = 0;
let held = ''; // The revision last discovered, or nothing after a failed discovery.
let knows = false; // Whether a decoded read has taught the ID `first`.
let reads = 0;
let readTwin = false;
let bad = 'none';
const reader = session();

export const publish = (contract: Contract) => {
  if (steps >= depth || live === contract) return;
  steps += 1;
  live = contract;
};

export const read = (station: Station, trouble: Trouble) => {
  if (steps >= depth) return;
  steps += 1;
  const now = live;
  const current = held === now;
  const known = knows;
  const caller = ask(station);
  if (trouble === 'denied') caller.allowedProviders = [];
  let sent = 0;
  let expected = '';
  const source: any = {
    discover: () => {
      if (trouble === 'revoked') caller.allowedProviders = [];
      held = trouble === 'outage' ? '' : now;
      if (trouble === 'outage') throw new Error('outage');
      return publication(now);
    },
    dispatch: (request: any) => {
      sent += 1;
      expected = request.expectedRevision;
      if (expected !== held) bad = 'dispatched against a publication it does not hold';
      if (!caller.allowedProviders.includes('A')) bad = 'dispatched without permission';
      if (request.path !== '/rain/' + station) bad = 'wrong request';
      const body: any = {};
      if (trouble !== 'garbled') {
        for (const name of fields[now]) body[name] = value(now, name, station);
      }
      return { revision: now, body };
    },
  };
  try {
    const { amount }: any = reader.read('A', source, caller);
    if (expected !== now) bad = 'value from a drifted reply';
    if (amount !== value(now, now === 'moved' ? 'wet' : 'rain', station)) bad = 'wrong value';
    if (now === 'twin' && !known) bad = 'used an ID no decoded read taught';
    knows = true;
    reads += 1;
    if (now === 'twin') readTwin = true;
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;
    if (trouble === 'none' && current && (known || now !== 'twin')) bad = 'needless refusal';
  }
  if (sent > 1) bad = 'dispatched twice';
};

export const safe = () => bad === 'none';
