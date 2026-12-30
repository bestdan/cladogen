// Runs the prototype with `fetch` against a real HTTP server on this machine. The provider is the one in the design.
// It checks what the other three can't: that nothing depends on the fake network of world.ts.
import { deepStrictEqual } from 'node:assert';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Publication, session } from '../../../../src';
import { type Contract, publication } from './world';

type Request = { path: string; query: Record<string, string> };
type Client = {
  readAsync(
    name: string,
    source: { discover(): Promise<Publication>; dispatch(request: Request): Promise<unknown> },
    caller: unknown,
    options?: { signal: AbortSignal },
  ): Promise<{ amount: number }>;
};

let live: Contract = 'base';
let hangs = false;
let asked: string[] = [];
const server = createServer((request, response) => {
  asked.push(request.url!);
  if (hangs) return;
  const body = request.url === '/openapi.json'
    ? publication(live)
    : live === 'moved'
    ? { wet: 14 }
    : { rain: 13 };
  setTimeout(() => {
    response.setHeader('contract-version', live);
    response.end(JSON.stringify(body));
  }, 20);
});

async function run() {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const weather = {
    async discover() {
      const response = await fetch(base + '/openapi.json', { signal: AbortSignal.timeout(500) });
      if (response.status !== 200) throw new Error('contract: ' + response.status);
      return await response.json() as Publication;
    },
    async dispatch({ path, query }: Request) {
      const url = base + path + '?' + new URLSearchParams(query).toString();
      const response = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (response.status !== 200) throw new Error('reply: ' + response.status);
      const contractVersion = response.headers.get('contract-version') ?? undefined;
      return { contractVersion, body: await response.json() as unknown };
    },
  };
  const ask = (station: string) => ({
    allowedProviders: ['A'],
    operation: 'Hourly rain',
    inputs: { station: { label: 'Station', type: 'string', value: station } },
    mediaType: 'application/json',
    outputs: [{ name: 'amount', label: 'Rain', scope: 'Observed', type: 'number', unit: 'mm' }],
  });
  const open = () => session() as unknown as Client;
  // A value, or the code or name of the error. An `AbortError` has an old numeric code.
  const read = (client: Client, station: string, signal?: AbortSignal) =>
    client.readAsync('A', weather, ask(station), signal && { signal }).then(
      ({ amount }) => amount,
      (error: { code?: unknown; name: string }) =>
        typeof error.code === 'string' ? error.code : error.name,
    );
  // Checks the results and how often the server was asked for its contract.
  const expect = async (
    what: string,
    reads: Promise<unknown>[],
    results: unknown[],
    downloads: number,
  ) => {
    asked = [];
    const found = await Promise.all(reads);
    deepStrictEqual(
      [found, asked.filter(url => url === '/openapi.json').length],
      [results, downloads],
      what,
    );
    console.log('ok: ' + what);
  };

  const client = open();
  const three = () => ['S1', 'S2', 'S3'].map(station => read(client, station));
  await expect('three reads share the first download', three(), [13, 13, 13], 1);
  live = 'moved';
  await expect('three reads follow a moved field', three(), [14, 14, 14], 1);
  live = 'rerouted';
  await expect('a changed route refuses the read', [read(client, 'S1')], ['stale_reply'], 1);
  await expect('the next read works', [read(client, 'S1')], [13], 0);

  const other = open();
  const screen = new AbortController();
  const reads = [read(other, 'S1', screen.signal), read(other, 'S2')];
  screen.abort();
  await expect(
    'a cancelled read leaves the download to its neighbour',
    reads,
    ['AbortError', 13],
    1,
  );

  hangs = true;
  await expect(
    'a request that runs out of time fails',
    [read(client, 'S1')],
    ['provider_failed'],
    0,
  );
  hangs = false;
  await expect('the read after it works', [read(client, 'S1')], [13], 0);
}
void run().finally(() => {
  server.closeAllConnections();
  server.close();
});
