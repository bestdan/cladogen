import { expect, it, jest } from '@jest/globals';
import { amount } from '../dev_docs/research/experiments/weather/builders';
import { binding, original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  interpretive,
  ordinary,
  revised,
} from '../dev_docs/research/experiments/weather/publications';
import type { Binding } from '../src/contract';
import { validate } from '../src/engine';
import type { Requirement } from '../src/evidence';
import { propose } from '../src/propose';
import { offline, session } from '../src/session';
import { refusal } from './failure';
import { originalKey, responses, revisedKey } from './keys';

const route = '/stations/{code}/rain';
function fixture() {
  const doc = structuredClone(original);
  const get = doc.paths[route].get;
  const schema = get.responses['200'].content['application/json'].schema;
  const observed = schema.properties.observed;
  if (observed.type !== 'object' || observed.properties.rain.type !== 'number') {
    throw Error('fixture');
  }
  const rain = observed.properties.rain;
  const caller: Requirement = structuredClone(requirement);
  const execute = jest.fn<(request: { path: string }) => unknown>(() => responses.original);
  const source = offline(() => doc, execute);
  const client = session();
  const read = () => client.read('A', source, caller);
  return { doc, get, schema, observed, rain, caller, execute, source, client, read };
}

it('reads fresh zero and null with one discovery and one proposal', () => {
  const { doc, rain } = fixture();
  rain.type = ['number', 'null'];
  const execute = jest.fn<() => unknown>().mockReturnValueOnce({ observed: { rain: 0 } })
    .mockReturnValueOnce({ observed: { rain: null } });
  const source = offline(() => doc, execute);
  const client = session();
  expect(client.read('A', source, requirement)).toEqual({ amount: 0 });
  expect(client.read('A', source, requirement)).toEqual({ amount: null });
  expect(execute.mock.calls).toEqual(
    Array(2).fill([{ ...originalKey.request, provider: 'A', expectedContractVersion: 'v1' }]),
  );
  expect(client.counts).toEqual({
    discoveries: 1,
    discoveryBytes: new TextEncoder().encode(JSON.stringify(doc)).length,
    lookups: 2,
    hits: 1,
    proposals: 1,
    revalidations: 0,
    evictions: 0,
    dispatches: 2,
  });
  expect(source.executions).toBe(2);
});

it('withholds a result when the contract changes after discovery, then retries separately', () => {
  const current = structuredClone(original);
  const client = session((...args) => {
    current.info.version = 'v2';
    return propose(...args);
  });
  const provider = offline(() => current, () => responses.original);
  expect(() => client.read('A', provider, requirement)).toThrow(refusal('stale_reply'));
  expect(client.counts).toMatchObject({ discoveries: 2, dispatches: 1 });
  expect(provider.executions).toBe(0);
  expect(client.read('A', provider, requirement)).toEqual({ amount: 13 });
  expect(client.counts.dispatches).toBe(2);
});

it.each([undefined, 'unexpected'])(
  'rejects reply contract version %s before accessing the body',
  contractVersion => {
    const { source, client, read } = fixture();
    read();
    const body = jest.fn(() => responses.original);
    const dispatch = jest.fn(() => ({
      contractVersion,
      get body() {
        return body();
      },
    }));
    expect(() => client.read('A', { ...source, dispatch }, requirement)).toThrow(
      refusal('stale_reply'),
    );
    expect(body).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(client.counts).toMatchObject({ discoveries: 2, dispatches: 2, revalidations: 1 });
  },
);

it('isolates policy and context, copies current inputs and checks revocation on every use', () => {
  const { caller, read, execute, client } = fixture();
  read();
  caller.allowedProviders = ['A'];
  read();
  caller.inputs.station.value = 'A/B';
  read();
  expect(execute).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: '/stations/A%2FB/rain' }),
  );
  caller.inputs.station.value = 'S17';
  read();
  caller.allowedProviders = ['B'];
  expect(read).toThrow(refusal('permission_denied'));
  expect(client.counts).toMatchObject({ hits: 2, proposals: 2, dispatches: 4 });
  caller.allowedProviders = ['A'];
  caller.outputs[0].scope = 'Forecast';
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  caller.outputs[0].scope = 'Observed';
  caller.mediaType = 'text/plain';
  expect(read).toThrow(refusal('invalid_request', 'representation'));
  expect(execute).toHaveBeenCalledTimes(4);
});

it('uses B’s own prior after a switch, retaining A even when B moves its output', () => {
  const { read, client } = fixture();
  read();
  const doc = structuredClone(ordinary);
  const provider = offline(() => doc, () => ({ observed: { total: 38, 'new-total': 49 } }));
  const other = () => client.read('B', provider, requirement);
  expect(other()).toEqual({ amount: 38 });
  Object.assign(doc, structuredClone(interpretive));
  const get = doc.paths['/totals/{sensor}'].get;
  get.summary = 'Reworded';
  get.parameters.forEach(p => p.description = 'Reworded');
  const parent = get.responses['200'].content['application/json'].schema.properties.observed;
  if (parent.type !== 'object') throw Error('fixture');
  parent.properties['new-total'] = parent.properties.total;
  delete parent.properties.total;
  expect(other).toThrow(refusal('stale_reply'));
  expect(other()).toEqual({ amount: 49 });
  expect(read()).toEqual({ amount: 13 });
  expect(client.counts).toMatchObject({
    discoveries: 3,
    proposals: 3,
    evictions: 1,
    hits: 2,
    dispatches: 5,
  });
});

it('repairs only the moved selection and keeps the other operation and scoped sibling', () => {
  const { doc, get, schema, observed, rain, caller } = fixture();
  Object.assign(
    schema.properties,
    amount('next-hour', 'rain', 'Precipitation amount', 'Forecast', { id: 'f', version: '1' })
      .properties,
  );
  caller.outputs.push({ ...caller.outputs[0], name: 'next', scope: 'Forecast' });
  const second = structuredClone(get);
  second.operationId = 'archive';
  second.summary = 'Archive';
  second['x-identity'] = { id: 'archive', version: '1' };
  doc.paths['/history/{code}'] = { get: second };
  const archive = { ...requirement, operation: 'Archive' };
  const generate = jest.fn(propose);
  const client = session(generate);
  const source = offline(() => doc, r =>
    r.path.startsWith('/history/')
      ? responses.original
      : { observed: { rain: 1, 'rain-mm': 3 }, 'next-hour': { rain: 2 } });
  const read = () => client.read('A', source, caller);
  const history = () => client.read('A', source, archive);
  const reversed = propose(caller, doc, new Map());
  reversed.outputs.reverse();
  expect(
    validate(caller, doc, new Map(), reversed).decode({
      observed: { rain: 0 },
      'next-hour': { rain: 8 },
    }),
  ).toEqual({ amount: 0, next: 8 });
  expect(read()).toEqual({ amount: 1, next: 2 });
  expect(history()).toEqual({ amount: 13 });
  expect(generate).toHaveBeenCalledTimes(3);
  generate.mockClear();
  doc.info.version = '2';
  observed.properties['rain-mm'] = rain;
  delete observed.properties.rain;
  expect(read).toThrow(refusal('stale_reply'));
  expect(source.executions).toBe(2);
  expect(client.counts).toMatchObject({ revalidations: 3, evictions: 1, dispatches: 3 });
  expect(read()).toEqual({ amount: 3, next: 2 });
  history();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0][0].outputs).toEqual([caller.outputs[0]]);
  doc.info.version = '3';
  get.summary = 'New prose';
  rain.title = 'New prose';
  observed.properties.extra = { ...rain, 'x-identity': { id: 'extra', version: '1' } };
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 3, next: 2 });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(client.counts).toMatchObject({ revalidations: 6, evictions: 1 });
});

const forgeries: Record<string, (b: Binding) => unknown> = {
  operation: b => {
    b.operationId = 'archive';
  },
  contractVersion: b => {
    b.contractVersion = 'v2';
  },
  roles: b => {
    [b.inputs.start, b.inputs.end] = [b.inputs.end, b.inputs.start];
  },
  literal: b => {
    Object.assign(b.inputs.start, { value: 'changed' });
  },
  transform: b => {
    Object.assign(b.inputs.station, { transform: 'uppercase' });
  },
  parent: b => {
    b.outputs[0].path[0] = 'forecast';
  },
  scope: b => {
    b.outputs[0].scope = 'Forecast';
  },
  representation: b => {
    Object.assign(b.outputs[0], { unit: 'cm' });
  },
  path: b => {
    Object.assign(b.outputs[0].path, { extra: 'rain' });
  },
  extra: b => {
    b.inputs.extra = b.inputs.end;
  },
  'null input': b => Reflect.set(b.inputs, 'start', null),
  'missing inputs': b => Reflect.set(b, 'inputs', undefined),
  'null output': b => Reflect.set(b.outputs, 0, null),
};
it.each(Object.keys(forgeries))('refuses injected %s forgery before dispatch', name => {
  const { source, doc, get } = fixture();
  doc.paths['/archive/{code}'] = {
    get: {
      ...get,
      operationId: 'archive',
      summary: 'Archive',
      'x-identity': { id: 'other', version: '1' },
    },
  };
  const client = session(() => {
    const b = structuredClone(binding);
    forgeries[name](b);
    return b;
  });
  expect(() => client.read('A', source, requirement)).toThrow(
    refusal(name === 'contractVersion' ? 'stale_binding' : 'invalid_proposal'),
  );
  expect(client.counts.dispatches).toBe(0);
  expect(source.executions).toBe(0);
});

it.each(['missing', 'unseen'])('allows normalized labels and caller aliases with %s IDs', mode => {
  const { read, doc, get, rain, caller } = fixture();
  read();
  doc.info.version = '2';
  for (const [i, item] of [get, ...get.parameters, rain].entries()) {
    if (mode === 'missing') delete item['x-identity'];
    else item['x-identity'] = { id: 'new' + i, version: '4' };
  }
  get.summary = '  HOURLY   precipitation ';
  get.parameters[0].description = ' Sensor ';
  caller.inputs.station.aliases = ['sensor'];
  rain.title = ' Gauge   CATCH ';
  caller.outputs[0].aliases = ['gauge catch'];
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 13 });
});

it.each(
  [
    ['alias', 'no_match'],
    ['ambiguous', 'ambiguous_match'],
    ['role', 'no_match'],
    ['unit', 'incompatible_definition'],
    ['longer unit', 'incompatible_definition'],
    ['type', 'invalid_request'],
    ['published type', 'incompatible_definition'],
    ['optional input', 'incompatible_definition'],
    ['scope', 'incompatible_definition'],
    ['format', 'incompatible_definition'],
  ] as const,
)(
  'blocks fallback for %s',
  (problem, code) => {
    const { read, observed, rain, get, caller, client } = fixture();
    delete rain['x-identity'];
    if (problem === 'alias') rain.title = 'Gauge catch';
    if (problem === 'ambiguous') observed.properties.second = { ...rain };
    if (problem === 'role') get.parameters[1].description = 'Interval end';
    if (problem === 'unit') rain.description = 'Unit: cm';
    if (problem === 'longer unit') rain.description = 'Unit: mm/h';
    if (problem === 'type') caller.outputs[0].type = 'string';
    // The reply would still hold a number, so decoding could not notice this.
    if (problem === 'published type') Object.assign(rain, { type: 'string' });
    if (problem === 'optional input') Object.assign(get.parameters[1], { required: false });
    if (problem === 'scope') rain['x-scope'] = 'Forecast';
    if (problem === 'format') delete get.parameters[1].schema.format;
    expect(read).toThrow(refusal(code));
    expect(client.counts.dispatches).toBe(0);
  },
);

it.each(['role', 'version'])('evicts a known %s conflict despite an exact label', problem => {
  const { read, doc, get, rain, client } = fixture();
  read();
  doc.info.version = '2';
  if (problem === 'role') {
    delete get.parameters[1]['x-identity'];
    get.parameters[2]['x-identity'] = { id: 'a12', version: '1' };
  } else rain['x-identity']!.version = '2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(
    refusal(problem === 'role' ? 'invalid_publication' : 'incompatible_definition'),
  );
  expect(client.counts).toMatchObject({ evictions: 1, dispatches: 2 });
});

it('rejects a plausible first proposal when another compatible label exists', () => {
  const { read, observed, rain, client } = fixture();
  observed.properties.other = { ...rain, 'x-identity': { id: 'other', version: '1' } };
  expect(read).toThrow(refusal('ambiguous_match'));
  expect(client.counts).toMatchObject({ proposals: 1, dispatches: 0 });
});

// Publishes one kind of element once per ID, in the given order. Only the IDs and wire names
// differ. A reading is 2 if the request or the field used the element called new, otherwise 1.
type Kind = 'operation' | 'input' | 'output';
function rivals(kind: Kind) {
  const { doc, get, observed, rain, caller, execute, source, client } = fixture();
  const [station, start, end] = get.parameters;
  execute.mockImplementation(request => ({
    observed: { rain: JSON.stringify(request).includes('new') ? 2 : 1, old: 1, new: 2 },
  }));
  function publish(...ids: string[]) {
    doc.info.version += '+';
    const named = ids.map(id => ({ id, 'x-identity': { id, version: '1' } }));
    if (kind === 'operation') {
      doc.paths = Object.fromEntries(
        named.map(({ id, ...n }) => [`/${id}/{code}`, { get: { ...get, ...n, operationId: id } }]),
      );
    } else if (kind === 'input') {
      get.parameters = [
        station,
        end,
        ...named.map(({ id, ...n }) => ({ ...start, ...n, name: id })),
      ];
    } else {
      observed.properties = Object.fromEntries(
        named.map(({ id, ...n }) => [id, { ...rain, ...n }]),
      );
    }
  }
  const read = (value = 'S17') => {
    caller.inputs.station.value = value;
    return client.read('A', source, caller);
  };
  return { publish, read, observed, caller, client };
}

it.each<Kind>(['operation', 'input', 'output'])(
  'refuses a tie between an old and a new %s ID once both are known',
  kind => {
    const { publish, read, client } = rivals(kind);
    publish('old');
    expect(read()).toEqual({ amount: 1 });
    publish('new');
    expect(read).toThrow(refusal('stale_reply'));
    expect(read()).toEqual({ amount: 2 });
    publish('old', 'new');
    expect(read).toThrow(refusal('stale_reply'));
    // S17 was read before the tie. S18 never was.
    expect(() => read('S17')).toThrow(refusal('ambiguous_match', 'ambiguous ' + kind));
    expect(() => read('S18')).toThrow(refusal('ambiguous_match', 'ambiguous ' + kind));
    expect(client.counts.dispatches).toBe(4);
  },
);

it('refuses a tie after a known ID moves into the scope of another', () => {
  const { publish, read, observed, caller, client } = rivals('output');
  publish('new', 'old');
  Object.assign(observed.properties.new, { 'x-scope': 'Forecast' });
  const [amount] = caller.outputs;
  caller.outputs = [amount, { ...amount, name: 'next', scope: 'Forecast' }];
  expect(read()).toEqual({ amount: 1, next: 2 });
  caller.outputs = [amount];
  publish('new', 'old');
  expect(read).toThrow(refusal('stale_reply'));
  expect(() => read('S17')).toThrow(refusal('ambiguous_match', 'ambiguous output'));
  expect(() => read('S18')).toThrow(refusal('ambiguous_match', 'ambiguous output'));
  expect(client.counts.dispatches).toBe(2);
});

it.each<Kind>(['operation', 'output'])(
  'lets the one known ID settle a tie with an unknown %s',
  kind => {
    const { publish, read } = rivals(kind);
    publish('old');
    read();
    publish('new', 'old');
    expect(read).toThrow(refusal('stale_reply'));
    expect(read('S17')).toEqual({ amount: 1 });
    expect(read('S18')).toEqual({ amount: 1 });
  },
);

it('lets the one known ID settle an input tie, then refuses the unknown input it cannot fill', () => {
  const { publish, read } = rivals('input');
  publish('old');
  read();
  publish('new', 'old');
  expect(read).toThrow(refusal('stale_reply'));
  const unfilled = refusal('incompatible_definition', 'operation requires another input');
  expect(() => read('S17')).toThrow(unfilled);
  expect(() => read('S18')).toThrow(unfilled);
});

const evolutions: [string, (f: ReturnType<typeof fixture>) => void][] = [
  ['the operation gains an optional parameter', ({ get }) => {
    get.parameters.unshift({
      name: 'round',
      in: 'query',
      description: 'Rounding',
      schema: { type: 'string' },
    });
  }],
  ['a required parameter becomes optional', ({ get }) => {
    delete get.parameters[1].required;
    get.parameters[2].required = false;
  }],
];
it.each(evolutions)('sends the same request and reads the same value after %s', (_, evolve) => {
  const f = fixture();
  expect(f.read()).toEqual({ amount: 13 });
  evolve(f);
  f.doc.info.version = 'v2';
  expect(f.read).toThrow(refusal('stale_reply'));
  expect(f.read()).toEqual({ amount: 13 });
  expect(session().read('A', f.source, f.caller)).toEqual({ amount: 13 });
  const request = { ...originalKey.request, provider: 'A' };
  expect(f.execute.mock.calls).toEqual(
    ['v1', 'v2', 'v2'].map(expectedContractVersion => [{ ...request, expectedContractVersion }]),
  );
  // The binding from before the change still serves.
  expect(f.client.counts).toMatchObject({ proposals: 1, evictions: 0 });
});

it('leaves out an optional parameter that shares a label only if a known ID names the input', () => {
  const { read, doc, get, execute, source, caller } = fixture();
  expect(read()).toEqual({ amount: 13 });
  const { 'x-identity': _, ...start } = get.parameters[1];
  get.parameters.unshift({ ...start, name: 'since', required: false });
  doc.info.version = 'v2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 13 });
  expect(execute.mock.lastCall).toEqual([
    { ...originalKey.request, provider: 'A', expectedContractVersion: 'v2' },
  ]);
  expect(() => session().read('A', source, caller)).toThrow(
    refusal('ambiguous_match', 'ambiguous input: start'),
  );
});

it('keeps an inherited result and prototype segments out of decoding', () => {
  const { read, execute, observed, rain, doc, client } = fixture();
  execute.mockReturnValueOnce({ observed: Object.create({ rain: 8 }) });
  expect(read).toThrow(refusal('invalid_reply', 'missing output'));
  doc.info.version = 'v2';
  Object.defineProperty(observed.properties, 'constructor', { value: rain, enumerable: true });
  delete observed.properties.rain;
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('invalid_publication', 'unsafe output path'));
  expect(client.counts.dispatches).toBe(2);
});

it('refuses swapped known IDs even if both interval labels still match', () => {
  const { read, doc, get, source } = fixture();
  read();
  doc.info.version = '2';
  const [, start, end] = get.parameters;
  [start['x-identity'], end['x-identity']] = [end['x-identity'], start['x-identity']];
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('invalid_publication', 'conflicting input identity'));
  expect(source.executions).toBe(1);
});

it('isolates proposal data and refuses an input change during generation', () => {
  const { caller, source } = fixture();
  const client = session((copy, doc, prior) => {
    copy.inputs.station.value = 'ignored';
    caller.inputs.end.value = 'changed';
    return propose(copy, doc, prior);
  });
  expect(() => client.read('A', source, caller)).toThrow(
    refusal('invalid_request', 'caller changed'),
  );
  expect(caller.inputs.station.value).toBe('S17');
  expect(client.counts.dispatches).toBe(0);
});

it('keeps version evidence through a discovery outage without dispatching stale mappings', () => {
  const { doc, source, client, caller, rain } = fixture();
  const discover = jest.fn(source.discover);
  const read = () => client.read('A', { ...source, discover }, caller);
  read();
  doc.info.version = '2';
  rain['x-identity']!.version = '2';
  const outage = Error('outage');
  discover.mockImplementationOnce(() => {
    throw outage;
  });
  expect(read).toThrow(
    expect.objectContaining({
      code: 'provider_failed',
      stage: 'refresh',
      dispatched: true,
      cause: outage,
    }),
  );
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(discover).toHaveBeenCalledTimes(3);
  expect(client.counts).toMatchObject({ dispatches: 2, evictions: 1 });
  expect(source.executions).toBe(1);
});

it('rediscovers on a later rejected lookup while unrelated reads keep their entries', () => {
  const { doc, read, client, source, schema, rain } = fixture();
  Object.assign(
    schema.properties,
    amount('next-hour', 'rain', 'Precipitation amount', 'Forecast', { id: 'f', version: '1' })
      .properties,
  );
  const provider = {
    ...source,
    dispatch: offline(() => doc, () => ({ 'next-hour': { rain: 5 } })).dispatch,
  };
  const next = () =>
    client.read('A', provider, {
      ...requirement,
      outputs: [{ ...requirement.outputs[0], scope: 'Forecast' }],
    });
  read();
  next();
  doc.info.version = '2';
  rain['x-identity']!.version = '2';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(client.counts.dispatches).toBe(3);
  expect(next()).toEqual({ amount: 5 });
  expect(client.counts).toMatchObject({ discoveries: 2, hits: 2, evictions: 1 });
  doc.info.version = '3';
  rain['x-identity']!.version = '1';
  expect(read()).toEqual({ amount: 13 });
  expect(client.counts).toMatchObject({ discoveries: 3, dispatches: 5, evictions: 1 });
});

it.each(['operation', 'output'])(
  'rejects a matching fallback beside a known conflicting %s',
  kind => {
    const { doc, get, read, observed, rain, caller, client } = fixture();
    read();
    doc.info.version = '2';
    if (kind === 'operation') {
      caller.operation = 'Archive';
      get.summary = 'Archive';
      doc.paths['/archive/{code}'] = {
        get: { ...get, operationId: 'archive', 'x-identity': { id: 'other', version: '1' } },
      };
    } else {
      caller.outputs[0].label = 'Snow';
      rain.title = 'Snow';
      observed.properties.snow = { ...rain, 'x-identity': { id: 'other', version: '1' } };
    }
    expect(() => client.read('A', offline(() => doc, () => responses.original), requirement))
      .toThrow(refusal('stale_reply'));
    expect(read).toThrow(refusal('invalid_publication', 'conflicting ' + kind));
    expect(client.counts.dispatches).toBe(2);
  },
);

it('keeps stable meaning when a result is renamed and provider wording changes', () => {
  const { read, caller, doc, rain } = fixture();
  read();
  doc.info.version = '2';
  rain.title = 'New prose';
  expect(read).toThrow(refusal('stale_reply'));
  caller.outputs[0].name = 'daily';
  expect(read()).toEqual({ daily: 13 });
});

it.each(['operation', 'input', 'output'])(
  'requires current permission for an alias-only %s identity',
  kind => {
    const { read, caller, get, rain, client, doc } = fixture();
    const aliases = ['alternate'];
    if (kind === 'operation') {
      caller.operationAliases = aliases;
      get.summary = 'Alternate';
    }
    if (kind === 'input') {
      caller.inputs.station.aliases = aliases;
      get.parameters[0].description = 'Alternate';
    }
    if (kind === 'output') {
      caller.outputs[0].aliases = aliases;
      rain.title = 'Alternate';
    }
    read();
    aliases.length = 0;
    expect(read).toThrow(refusal('no_match'));
    expect(client.counts.dispatches).toBe(1);
    doc.info.version = '2';
    get.summary = requirement.operation;
    get.parameters[0].description = 'Station';
    rain.title = 'Precipitation amount';
    expect(read()).toEqual({ amount: 13 });
    doc.info.version = '3';
    get.summary = get.parameters[0].description = rain.title = 'New prose';
    expect(read).toThrow(refusal('stale_reply'));
    expect(read()).toEqual({ amount: 13 });
  },
);

it('keeps the alias history for conflict checks after withdrawal', () => {
  const { read, caller, rain, doc, client } = fixture();
  caller.outputs[0].aliases = ['gauge catch'];
  rain.title = 'Gauge catch';
  read();
  delete caller.outputs[0].aliases;
  expect(read).toThrow(refusal('no_match', 'output'));
  doc.info.version = '2';
  rain.title = 'Precipitation amount';
  rain['x-identity']!.version = '2';
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(client.counts.dispatches).toBe(1);
});

it.each(['', '.', '..'])('refuses unsafe station segment %j', value => {
  const { read, caller, client } = fixture();
  caller.inputs.station.value = value;
  expect(read).toThrow(refusal('invalid_request', 'station'));
  expect(client.counts.dispatches).toBe(0);
});

it.each(['__proto__', 'prototype', 'constructor'])('refuses unsafe own property %s', name => {
  const { read, rain, observed, client } = fixture();
  observed.properties = { [name]: rain };
  expect(read).toThrow(refusal('invalid_publication', 'unsafe output path'));
  expect(client.counts.dispatches).toBe(0);
});

it.each([false, true])(
  'learns independent wording before withdrawal only when unique (ambiguous=%s)',
  ambiguous => {
    const { caller, read, doc, observed, rain, source } = fixture();
    caller.outputs[0].aliases = ['Gauge catch'];
    rain.title = 'Gauge catch';
    read();
    doc.info.version = '2';
    rain.title = 'Precipitation amount';
    if (ambiguous) {
      observed.properties.extra = { ...rain, 'x-identity': { id: 'extra', version: '1' } };
    }
    expect(read).toThrow(refusal('stale_reply'));
    read();
    doc.info.version = '3';
    rain.title = 'Reworded';
    delete observed.properties.extra;
    expect(read).toThrow(refusal('stale_reply'));
    delete caller.outputs[0].aliases;
    if (ambiguous) {
      expect(read).toThrow(refusal('no_match', 'output'));
      expect(source.executions).toBe(2);
    } else expect(read()).toEqual({ amount: 13 });
  },
);

it.each(
  [
    ['role', 'invalid_publication', 'conflicting output identity'],
    ['version', 'invalid_publication', 'conflicting meaning versions'],
    ['scope', 'invalid_request', 'requested twice'],
  ] as const,
)(
  'rejects a repeated measurement with a conflicting %s before learning',
  (problem, code, reason) => {
    const { observed, rain, caller, read, client } = fixture();
    const next = { ...caller.outputs[0], name: 'next' };
    if (problem !== 'scope') {
      next.scope = 'Forecast';
      if (problem === 'role') next.label = 'Other measure';
      observed.properties.next = {
        ...rain,
        title: next.label,
        'x-scope': next.scope,
        'x-identity': { ...rain['x-identity']!, version: problem === 'version' ? '2' : '1' },
      };
    }
    caller.outputs.push(next);
    expect(read).toThrow(refusal(code, reason));
    expect(client.counts.dispatches).toBe(0);
    caller.outputs.pop();
    expect(read()).toEqual({ amount: 13 });
    expect(client.counts.hits).toBe(0);
  },
);

it.each([false, true])('merges evidence but checks current aliases, reversed=%s', reverse => {
  const { doc, observed, rain, caller, read, execute } = fixture();
  rain.title = 'Recorded';
  const next = { ...rain, title: 'Gauge catch', 'x-scope': 'Forecast' };
  observed.properties.next = next;
  caller.outputs[0].aliases = ['Recorded'];
  caller.outputs.push({
    ...caller.outputs[0],
    name: 'next',
    scope: 'Forecast',
    aliases: ['Gauge catch'],
  });
  if (reverse) caller.outputs.reverse();
  execute.mockReturnValue({ observed: { rain: 1, next: 2 } });
  expect(read()).toEqual({ amount: 1, next: 2 });
  doc.info.version = 'v2';
  rain.title = next.title = 'Reworded';
  expect(read).toThrow(refusal('stale_reply'));
  expect(read()).toEqual({ amount: 1, next: 2 });
  delete caller.outputs[0].aliases;
  expect(read).toThrow(refusal('no_match', 'output'));
  expect(execute).toHaveBeenCalledTimes(2);
});

it('blocks label fallback after a learned ID moves and changes version', () => {
  const { doc, observed, rain, caller, read, client, execute, source } = fixture();
  const sibling = { ...caller.outputs[0], name: 'other', scope: 'Other' };
  observed.properties.other = {
    ...rain,
    'x-scope': sibling.scope,
    'x-identity': { id: 'other', version: '1' },
  };
  execute.mockReturnValue({ observed: { rain: 13, other: 42 } });
  const readSibling = () => client.read('A', source, { ...caller, outputs: [sibling] });
  expect(read()).toEqual({ amount: 13 });
  expect(readSibling()).toEqual({ other: 42 });

  doc.info.version = 'v2';
  observed.properties.moved = {
    ...rain,
    'x-scope': 'Forecast',
    'x-identity': { id: rain['x-identity']!.id, version: '2' },
  };
  rain['x-identity'] = { id: 'replacement', version: '1' };
  expect(read).toThrow(refusal('stale_reply'));
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(client.counts.dispatches).toBe(3);
  expect(source.executions).toBe(2);
  expect(readSibling()).toEqual({ other: 42 });
  expect(source.executions).toBe(3);
});

it.each(['parent', 'description'])('infers scope from the %s in caller vocabulary', basis => {
  const { caller, get, rain, read } = fixture();
  delete rain['x-scope'];
  caller.outputs[0].scope = 'Measured';
  caller.contexts = { Measured: basis === 'parent' ? ['observed'] : ['Measurements'] };
  if (basis === 'description') get.description = 'Measurements';
  expect(read()).toEqual({ amount: 13 });
});

it('takes no scope from an object further out than the one that holds the output', () => {
  const { caller, observed, rain, read, source } = fixture();
  delete rain['x-scope'];
  caller.outputs[0].scope = 'Measured';
  caller.contexts = { Measured: ['observed'] };
  observed.properties = { model: { type: 'object', properties: { rain } } };
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  expect(source.executions).toBe(0);
});

it('refuses a forecast description that contradicts the observed scope', () => {
  const { caller, get, read, source } = fixture();
  caller.contexts = { Forecast: ['Outlook'] };
  get.description = 'Outlook';
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  expect(source.executions).toBe(0);
});

it('reports each output’s evidence by name even when the proposed order differs', () => {
  const { doc, schema, caller } = fixture();
  const prior = validate(caller, doc, new Map(), binding).identities;
  Object.assign(
    schema.properties,
    amount('tomorrow', 'rain', 'Precipitation amount', 'Forecast', { id: 'f', version: '1' })
      .properties,
  );
  caller.outputs.push({ ...caller.outputs[0], name: 'next', scope: 'Forecast' });
  const proposal = propose(caller, doc, prior);
  proposal.outputs.reverse();
  expect(validate(caller, doc, prior, proposal).proof).toMatchObject({
    outputs: { amount: 'id', next: 'label' },
  });
});

const at = (path: string, from = '08', until = '09') => ({
  ...originalKey.request,
  path,
  query: { from: `2030-05-10T${from}:00:00Z`, until: `2030-05-10T${until}:00:00Z` },
  provider: 'A',
  expectedContractVersion: 'v1',
});

it('sends each read’s own station and interval through one binding', () => {
  const { read, caller, execute, client } = fixture();
  const { station, start, end } = caller.inputs;
  read();
  station.value = 'A/B';
  read();
  station.value = 'S18';
  start.value = '2030-05-10T09:00:00Z';
  end.value = '2030-05-10T10:00:00Z';
  read();
  // A failed decode withholds one value and leaves the shared binding alone.
  station.value = 'S19';
  execute.mockReturnValueOnce({});
  expect(read).toThrow(refusal('invalid_reply'));
  station.value = 'S20';
  expect(read()).toEqual({ amount: 13 });
  caller.allowedProviders = ['B'];
  station.value = 'S21';
  expect(read).toThrow(refusal('permission_denied'));
  expect(execute.mock.calls).toEqual([
    [at('/stations/S17/rain')],
    [at('/stations/A%2FB/rain')],
    [at('/stations/S18/rain', '09', '10')],
    [at('/stations/S19/rain', '09', '10')],
    [at('/stations/S20/rain', '09', '10')],
  ]);
  expect(client.counts.proposals).toBe(1);
});

it('shares nothing from a read that failed to decode', () => {
  const { read, caller, execute, client } = fixture();
  execute.mockReturnValueOnce({});
  expect(read).toThrow(refusal('invalid_reply'));
  caller.inputs.station.value = 'S18';
  read();
  expect(client.counts).toMatchObject({ hits: 0, proposals: 2 });
});

it.each(
  [
    ['scope', 'incompatible_definition', ({ caller }) => {
      caller.outputs[0].scope = 'Forecast';
    }],
    ['unit', 'incompatible_definition', ({ caller }) => {
      caller.outputs[0].unit = 'in';
    }],
    ['media type', 'invalid_request', ({ caller }) => {
      caller.mediaType = 'text/plain';
    }],
    ['meaning version', 'incompatible_definition', ({ doc, rain, read }) => {
      doc.info.version = 'v2';
      rain['x-identity']!.version = '2';
      expect(read).toThrow(refusal('stale_reply'));
    }],
  ] as [
    string,
    'incompatible_definition' | 'invalid_request',
    (f: ReturnType<typeof fixture>) => void,
  ][],
)('refuses another %s for a new station despite a shared binding', (_, code, change) => {
  const f = fixture();
  f.read();
  f.caller.inputs.station.value = 'S18';
  change(f);
  f.caller.inputs.station.value = 'S19';
  expect(f.read).toThrow(refusal(code));
  expect(f.source.executions).toBe(1);
});

it('repairs a shared binding once for every station after a move', () => {
  const { doc, read, caller, execute, client } = fixture();
  const { station } = caller.inputs;
  read();
  Object.assign(doc, structuredClone(revised));
  execute.mockReturnValue(responses.revised);
  station.value = 'S18';
  expect(read).toThrow(refusal('stale_reply'));
  const site = (value: string) => [{
    ...revisedKey.request,
    query: { ...revisedKey.request.query, site: value },
    provider: 'A',
    expectedContractVersion: 'v2',
  }];
  expect(read()).toEqual({ amount: 27 });
  station.value = '..';
  expect(read()).toEqual({ amount: 27 });
  // The stale read never executes. A dot segment is unsafe in a path but not in a query.
  expect(execute.mock.calls.slice(1)).toEqual([site('S18'), site('..')]);
  expect(client.counts).toMatchObject({ evictions: 1, proposals: 2 });
});

it('asks a custom proposer about every distinct value', () => {
  const { source } = fixture();
  const asked: string[] = [];
  const client = session((c, doc, prior) => {
    const station = c.inputs.station.value;
    asked.push(station);
    if (station === 'S18') throw Error('not this station');
    return propose(c, doc, prior);
  });
  const read = (station: string) => {
    const caller = structuredClone(requirement);
    caller.inputs.station.value = station;
    return client.read('A', source, caller);
  };
  read('S17');
  expect(() => read('S18')).toThrow('not this station');
  read('S19');
  read('S17');
  read('S19');
  expect(asked).toEqual(['S17', 'S18', 'S19']);
});

it.each(['S17', 'S18'])(
  'follows a newly learned ID for %s instead of refusing the binding it displaced',
  station => {
    const { observed, rain, schema, caller, execute, read } = fixture();
    const shared = { id: 'shared', version: '1' };
    delete rain['x-identity'];
    observed.properties.gauge = { ...rain, title: 'Gauge catch', 'x-identity': shared };
    Object.assign(
      schema.properties,
      amount('outlook', 'rain', 'Precipitation amount', 'Forecast', shared).properties,
    );
    execute.mockReturnValue({ observed: { rain: 1, gauge: 2 }, outlook: { rain: 3 } });
    expect(read()).toEqual({ amount: 1 });
    caller.outputs[0].scope = 'Forecast';
    expect(read()).toEqual({ amount: 3 });
    // The label chose `rain` before the ID was known. A known ID outranks a label.
    caller.outputs[0].scope = 'Observed';
    caller.inputs.station.value = station;
    expect(read()).toEqual({ amount: 2 });
  },
);

it('rediscovers for a refused read only when its own values are tried again', () => {
  const { read, caller, client } = fixture();
  const { station } = caller.inputs;
  read();
  station.value = '..';
  expect(read).toThrow(refusal('invalid_request', 'unsafe path input'));
  station.value = 'S18';
  read();
  expect(client.counts.discoveries).toBe(1);
  station.value = '..';
  expect(read).toThrow(refusal('invalid_request', 'unsafe path input'));
  expect(client.counts.discoveries).toBe(2);
});

// The number is the bound on remembered refusals. Change it only with that policy.
it('rediscovers after 1,000 distinct refused reads, so a repaired contract is noticed', () => {
  const { read, caller, rain, client } = fixture();
  rain.title = 'Reworded';
  delete rain['x-identity'];
  for (let i = 0; i < 1000; i++) {
    caller.inputs.station.value = 'S' + i;
    expect(read).toThrow(refusal('no_match'));
  }
  expect(client.counts.discoveries).toBe(1);
  rain.title = 'Precipitation amount';
  caller.inputs.station.value = 'S1000';
  expect(read()).toEqual({ amount: 13 });
  expect(client.counts.discoveries).toBe(2);
  // That discovery cleared them, so the next read does not pay for another.
  caller.inputs.station.value = 'S1001';
  read();
  expect(client.counts.discoveries).toBe(2);
});
