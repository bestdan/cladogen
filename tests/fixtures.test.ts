import { expect, it } from '@jest/globals';
import { binding, original } from '../experiments/weather/client/installed';
import { requirement } from '../experiments/weather/client/requirement';
import {
  forecast,
  incompatible,
  interpretive,
  ordinary,
  revised,
} from '../experiments/weather/publications';
import type { Binding, Publication } from '../src/contract';
import { interpretiveKey, ordinaryKey, originalKey, refusals, responses, revisedKey } from './keys';

// Inspect the single fixed shape used by these fixtures. Never search for a binding.
function inspect(doc: Publication) {
  const routes = Object.keys(doc.paths);
  expect(routes).toHaveLength(1);
  const route = routes[0] as `/${string}`;
  expect(Object.keys(doc.paths[route])).toEqual(['get']);
  const get = doc.paths[route].get;
  const slots = Array.from(route.matchAll(/\{([^}]+)\}/g), match => match[1]);
  expect(get.parameters.filter(p => p.in === 'path').map(p => p.name)).toEqual(slots);
  expect(get.parameters).toHaveLength(3);
  expect(new Set(get.parameters.map(p => p.in + ':' + p.name)).size).toBe(3);
  for (const parameter of get.parameters) {
    expect(parameter.required).toBe(true);
    expect(parameter.schema).toStrictEqual(
      parameter.description === 'Station'
        ? { type: 'string' }
        : { type: 'string', format: 'date-time' },
    );
  }
  expect(Object.keys(get.responses)).toEqual(['200']);
  const content = get.responses['200'].content;
  expect(Object.keys(content)).toEqual(['application/json']);
  const schema = content['application/json'].schema;
  const parents = Object.entries(schema.properties);
  expect(parents).toHaveLength(1);
  const [parent, group] = parents[0];
  if (group.type !== 'object') throw Error('Expected a scoped parent');
  const children = Object.entries(group.properties);
  expect(children).toHaveLength(1);
  const [field, leaf] = children[0];
  if (leaf.type !== 'number') throw Error('Expected a numeric leaf');
  expect(leaf.description).toBe('Unit: mm');
  expect(parent).toBe(leaf['x-scope']?.toLowerCase());
  const roles = Object.fromEntries(get.parameters.map(p => [p.description, p['x-identity']]));
  const ids: Record<string, typeof get['x-identity']> = {
    operation: get['x-identity'],
    ...roles,
    output: leaf['x-identity'],
  };
  expect(new Set(Object.values(ids).map(i => i!.id)).size).toBe(5);
  return { route, get, leaf, path: [parent, field], ids };
}

it('resolves the installed assignments against A v1 and the independent key', () => {
  const { route, get, leaf, path } = inspect(original);
  expect(original.info).toEqual({ title: binding.provider, version: binding.revision });
  expect(binding.operationId).toBe(get.operationId);
  expect(get.summary).toBe(requirement.operation);
  const { station, start, end } = requirement.inputs;
  expect(Object.keys(binding.inputs).sort()).toEqual(['end', 'start', 'station']);
  for (const [role, input] of Object.entries(requirement.inputs)) {
    expect(get.parameters).toContainEqual(
      expect.objectContaining({
        ...binding.inputs[role],
        description: input.label,
        schema: { type: input.type, ...('format' in input && { format: input.format }) },
      }),
    );
  }
  expect(binding.inputs.station).toEqual({ in: 'path', name: 'code' });
  expect(route).toBe('/stations/{code}/rain');
  expect(originalKey.request).toEqual({
    method: 'GET',
    path: `/stations/${station.value}/rain`,
    query: {
      [binding.inputs.start.name]: start.value,
      [binding.inputs.end.name]: end.value,
    },
  });
  const [wanted] = requirement.outputs;
  expect(binding.outputs).toEqual([{ name: wanted.name, scope: wanted.scope, path }]);
  expect(leaf).toMatchObject({
    title: wanted.label,
    'x-scope': wanted.scope,
    type: wanted.type,
    description: `Unit: ${wanted.unit}`,
  });
  expect(path).toEqual(originalKey.path);
  expect(responses.original.observed.rain).toBe(originalKey.value);
});

it('gives a second reader without the app binding the same A identities', () => {
  for (const publication of [original, revised]) {
    const installed = inspect(publication);
    // A second consumer indexes the wire document by parameter name, in its own order.
    const independent: Publication = JSON.parse(JSON.stringify(publication));
    const { get } = Object.values(independent.paths)[0];
    const parameters = Object.fromEntries(get.parameters.map(p => [p.name, p['x-identity']]));
    const [station, start, end] = publication === original
      ? ['code', 'from', 'until']
      : ['site', 'begin', 'finish'];
    const { leaf } = inspect(independent);
    expect({
      operation: get['x-identity'],
      Station: parameters[station],
      'Interval start': parameters[start],
      'Interval end': parameters[end],
      output: leaf['x-identity'],
    }).toEqual(installed.ids);
  }
});

it('keeps compatible identities when A moves the fields', () => {
  const first = inspect(original);
  const second = inspect(revised);
  expect(revised.info).toEqual({ title: original.info.title, version: 'v2' });
  expect(second.ids).toEqual(first.ids);
  expect(second.get.operationId).not.toBe(first.get.operationId);
  const { station, start, end } = requirement.inputs;
  expect(revisedKey.request).toStrictEqual({
    method: 'GET',
    path: second.route,
    query: { begin: start.value, site: station.value, finish: end.value },
  });
  expect(second.route).not.toBe(first.route);
  expect(second.get.parameters.map(p => [p.description, p.name, p.in])).toEqual([
    ['Interval start', 'begin', 'query'],
    ['Station', 'site', 'query'],
    ['Interval end', 'finish', 'query'],
  ]);
  expect(second.path).not.toEqual(first.path);
  expect(second.path).toEqual(revisedKey.path);
  expect(second.leaf.title).not.toBe(first.leaf.title);
  expect(second.leaf['x-scope']).toBe(first.leaf['x-scope']);
  expect(second.leaf.description).toBe(first.leaf.description);
  expect(responses.revised.observed.depth).toBe(revisedKey.value);
});

it('distinguishes changed meaning from a new publication', () => {
  expect(incompatible.info).toEqual({ title: 'A', version: 'v3' });
  const before = inspect(revised).leaf;
  const { leaf: after, path: [parent, field] } = inspect(incompatible);
  expect(after['x-identity']!.id).toBe(before['x-identity']!.id);
  expect(after['x-identity']!.version).not.toBe(before['x-identity']!.version);
  expect(after['x-scope']).toBe('Forecast');
  expect(responses.incompatible).toStrictEqual({ [parent]: { [field]: expect.any(Number) } });
  expect(refusals.incompatible).toBe('incompatible meaning version');
});

it('keeps B independent even when its end role collides with A station', () => {
  const a = inspect(original);
  const b = inspect(ordinary);
  expect(ordinary.info).toEqual({ title: 'B', version: 'r1' });
  expect(interpretive.info).toEqual({ title: 'B', version: 'r2' });
  expect(forecast.info).toEqual({ title: 'B', version: 'r3' });
  expect(b.ids['Interval end']).toEqual(a.ids.Station);
  expect(b.ids.Station).not.toEqual(a.ids.Station);
  expect(b.get.summary).toBe(requirement.operation);
  const { station, start, end } = requirement.inputs;
  const other = inspect(interpretive);
  for (const [doc, key] of [[b, ordinaryKey], [other, interpretiveKey]] as const) {
    expect(doc.route).toBe('/totals/{sensor}');
    expect(doc.get.parameters.map(p => [p.description, p.name, p.in])).toEqual([
      [station.label, 'sensor', 'path'],
      [start.label, 'lower', 'query'],
      [end.label, 'upper', 'query'],
    ]);
    expect(key.request).toStrictEqual({
      method: 'GET',
      path: `/totals/${station.value}`,
      query: { lower: start.value, upper: end.value },
    });
  }
  expect(b.leaf.title).toBe(requirement.outputs[0].label);
  expect(b.leaf['x-scope']).toBe('Observed');
  expect(b.path).toEqual(ordinaryKey.path);
  expect(responses.ordinary.observed.total).toBe(ordinaryKey.value);
  expect(other.ids).toEqual(b.ids);
  expect(other.leaf.title).toBe('Gauge catch');
  expect(other.path).toEqual(interpretiveKey.path);
  expect(responses.interpretive.observed.total).toBe(interpretiveKey.value);
  const negative = inspect(forecast);
  expect(negative.get.parameters).toEqual(b.get.parameters);
  expect(negative.leaf.title).toBe(b.leaf.title);
  expect(negative.leaf['x-scope']).toBe('Forecast');
  const [parent, field] = negative.path;
  expect(responses.forecast).toStrictEqual({ [parent]: { [field]: expect.any(Number) } });
  expect(refusals.forecast).toBe('forecast only');
});

it('represents two named, scoped outputs in the binding type', () => {
  const pair: Binding = {
    ...binding,
    outputs: [binding.outputs[0], {
      name: 'prediction',
      scope: 'Forecast',
      path: ['forecast', 'rain'],
    }],
  };
  expect(pair.outputs.map(o => o.name)).toEqual(['amount', 'prediction']);
});

it('ships only the fixed requirement and the original mapping and declaration', () => {
  expect(requirement.allowedProviders).toEqual(['A', 'B']);
  const client = JSON.stringify({ requirement, original, binding });
  for (const doc of [revised, incompatible, ordinary, interpretive, forecast]) {
    const { route, get, path } = inspect(doc);
    for (const hint of [route, get.operationId, path[1], ...get.parameters.map(p => p.name)]) {
      expect(client).not.toContain(JSON.stringify(hint));
    }
  }
  for (const key of [originalKey, revisedKey, ordinaryKey, interpretiveKey]) {
    expect(client).not.toContain(':' + key.value);
  }
});
