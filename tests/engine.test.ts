import { expect, it, jest } from '@jest/globals';
import { binding, original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import { install } from '../dev_docs/research/experiments/weather/install';
import {
  forecast,
  incompatible,
  interpretive,
  ordinary,
  revised,
} from '../dev_docs/research/experiments/weather/publications';
import type { Publication } from '../src/contract';
import { refusal } from './failure';
import { ordinaryKey, originalKey, responses, revisedKey } from './keys';

function start(
  doc = original,
  shipped = binding,
  caller = requirement,
  key = originalKey,
  body: unknown = responses.original,
) {
  const send = jest.fn(() => body);
  const client = install(caller, doc, shipped, send);
  expect(send.mock.calls).toStrictEqual([[key.request]]);
  expect(shipped.outputs[0].path).toEqual(key.path);
  expect(client.value).toBe(key.value);
  return client;
}

function check(
  client: ReturnType<typeof start>,
  doc: Publication,
  basis: string,
  key: typeof originalKey | typeof revisedKey | typeof ordinaryKey,
  body: unknown,
) {
  const result = client.match(doc);
  expect(result.proof).toStrictEqual({
    operation: basis,
    inputs: { station: basis, start: basis, end: basis },
    outputs: { amount: basis },
  });
  expect(result.binding.outputs).toStrictEqual([{
    name: 'amount',
    scope: 'Observed',
    path: key.path,
  }]);
  const [parent, field] = key.path;
  for (
    const [response, expected] of [
      [body, key.value],
      [{ [parent]: { [field]: -91 } }, -91],
    ] as const
  ) {
    const send = jest.fn(() => response);
    expect(result.execute(result.binding, send)).toBe(expected);
    expect(send.mock.calls).toStrictEqual([[key.request]]);
  }
}

it('runs the shipped A v1 mapping again with a fresh response', () => {
  start(original, binding, requirement, { ...originalKey, value: 72 }, { observed: { rain: 72 } });
});

it('blocks setup for swapped shipped roles before dispatch or an invalid result after dispatch', () => {
  const send = jest.fn(() => ({}));
  const inputs = { ...binding.inputs, start: binding.inputs.end, end: binding.inputs.start };
  expect(() => install(requirement, original, { ...binding, inputs }, send)).toThrow(
    refusal('invalid_proposal', 'start'),
  );
  expect(send).not.toHaveBeenCalled();
  expect(() => install(requirement, original, binding, send)).toThrow(
    refusal('invalid_reply', 'missing output'),
  );
});

it('A v1 → A v2 repairs every element by ID even when all labels change', () => {
  const client = start();
  check(client, revised, 'id', revisedKey, responses.revised);
  const copy = structuredClone(revised);
  const get = copy.paths['/hourly'].get;
  get.summary = 'Hourly accumulation';
  get.parameters.forEach((p, i) => {
    p.description = ['Beginning', 'Location', 'Ending'][i];
  });
  get.parameters.reverse();
  check(client, copy, 'id', revisedKey, responses.revised);
});

it('A v1 → B uses labels even for B end whose ID spells A station', () => {
  check(start(), ordinary, 'label', ordinaryKey, responses.ordinary);
});

it('ignores B’s different meaning version for the ID shared with A station', () => {
  const copy = structuredClone(ordinary);
  const end = copy.paths['/totals/{sensor}'].get.parameters[2];
  expect(end['x-identity']).toEqual({ id: 'a11', version: '1' });
  end['x-identity']!.version = '2';
  check(start(), copy, 'label', ordinaryKey, responses.ordinary);
});

it('keeps the installed A prior after a successful switch and a failed repair', () => {
  const client = start();
  check(client, ordinary, 'label', ordinaryKey, responses.ordinary);
  expect(() => client.match(incompatible)).toThrow(
    refusal('incompatible_definition', 'meaning version'),
  );
  check(client, revised, 'id', revisedKey, responses.revised);
  check(client, ordinary, 'label', ordinaryKey, responses.ordinary);
});

it('refuses B at match time when the caller permits only A', () => {
  const client = start(original, binding, { ...requirement, allowedProviders: ['A'] });
  expect(() => client.match(ordinary)).toThrow(refusal('permission_denied'));
});

it('rechecks permission before sending an unchanged binding after B is revoked', () => {
  const caller = structuredClone(requirement);
  const result = start(original, binding, caller).match(ordinary);
  expect(result.binding.provider).toBe('B');
  caller.allowedProviders = ['A'];
  const send = jest.fn();
  expect(() => result.execute(result.binding, send)).toThrow(refusal('permission_denied'));
  expect(send).not.toHaveBeenCalled();
});

it('refuses a cross-provider start/end ID collision without a matching label', () => {
  const copy = structuredClone(ordinary);
  const end = copy.paths['/totals/{sensor}'].get.parameters[2];
  end['x-identity']!.id = 'a13';
  end.description = 'Unknown';
  expect(() => start().match(copy)).toThrow(refusal('no_match', 'end'));
});

it.each(
  [
    ['changed meaning', incompatible, 'incompatible_definition', 'meaning version'],
    ['forecast', forecast, 'incompatible_definition', 'scope'],
    ['unrecognized paraphrase', interpretive, 'no_match', 'output'],
  ] as const,
)('refuses %s before execution', (_, doc, code, fragment) => {
  const client = start();
  expect(() => client.match(doc)).toThrow(refusal(code, fragment));
});

it.each(['operation', 'start', 'end', 'station', 'output'])(
  'checks the %s version independently of scope and wording',
  role => {
    const copy = structuredClone(original);
    const get = copy.paths['/stations/{code}/rain'].get;
    const parent = get.responses['200'].content['application/json'].schema.properties.observed;
    if (parent.type !== 'object' || parent.properties.rain.type !== 'number') {
      throw new Error('bad fixture');
    }
    const element = role === 'operation' ? get : role === 'output'
      ? parent.properties.rain
      : get.parameters.find(p => p.name === binding.inputs[role].name)!;
    element['x-identity']!.version = '2';
    expect(() => start().match(copy)).toThrow(
      refusal('incompatible_definition', 'meaning version'),
    );
  },
);

it('rejects ambiguous labels, incompatible units and an unauthorized GET', () => {
  const client = start();
  const copy = structuredClone(ordinary);
  const get = copy.paths['/totals/{sensor}'].get;
  const parent = get.responses['200'].content['application/json'].schema.properties.observed;
  if (parent.type !== 'object' || parent.properties.total.type !== 'number') {
    throw new Error('bad fixture');
  }
  const total = parent.properties.total;
  parent.properties.extra = { ...total, 'x-identity': { id: 'other', version: '1' } };
  expect(() => client.match(copy)).toThrow(refusal('ambiguous_match'));
  delete parent.properties.extra;
  total.description = 'Unit: cm';
  expect(() => client.match(copy)).toThrow(refusal('incompatible_definition', 'representation'));
  total.description = 'Unit: mm';
  get.summary = 'Unrequested service';
  expect(() => client.match(copy)).toThrow(refusal('no_match', 'operation'));
});

it.each(
  [
    [{ provider: 'unlisted' }, 'provider'],
    [{ provider: 'A' }, 'provider'],
    [{ operationId: 'otherRead' }, 'operation'],
  ] as const,
)('executor rejects forged %j with zero transport calls', (patch, fragment) => {
  const result = start().match(ordinary);
  const send = jest.fn();
  Object.assign(result.binding, patch);
  expect(() => result.execute(result.binding, send)).toThrow(refusal('invalid_proposal', fragment));
  expect(send).not.toHaveBeenCalled();
});

// Rename exact string tokens in both object keys and values, including routes.
function rename<T>(value: T): T {
  const names: Record<string, string> = {
    A: 'north',
    B: 'south',
    readRain: 'r0',
    getHourly: 'r1',
    readTotals: 'r2',
    '/stations/{code}/rain': '/first/{x}',
    '/hourly': '/second',
    '/totals/{sensor}': '/third/{y}',
    '/stations/S17/rain': '/first/S17',
    '/totals/S17': '/third/S17',
    code: 'x',
    sensor: 'y',
    from: 'q0',
    until: 'q1',
    begin: 'q2',
    finish: 'q3',
    site: 'q4',
    lower: 'q5',
    upper: 'q6',
    observed: 'container',
    rain: 'leaf0',
    depth: 'leaf1',
    total: 'leaf2',
  };
  return JSON.parse(
    JSON.stringify(value).replace(
      /"([^"]*)"/g,
      (_, token: string) =>
        JSON.stringify(names[token] ?? (/^[ab]\d+$/.test(token) ? 'opaque-' + token : token)),
    ),
  );
}

it.each(
  [
    [revised, 'id', revisedKey, responses.revised],
    [ordinary, 'label', ordinaryKey, responses.ordinary],
  ] as const,
)('preserves the mapping after consistent renaming for %#', (doc, basis, key, body) => {
  const client = start(
    rename(original),
    rename(binding),
    rename(requirement),
    rename(originalKey),
    rename(responses.original),
  );
  check(client, rename(doc), basis, rename(key), rename(body));
});
