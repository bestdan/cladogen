import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type FailureCode,
  propose,
  type Publication,
  type Request,
  type SeriesRequirement,
  session,
} from '../src';
import { refusal } from './failure';

// A reply that names a newer contract version than its request was built from. These providers answer
// whatever version the request expects.

type Loose = any;
function fixture(proposer = propose) {
  const doc: Loose = structuredClone(original);
  const get = doc.paths['/stations/{code}/rain'].get;
  const observed = get.responses['200'].content['application/json'].schema.properties.observed;
  const { rain } = observed.properties;
  const caller: SeriesRequirement = structuredClone(requirement);
  const body: Loose = { observed: { rain: 13 } };
  const source = {
    discover: jest.fn((): Publication => doc),
    dispatch: jest.fn((_: Request): { contractVersion?: string; body?: unknown } => ({
      contractVersion: doc.info.version,
      body,
    })),
  };
  const client = session(proposer);
  const read = () => client.read('A', source, caller);
  // The session holds v1, has read from it, and doesn't know that v2 is out.
  const release = () => {
    expect(read()).toEqual({ amount: 13 });
    doc.info.version = 'v2';
    body.observed.rain = 14;
    source.discover.mockClear();
    source.dispatch.mockClear();
  };
  const calls = () => [source.discover, source.dispatch].map(call => call.mock.calls.length);
  return { doc, get, observed, rain, caller, body, source, client, read, release, calls };
}
const stale = refusal('stale_reply', 'stale contract version');

it('returns the values of a reply if the new contract would ask for them in the same way', () => {
  const { doc, source, client, read, release, calls } = fixture();
  release();
  // Nothing that this read uses.
  doc.paths['/history'] = { get: { operationId: 'history', summary: 'History', responses: {} } };
  expect(read()).toEqual({ amount: 14 });
  // One request, and one download of the new contract.
  expect(calls()).toEqual([1, 1]);
  expect(source.dispatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedContractVersion: 'v1' }),
  );
  const { proposals } = client.counts;
  expect(read()).toEqual({ amount: 14 });
  expect(calls()).toEqual([1, 2]);
  expect(source.dispatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedContractVersion: 'v2' }),
  );
  expect(client.counts.proposals).toBe(proposals);
});

it('returns an output that moved from the place that the new contract gives', () => {
  const { observed, rain, body, read, release, calls } = fixture();
  release();
  // Another measure takes the old place.
  observed.properties = {
    depth: rain,
    rain: { ...rain, title: 'Snowfall', 'x-identity': { id: 'snow', version: '1' } },
  };
  body.observed = { depth: 14, rain: 99 };
  expect(read()).toEqual({ amount: 14 });
  expect(calls()).toEqual([1, 1]);
});

it('returns text and a series from the places that the new contract gives', () => {
  const { observed, caller, body, doc, read, calls } = fixture();
  const list = (title: string) => ({
    type: 'array',
    items: {
      type: 'object',
      properties: {
        hour: { type: 'integer', title: 'Hour', 'x-unit': 'h' },
        depth: { type: 'number', title, 'x-unit': 'mm', 'x-scope': 'Observed' },
      },
    },
  });
  const text = (title: string) => ({ type: 'string', title, enum: ['raw'], 'x-scope': 'Observed' });
  Object.assign(observed.properties, { method: text('Correction'), hours: list('Hourly rain') });
  Object.assign(body.observed, { method: 'raw', hours: [{ hour: 1, depth: 2 }] });
  const scope = 'Observed';
  caller.outputs = [
    { name: 'correction', label: 'Correction', scope, type: 'string', values: ['raw'] },
    {
      name: 'hours',
      key: 'hour',
      columns: [
        { name: 'hour', label: 'Hour', scope: null, type: 'number', unit: 'h' },
        { name: 'depth', label: 'Hourly rain', scope, type: 'number', unit: 'mm' },
      ],
    },
  ];
  expect(read()).toEqual({ correction: 'raw', hours: [{ hour: 1, depth: 2 }] });
  doc.info.version = 'v2';
  Object.assign(observed.properties, {
    method: text('Gauge'),
    basis: text('Correction'),
    hours: list('Hourly snow'),
    hourly: list('Hourly rain'),
  });
  const moved = { basis: 'raw', hourly: [{ hour: 1, depth: 3 }] };
  Object.assign(body.observed, { method: 'other', hours: [{ hour: 1, depth: 99 }], ...moved });
  expect(read()).toEqual({ correction: 'raw', hours: [{ hour: 1, depth: 3 }] });
  expect(calls()).toEqual([2, 2]);
});

// Each change leaves a number at the old path, so reading the reply anyway would return 14.
const changes: [string, (f: ReturnType<typeof fixture>) => void][] = [
  ['the route', ({ doc }) => {
    doc.paths = { '/rain/{code}': doc.paths['/stations/{code}/rain'] };
  }],
  ['the name of an input', ({ get }) => {
    get.parameters[1].name = 'begin';
  }],
  // The names stay, so only the values that they carry show the change.
  ['which input a name stands for', ({ get }) => {
    const [, start, end] = get.parameters;
    [start.name, end.name] = [end.name, start.name];
    get.parameters = [get.parameters[0], end, start];
  }],
  ['the unit', ({ rain }) => {
    rain.description = 'Unit: in';
  }],
  ['the scope', ({ rain }) => {
    rain['x-scope'] = 'Forecast';
  }],
  ['the meaning version', ({ rain }) => {
    rain['x-identity'].version = '2';
  }],
  ['the label and the ID', ({ rain }) => {
    Object.assign(rain, { title: 'Reworded', 'x-identity': { id: 'other', version: '1' } });
  }],
  ['how many outputs have its ID', ({ observed, rain }) => {
    observed.properties.twin = { ...rain };
  }],
  ['the inputs that it requires', ({ get }) => {
    const { schema } = get.parameters[1];
    get.parameters.push({
      name: 'mode',
      in: 'query',
      description: 'Mode',
      required: true,
      schema,
    });
  }],
];
it.each(changes)('withholds the reply if the new contract changes %s', (_, change) => {
  const f = fixture();
  f.release();
  change(f);
  expect(f.read).toThrow(stale);
  expect(f.calls()).toEqual([1, 1]);
});

it('withholds a reply from a contract that was replaced before the download', () => {
  const { doc, source, read, release, calls } = fixture();
  release();
  source.discover.mockImplementationOnce(() => {
    doc.info.version = 'v3';
    return doc;
  });
  const body = jest.fn();
  source.dispatch.mockReturnValueOnce({
    contractVersion: 'v2',
    get body() {
      return body();
    },
  });
  expect(read).toThrow(stale);
  expect(body).not.toHaveBeenCalled();
  // It does not download again to look for a version that agrees.
  expect(calls()).toEqual([1, 1]);
  expect(read()).toEqual({ amount: 14 });
  expect(calls()).toEqual([1, 2]);
});

it.each([['no body', {}], ['null for its body', { body: null }]])(
  'withholds a reply with %s',
  (_, rest) => {
    const { source, read, release } = fixture();
    release();
    source.dispatch.mockReturnValueOnce({ contractVersion: 'v2', ...rest });
    expect(read).toThrow(stale);
    expect(read()).toEqual({ amount: 14 });
  },
);

it('reports a fault in a reply that it reads as in any other reply', () => {
  const { body, read, release } = fixture();
  release();
  body.observed.rain = 'wet';
  expect(read).toThrow(refusal('invalid_reply', 'invalid scalar'));
});

it.each<[string, (caller: SeriesRequirement) => void]>([
  ['permission is withdrawn', caller => {
    caller.allowedProviders = [];
  }],
  ['the request is edited', caller => {
    caller.inputs.station.value = 'S18';
  }],
])('withholds the reply if %s during the download', (_, change) => {
  const { doc, source, caller, read, release } = fixture();
  release();
  source.discover.mockImplementationOnce(() => {
    change(caller);
    return doc;
  });
  expect(read).toThrow(stale);
});

it('withholds the reply if the proposer fails, and lets the next read meet the fault', () => {
  let broken = false;
  const { observed, rain, read, release, calls } = fixture((...asked) => {
    if (broken) throw new TypeError('bug');
    return propose(...asked);
  });
  release();
  broken = true;
  observed.properties = { depth: rain };
  expect(read).toThrow(stale);
  expect(read).toThrow(TypeError);
  expect(calls()).toEqual([1, 1]);
});

it('compares what it sent, whatever the adapter then does to the request', () => {
  const { doc, body, source, read, release } = fixture();
  release();
  source.dispatch.mockImplementationOnce(request => {
    request.query.token = 'secret';
    return { contractVersion: doc.info.version, body };
  });
  expect(read()).toEqual({ amount: 14 });
});

// The new label is right only for a session that has learned the ID under the old one.
const reword = ({ doc, rain }: ReturnType<typeof fixture>) => {
  doc.info.version += '+';
  rain.title = 'Reworded';
};
it('learns from a reply that it reads after the contract changed', () => {
  const f = fixture();
  delete f.rain['x-identity'];
  f.release();
  f.rain['x-identity'] = { id: 'new', version: '1' };
  expect(f.read()).toEqual({ amount: 14 });
  reword(f);
  expect(f.read()).toEqual({ amount: 14 });
});

it.each<[string, FailureCode, (f: ReturnType<typeof fixture>) => void]>([
  ['needs another request', 'stale_reply', ({ get }) => {
    get.parameters[1].name = 'begin';
  }],
  ['has no body', 'stale_reply', ({ source }) => {
    source.dispatch.mockReturnValueOnce({ contractVersion: 'v2' });
  }],
  ['holds a fault', 'invalid_reply', ({ source }) => {
    source.dispatch.mockReturnValueOnce({ contractVersion: 'v2', body: {} });
  }],
])('learns nothing from a reply after the contract changed that %s', (_, code, change) => {
  const f = fixture();
  delete f.rain['x-identity'];
  f.release();
  f.rain['x-identity'] = { id: 'new', version: '1' };
  change(f);
  expect(f.read).toThrow(refusal(code));
  reword(f);
  // The first of these finds the change, and has its own reply withheld.
  expect(f.read).toThrow(stale);
  expect(f.read).toThrow(refusal('no_match'));
});
