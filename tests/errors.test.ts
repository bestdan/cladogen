import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import { type FailureCode, offline, propose, ReadError, type Requirement, session } from '../src';
import { refusal } from './failure';
import { responses } from './keys';

const route = '/stations/{code}/rain';
function fixture() {
  const doc = structuredClone(original);
  const get = doc.paths[route].get;
  const observed = get.responses['200'].content['application/json'].schema.properties.observed;
  if (observed.type !== 'object' || observed.properties.rain.type !== 'number') {
    throw Error('fixture');
  }
  const rain = observed.properties.rain;
  const caller: Requirement = structuredClone(requirement);
  const generate = jest.fn(propose);
  const client = session(generate);
  const { discover, dispatch } = offline(() => doc, () => responses.original);
  const source = { discover: jest.fn(discover), dispatch: jest.fn(dispatch) };
  const read = () => client.read('A', source, caller);
  return { doc, get, observed, rain, caller, generate, client, source, read };
}
type Fixture = ReturnType<typeof fixture>;

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw Error('expected a failure');
}

it('reports missing permission before discovery and ahead of an invalid request', () => {
  const { caller, source, read } = fixture();
  caller.allowedProviders = ['B'];
  caller.outputs = [];
  expect(caught(read)).toMatchObject({
    code: 'permission_denied',
    stage: 'request',
    dispatched: false,
  });
  expect(source.discover).not.toHaveBeenCalled();
});

it('reports a revocation during proposal ahead of a simultaneous request change', () => {
  const { caller, generate, source, read } = fixture();
  generate.mockImplementation((...args) => {
    caller.allowedProviders = [];
    caller.inputs.station.value = 'changed';
    return propose(...args);
  });
  expect(caught(read)).toMatchObject({
    code: 'permission_denied',
    stage: 'validate',
    dispatched: false,
  });
  expect(source.dispatch).not.toHaveBeenCalled();
});

const preflight: [string, FailureCode, (f: Fixture) => void][] = [
  ['another provider title', 'invalid_publication', ({ doc }) => {
    doc.info.title = 'B';
  }],
  ['an empty publication', 'invalid_publication', ({ source }) => {
    source.discover.mockReturnValue(null as never);
  }],
  ['an absent publication', 'invalid_publication', ({ source }) => {
    source.discover.mockReturnValue(undefined as never);
  }],
  ['no contract version', 'invalid_publication', ({ doc }) => {
    doc.info.version = '';
  }],
  ['one operation ID on two routes', 'invalid_publication', ({ doc, get }) => {
    doc.paths['/archive'] = { get: { ...get, summary: 'Archive', 'x-identity': undefined } };
  }],
  // The labels are ambiguous too, but only the publisher can repair a shared ID.
  ['one identity on two matching fields', 'invalid_publication', ({ observed, rain }) => {
    observed.properties.copy = { ...rain };
  }],
  // Learning a shared ID would let a later contract version return the other element under it.
  ['one identity on a field the caller did not ask for', 'invalid_publication', f => {
    f.observed.properties.snow = { ...f.rain, title: 'Snow' };
  }],
  ['one identity on a field in another unit', 'invalid_publication', ({ observed, rain }) => {
    observed.properties.inches = { ...rain, description: 'Unit: in' };
  }],
  ['one identity on two parameters', 'invalid_publication', ({ get }) => {
    get.parameters.push({ ...get.parameters[1], name: 'zone', description: 'Zone' });
  }],
  ['one identity on two operations', 'invalid_publication', ({ doc, get }) => {
    doc.paths['/archive'] = { get: { ...get, operationId: 'archive', summary: 'Archive' } };
  }],
  ['one query name for two parameters', 'invalid_publication', ({ get }) => {
    get.parameters[2].name = get.parameters[1].name;
  }],
  ['a path parameter missing from the route', 'invalid_publication', ({ get }) => {
    get.parameters[0].name = 'other';
  }],
  // Sent anyway, the request would answer for no station in particular.
  ['a route with no place for its path parameter', 'invalid_publication', ({ doc, get }) => {
    doc.paths = { '/rain': { get } };
  }],
  ['an undeclared route parameter', 'invalid_publication', ({ doc, get }) => {
    doc.paths = { '/{region}/{code}': { get } };
  }],
  ['a parameter the caller never described', 'incompatible_definition', ({ get }) => {
    get.parameters.push({
      ...get.parameters[1],
      name: 'zone',
      description: 'Zone',
      'x-identity': undefined,
    });
  }],
  ['no outputs', 'invalid_request', ({ caller }) => {
    caller.outputs = [];
  }],
  ['a repeated output name', 'invalid_request', ({ caller, observed, rain }) => {
    observed.properties.next = { ...rain, 'x-scope': 'Forecast' };
    caller.outputs.push({ ...caller.outputs[0], scope: 'Forecast' });
  }],
  ['two inputs with one label', 'invalid_request', ({ caller }) => {
    caller.inputs.copy = caller.inputs.station;
  }],
  // Publishing one meaning in two scopes is legitimate, so the caller is at fault.
  ['two labels for one meaning', 'invalid_request', ({ caller, observed, rain }) => {
    observed.properties.next = { ...rain, 'x-scope': 'Forecast' };
    const [first] = caller.outputs;
    caller.outputs.push({
      ...first,
      name: 'next',
      scope: 'Forecast',
      label: 'Rainfall',
      aliases: [first.label],
    });
  }],
];
it.each(preflight)('refuses %s as %s without dispatching', (_, code, change) => {
  const f = fixture();
  change(f);
  const error = caught(f.read);
  expect(error).toEqual(refusal(code));
  expect(error).toMatchObject({ dispatched: false });
  expect(f.source.dispatch).not.toHaveBeenCalled();
});

// A session checks this before it proposes, so only a direct call reaches it.
it('refuses a direct proposal for a provider the caller does not permit', () => {
  const { caller, doc } = fixture();
  caller.allowedProviders = ['B'];
  expect(caught(() => propose(caller, doc, new Map()))).toMatchObject({
    code: 'permission_denied',
    stage: 'propose',
    dispatched: false,
  });
});

it('attributes a conflict to the caller when only the requested label changed', () => {
  const { caller, read } = fixture();
  read();
  const [wanted] = caller.outputs;
  wanted.aliases = [wanted.label];
  wanted.label = 'Rainfall';
  expect(read).toThrow(refusal('invalid_request', 'conflicting output identity'));
});

it('names the refusing stage and the affected operation, role or output', () => {
  const { caller, get, rain, read } = fixture();
  rain.title = 'Reworded';
  expect(caught(read)).toMatchObject({
    stage: 'propose',
    target: { kind: 'output', name: 'amount' },
  });
  get.parameters[1].description = 'Reworded';
  expect(caught(read)).toMatchObject({ target: { kind: 'input', name: 'start' } });
  caller.operation = 'Archive';
  expect(caught(read)).toMatchObject({ target: { kind: 'operation' } });
});

it('names the operation when it requires an input the caller never described', () => {
  const { get, read } = fixture();
  get.parameters.push({ ...get.parameters[1], name: 'zone', description: 'Zone' });
  delete get.parameters.at(-1)!['x-identity'];
  expect(caught(read)).toMatchObject({
    code: 'incompatible_definition',
    stage: 'validate',
    target: { kind: 'operation' },
  });
});

it.each(
  [
    ['a missing field', {}, 'missing output'],
    ['text', { observed: { rain: '13' } }, 'invalid scalar'],
    ['a non-finite number', { observed: { rain: Infinity } }, 'invalid scalar'],
  ] as const,
)('withholds %s after one dispatch', (_, body, reason) => {
  const { source, read } = fixture();
  source.dispatch.mockReturnValue({ contractVersion: 'v1', body });
  const error = caught(read);
  expect(error).toEqual(refusal('invalid_reply', reason));
  expect(error).toMatchObject({
    stage: 'decode',
    dispatched: true,
    target: { kind: 'output', name: 'amount' },
  });
  expect(source.dispatch).toHaveBeenCalledTimes(1);
});

it('keeps the transport error after one dispatch and leaves the retry to the host', () => {
  const { source, read } = fixture();
  const fault = Error('offline');
  source.dispatch.mockImplementationOnce(() => {
    throw fault;
  });
  const error = caught(read) as ReadError;
  expect(error).toMatchObject({ code: 'provider_failed', stage: 'dispatch', dispatched: true });
  expect(error.cause).toBe(fault);
  expect(source.dispatch).toHaveBeenCalledTimes(1);
  expect(read()).toEqual({ amount: 13 });
  expect(source.discover).toHaveBeenCalledTimes(1);
});

it('treats a reply that is absent as drift', () => {
  const { source, read } = fixture();
  source.dispatch.mockReturnValueOnce(undefined as never);
  expect(caught(read)).toMatchObject({ code: 'stale_reply', stage: 'dispatch', dispatched: true });
  expect(source.dispatch).toHaveBeenCalledTimes(1);
  expect(source.discover).toHaveBeenCalledTimes(2);
});

it('separates a failed first discovery from a failed refresh after drift', () => {
  const { source, doc, read } = fixture();
  const outage = Error('outage');
  source.discover.mockImplementationOnce(() => {
    throw outage;
  });
  const first = caught(read) as ReadError;
  expect(first).toMatchObject({ code: 'provider_failed', stage: 'discover', dispatched: false });
  expect(first.cause).toBe(outage);
  expect(source.dispatch).not.toHaveBeenCalled();

  read();
  doc.info.version = 'v2';
  source.discover.mockReturnValueOnce({ ...doc, info: { title: 'B', version: 'v2' } });
  expect(caught(read)).toMatchObject({
    code: 'invalid_publication',
    stage: 'refresh',
    dispatched: true,
  });
  expect(source.dispatch).toHaveBeenCalledTimes(2);
  // Neither the old document nor the rejected one may serve the next read.
  expect(read()).toEqual({ amount: 13 });
  expect(source.dispatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedContractVersion: 'v2' }),
  );
});

it('propagates an unexpected fault unchanged and rediscovers on the next attempt', () => {
  const { source, generate, read } = fixture();
  const fault = new RangeError('bug');
  generate.mockImplementationOnce(() => {
    throw fault;
  });
  expect(caught(read)).toBe(fault);
  expect(source.dispatch).not.toHaveBeenCalled();
  expect(read()).toEqual({ amount: 13 });
  expect(source.discover).toHaveBeenCalledTimes(2);
});

it('keeps an entry whose revalidation faults without blocking other reads', () => {
  const { client, source, caller, doc, get, generate, read } = fixture();
  const archived = structuredClone(get);
  Object.assign(archived, {
    operationId: 'archive',
    summary: 'Archive',
    'x-identity': { id: 'archive', version: '1' },
  });
  doc.paths['/history/{code}'] = { get: archived };
  // A mistake in the caller, met only once an operation description is compared with its wording.
  const contexts = { Observed: [null as never] };
  const archive = () => client.read('A', source, { ...caller, contexts, operation: 'Archive' });
  read();
  archive();
  generate.mockClear();

  archived.description = 'Past totals';
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 13 });
  expect(client.counts).toMatchObject({ revalidations: 2, evictions: 0 });
  expect(source.dispatch).toHaveBeenCalledTimes(4);
  expect(archive).toThrow(TypeError);
  expect(source.dispatch).toHaveBeenCalledTimes(4);

  // The unusable entry forced one proposal above. The kept entry needs none now.
  expect(generate).toHaveBeenCalledTimes(1);
  delete archived.description;
  doc.info.version = 'v3';
  expect(archive()).toEqual({ amount: 13 });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(client.counts.evictions).toBe(0);
});

it('drops an entry whose revalidation faults during an update, and only that one', async () => {
  const { client, source, caller, doc, get, generate, read } = fixture();
  const archived = structuredClone(get);
  Object.assign(archived, {
    operationId: 'archive',
    summary: 'Archive',
    'x-identity': { id: 'archive', version: '1' },
  });
  doc.paths['/history/{code}'] = { get: archived };
  const contexts = { Observed: [null as never] };
  const archive = () => client.read('A', source, { ...caller, contexts, operation: 'Archive' });
  read();
  archive();
  generate.mockClear();

  archived.description = 'Past totals';
  doc.info.version = 'v2';
  expect(await client.update('A', source)).toEqual({ changed: true, kept: 1, dropped: 1 });
  expect(client.counts.evictions).toBe(0);
  expect(source.dispatch).toHaveBeenCalledTimes(2);
  expect(read()).toEqual({ amount: 13 });
  expect(generate).not.toHaveBeenCalled();

  delete archived.description;
  doc.info.version = 'v3';
  await client.update('A', source);
  expect(archive()).toEqual({ amount: 13 });
  expect(generate).toHaveBeenCalledTimes(1);
});

const secret = 'SENTINEL';
const leaks: [string, FailureCode, (f: Fixture) => void][] = [
  ['a revoked request', 'permission_denied', ({ caller }) => {
    caller.allowedProviders = [];
  }],
  ['a mutated input', 'invalid_request', ({ caller, generate }) => {
    generate.mockImplementation((...args) => {
      caller.inputs.station.value += '!';
      return propose(...args);
    });
  }],
  ['reworded prose', 'no_match', ({ rain }) => {
    rain.title = secret;
  }],
  ['a removal notice', 'removed', ({ get, rain }) => {
    const { title, 'x-scope': scope } = rain;
    rain.title = secret;
    get['x-removed'] = [{ labels: [title, secret], unit: 'mm', scope, reason: secret }];
  }],
  ['an ambiguous field', 'ambiguous_match', ({ observed, rain }) => {
    observed.properties[secret] = { ...rain, 'x-identity': { id: secret, version: secret } };
  }],
  ['a changed unit', 'incompatible_definition', ({ rain }) => {
    rain.description = secret;
  }],
  ['a forged reference', 'invalid_proposal', ({ generate }) => {
    generate.mockImplementation((...args) => ({ ...propose(...args), operationId: secret }));
  }],
  ['a drifted reply', 'stale_reply', ({ source }) => {
    source.dispatch.mockReturnValue({ contractVersion: secret, body: secret });
  }],
  ['an invalid reply', 'invalid_reply', ({ source }) => {
    source.dispatch.mockReturnValue({
      contractVersion: 'v1',
      body: { observed: { rain: secret } },
    });
  }],
  ['a discovery error', 'provider_failed', ({ source }) => {
    source.discover.mockImplementation(() => {
      throw Object.assign(Error(secret), { detail: secret });
    });
  }],
  ['a dispatch error', 'provider_failed', ({ source }) => {
    source.dispatch.mockImplementation(request => {
      throw Object.assign(Error(request.path), { detail: request });
    });
  }],
];
it.each(leaks)('keeps the sentinel in %s out of the public error', (_, code, change) => {
  const f = fixture();
  f.caller.inputs.station.value = secret;
  change(f);
  const error = caught(f.read) as ReadError;
  const shown = JSON.stringify([error, { ...error }, error.message, String(error), error.stack]);
  // The code proves that the inspected text really describes this failure.
  expect(shown).toContain(code);
  expect(shown).not.toContain(secret);
  // Only the host-owned cause retains the provider's text.
  if (code === 'provider_failed') expect(String(error.cause)).toContain(secret);
  else expect(error.cause).toBeUndefined();
});
