import { describe, expect, it, jest } from '@jest/globals';
import {
  type MixedRequirement,
  offline,
  type Publication,
  type Requirement,
  session,
} from '../src';
import { refusal } from './failure';

const rain = {
  title: 'Rainfall',
  'x-scope': 'Observed',
  type: 'number',
  description: 'Unit: mm',
};
const identity = { id: 'rain', version: '1' };
const caller: Requirement = {
  allowedProviders: ['A'],
  operation: 'Read rainfall',
  inputs: {},
  mediaType: 'application/json',
  outputs: [{ name: 'rain', label: 'Rainfall', scope: 'Observed', type: 'number', unit: 'mm' }],
};
type Schema = Record<string, unknown>;

function fixture(
  properties: Record<string, Schema>,
  notices: unknown[] = [],
  request: MixedRequirement = caller,
) {
  const doc = {
    openapi: '3.1.0',
    info: { title: 'A', version: '1' },
    paths: {
      '/rain': {
        get: {
          operationId: 'rain',
          summary: caller.operation,
          'x-removed': notices,
          responses: {
            200: {
              content: {
                'application/json': { schema: { type: 'object', properties } },
              },
            },
          },
        },
      },
    },
  } as unknown as Publication;
  const body = { a: 13, b: 99 };
  const execute = jest.fn(() => body);
  const source = offline(() => doc, execute);
  const client = session();
  const held = { operationId: 'rain', outputs: request.outputs };
  return {
    execute,
    read: () => client.read('A', source, request),
    check: () => client.checkOutputs('A', doc, held),
    reply: () => client.readReply('A', doc, held, { contractVersion: '1', body }),
  };
}

function split(schema: Schema, keyword: string, keys: string[]) {
  const entries = Object.entries(schema);
  const existing = schema[keyword];
  return {
    ...Object.fromEntries(entries.filter(([key]) => !keys.includes(key))),
    [keyword]: [
      ...Array.isArray(existing) ? existing : [],
      Object.fromEntries(entries.filter(([key]) => keys.includes(key))),
    ],
  };
}

describe.each(['allOf', 'anyOf', 'oneOf'])('%s in an output', keyword => {
  it.each(
    [
      ['title', ['title']],
      ['scope', ['x-scope']],
      ['unit', ['description']],
      ['ID', ['x-identity']],
      ['everything except title', ['x-scope', 'type', 'description']],
      ['title and scope', ['title', 'x-scope']],
      ['type and unit', ['type', 'description']],
    ] as const,
  )('refuses a rival that nests its %s', (name, keys) => {
    const a = name === 'ID' ? { ...rain, 'x-identity': identity } : rain;
    const code = name === 'ID' ? 'invalid_publication' : 'ambiguous_match';
    const b = name === 'ID' ? { ...a, title: 'Snowfall' } : a;
    expect(fixture({ a, b }).read).toThrow(refusal(code));
    const { read, check, reply, execute } = fixture({ a, b: split(b, keyword, [...keys]) });
    expect(read).toThrow(refusal(code));
    expect(check).toThrow(refusal(code));
    expect(reply).toThrow(refusal(code));
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['title', 'x-scope', 'description'])(
    'cannot select a field with only a nested %s',
    key => {
      const { read, check, reply, execute } = fixture({ b: split(rain, keyword, [key]) });
      for (const run of [read, check, reply]) {
        expect(run).toThrow(refusal('incompatible_definition'));
      }
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('keeps a rival with a nested title in its own scope and unit', () => {
    const forecast = split({ ...rain, 'x-scope': 'Forecast' }, keyword, ['title']);
    const inches = split({ ...rain, description: 'Unit: in' }, keyword, ['title']);
    expect(fixture({ a: rain, b: forecast }).read()).toEqual({ rain: 13 });
    expect(fixture({ a: rain, b: inches }).read()).toEqual({ rain: 13 });
  });

  it('keeps a rival when its only unit is nested and differs', () => {
    const b = split({ ...rain, description: 'Unit: in' }, keyword, ['description']);
    const { read, execute } = fixture({ a: rain, b });
    expect(read).toThrow(refusal('ambiguous_match'));
    expect(execute).not.toHaveBeenCalled();
  });

  it('keeps facts about a property or list item with that value', () => {
    const { 'x-scope': scope, ...unscoped } = rain;
    const b = {
      ...unscoped,
      [keyword]: [{ properties: { part: { 'x-scope': scope } }, items: { 'x-scope': scope } }],
    };
    expect(fixture({ a: rain, b }).read()).toEqual({ rain: 13 });
  });
});

it.each(['allOf', 'oneOf'])('checks a selected field’s nested ID in %s for repetition', keyword => {
  const a = { ...rain, title: 'Snowfall', 'x-identity': identity };
  const b = split({ ...rain, 'x-identity': identity }, keyword, ['x-identity']);
  const { read, execute } = fixture({ a, b });
  expect(read).toThrow(refusal('invalid_publication', 'duplicate identity'));
  expect(execute).not.toHaveBeenCalled();
});

it('finds a split scope through multiple combiners and a local reference', () => {
  const { 'x-scope': scope, ...unscoped } = rain;
  const b = {
    ...unscoped,
    allOf: [{
      oneOf: [{
        $ref:
          '#/paths/~1rain/get/responses/200/content/application~1json/schema/properties/b/$defs/Scope',
      }],
    }],
    $defs: { Scope: { 'x-scope': scope } },
  };
  expect(fixture({ a: rain, b }).read).toThrow(refusal('ambiguous_match'));
});

it('counts split descriptions of listed text as rivals', () => {
  const a = { title: 'Condition', 'x-scope': 'Observed', type: 'string', enum: ['wet'] };
  const b = split(a, 'allOf', ['title']);
  const request = {
    ...caller,
    outputs: [{
      name: 'condition',
      label: 'Condition',
      scope: 'Observed',
      type: 'string',
      values: ['wet'],
    }],
  };
  const { read, execute } = fixture({ a, b }, [], request);
  expect(read).toThrow(refusal('ambiguous_match'));
  expect(execute).not.toHaveBeenCalled();
});

it.each([
  ['several types', { ...rain, type: ['number', 'string'] }, ['title']],
  ['no type', { title: 'Rainfall', 'x-scope': 'Observed' }, ['x-scope']],
  ['a type that is no scalar', { ...rain, type: 'object', description: 'Unit: in' }, ['title']],
  // A number in another unit is only a rival here if the split keeps both types.
  [
    'two types',
    { ...rain, type: 'integer', description: 'Unit: in', allOf: [{ type: 'number' }] },
    ['title'],
  ],
])('counts a split rival that cannot be read, with %s', (_name, b, keys) => {
  expect(fixture({ a: rain, b }).read).toThrow(refusal('ambiguous_match'));
  const { read, execute } = fixture({ a: rain, b: split(b, 'allOf', keys) });
  expect(read).toThrow(refusal('ambiguous_match'));
  expect(execute).not.toHaveBeenCalled();
});

it('counts a split integer rival against a wanted number', () => {
  const b = { ...rain, type: 'integer' };
  for (const schema of [b, split(b, 'allOf', ['title'])]) {
    expect(fixture({ a: rain, b: schema }).read).toThrow(refusal('ambiguous_match'));
  }
});

it.each([
  ['a string', { type: 'string' }],
  ['a boolean', { type: 'boolean' }],
  ['a number in another unit', { description: 'Unit: in' }],
  ['an object that lists its fields', { type: 'object', properties: {} }],
])('does not count %s with a split title', (_name, change) => {
  const b = { ...rain, ...change };
  expect(fixture({ a: rain, b }).read()).toEqual({ rain: 13 });
  expect(fixture({ a: rain, b: split(b, 'allOf', ['title']) }).read()).toEqual({ rain: 13 });
});

it('does not count a nested object that may be null, whose title labels no value', () => {
  const part = { title: 'Rainfall', type: ['object', 'null'], properties: {} };
  const b = { 'x-scope': 'Observed', allOf: [part] };
  expect(fixture({ a: rain, b }).read()).toEqual({ rain: 13 });
});

it.each([
  ['a nested null that its type does not allow', { allOf: [{ type: 'null' }] }],
  ['an ID that differs', { 'x-identity': identity, allOf: [{ 'x-identity': { id: 'b' } }] }],
  ['another version of its ID', {
    'x-identity': identity,
    allOf: [{ 'x-identity': { id: 'rain' } }],
  }],
])('counts a split rival in another unit with %s', (_name, extra) => {
  const b = { ...rain, description: 'Unit: in', ...extra };
  expect(fixture({ a: rain, b: split(b, 'oneOf', ['title']) }).read)
    .toThrow(refusal('ambiguous_match'));
});

it('counts a split column as a rival in its list', () => {
  const column = caller.outputs[0];
  const request = { ...caller, outputs: [{ name: 'rows', key: null, columns: [column] }] };
  const series = request as unknown as MixedRequirement;
  const rows = (b: Schema) => ({
    rows: { type: 'array', items: { type: 'object', properties: { a: rain, b } } },
  });
  for (const b of [rain, split(rain, 'allOf', ['title'])]) {
    expect(fixture(rows(b), [], series).read).toThrow(refusal('ambiguous_match'));
  }
});

it('does not judge a part of a split string without its type', () => {
  const part = { 'x-scope': 'Observed', allOf: [{ title: 'Rainfall' }] };
  const b = { type: 'string', allOf: [part] };
  expect(fixture({ a: rain, b }).read()).toEqual({ rain: 13 });
});

it('counts a split rival where nothing can be read, whatever its unit', () => {
  const b = { ...rain, description: 'Unit: in' };
  const map = (value: Schema) => ({ type: 'object', additionalProperties: value });
  expect(fixture({ a: rain, b: map(b) }).read).toThrow(refusal('ambiguous_match'));
  expect(fixture({ a: rain, b: map(split(b, 'allOf', ['title'])) }).read)
    .toThrow(refusal('ambiguous_match'));
});

it('refuses split text as a tie before it looks at the accepted values', () => {
  const a = { title: 'Condition', 'x-scope': 'Observed', type: 'string', enum: ['wet'] };
  const output = {
    name: 'condition',
    label: 'Condition',
    scope: 'Observed',
    type: 'string',
    values: ['dry'],
  };
  const request = { ...caller, outputs: [output] };
  for (const b of [a, split(a, 'allOf', ['title'])]) {
    expect(fixture({ a, b }, [], request).read).toThrow(refusal('ambiguous_match'));
  }
});

it.each(['title', 'ID'])('compares a nested %s beside overridden words in OpenAPI 3.0', name => {
  const nestedKey = name === 'ID' ? 'x-identity' : 'title';
  const extra = { 'x-identity': identity };
  const a = name === 'ID' ? { ...rain, ...extra } : rain;
  const full = name === 'ID' ? { ...rain, title: 'Snowfall', ...extra } : rain;
  const code = name === 'ID' ? 'invalid_publication' : 'ambiguous_match';
  for (const definition of [full, split(full, 'allOf', [nestedKey])]) {
    const b = { $ref: '#/components/schemas/D', 'x-scope': 'Forecast' };
    const doc = {
      openapi: '3.0.3',
      info: { title: 'A', version: '1' },
      components: { schemas: { D: definition } },
      paths: {
        '/rain': {
          get: {
            operationId: 'rain',
            summary: caller.operation,
            responses: {
              200: {
                content: {
                  'application/json': { schema: { type: 'object', properties: { a, b } } },
                },
              },
            },
          },
        },
      },
    } as unknown as Publication;
    const source = offline(() => doc, () => ({ a: 13, b: 99 }));
    expect(() => session().read('A', source, caller)).toThrow(refusal(code));
  }
});

it.each([
  ['title in anyOf', 'anyOf', ['title']],
  ['scope in anyOf', 'anyOf', ['x-scope']],
  ['unit in anyOf', 'anyOf', ['description']],
  ['title and unit', 'allOf', ['title', 'description']],
])('refuses a removal notice for a live output with its %s nested', (_name, keyword, keys) => {
  const notice = { labels: ['Rainfall'], scope: 'Observed', unit: 'mm' };
  expect(fixture({ b: split(rain, keyword, keys) }, [notice]).read)
    .toThrow(refusal('invalid_publication', 'removal notice for a live output'));
});

it('leaves a split field that cannot be read removed, as when written in full', () => {
  const notice = { labels: ['Rainfall'], scope: 'Observed', unit: 'mm' };
  const b = { ...rain, type: ['number', 'string'] };
  for (const schema of [b, split(b, 'allOf', ['title'])]) {
    expect(fixture({ b: schema }, [notice]).read).toThrow(refusal('removed'));
  }
});

it.each([
  ['conflicting types', { ...rain, allOf: [{ type: 'string' }] }],
  [
    'a part that fits alone',
    { ...rain, allOf: [{ type: 'string', allOf: [{ title: 'Rainfall' }] }] },
  ],
  [
    'a place in a map',
    { type: 'object', additionalProperties: split(rain, 'allOf', ['title']) },
  ],
])('keeps a split number with %s removed', (_name, b) => {
  const notice = { labels: ['Rainfall'], scope: 'Observed', unit: 'mm' };
  expect(fixture({ b }, [notice]).read).toThrow(refusal('removed'));
});

it.each([['title'], ['type', 'enum']])(
  'refuses a removal notice for text with nested %s',
  (...keys) => {
    const b = { title: 'Condition', 'x-scope': 'Observed', type: 'string', enum: ['wet'] };
    const output = { ...caller.outputs[0], label: 'Condition', type: 'string', unit: undefined };
    const request = { ...caller, outputs: [{ ...output, values: ['wet'] }] };
    const notice = { labels: ['Condition'], scope: 'Observed', type: 'string' };
    expect(fixture({ b: split(b, 'allOf', keys) }, [notice], request).read)
      .toThrow(refusal('invalid_publication', 'removal notice for a live output'));
  },
);

it.each(['title', 'x-scope', 'description'])(
  'refuses a removal notice for a live output with nested %s',
  key => {
    const notice = { labels: ['Rainfall'], scope: 'Observed', unit: 'mm' };
    const { read, check, reply, execute } = fixture({ b: split(rain, 'allOf', [key]) }, [notice]);
    for (const run of [read, check, reply]) {
      expect(run).toThrow(refusal('invalid_publication', 'removal notice for a live output'));
    }
    expect(execute).not.toHaveBeenCalled();
  },
);
