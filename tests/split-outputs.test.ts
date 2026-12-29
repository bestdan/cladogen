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
  return {
    ...Object.fromEntries(entries.filter(([key]) => !keys.includes(key))),
    [keyword]: [Object.fromEntries(entries.filter(([key]) => keys.includes(key)))],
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
