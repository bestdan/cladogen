import { expect, it, jest } from '@jest/globals';
import { offline, type Requirement, session, validate } from '../src';
import { propose } from '../src/propose';

const wanted: Requirement = {
  allowedProviders: ['Weather'],
  operation: 'Rain',
  inputs: {},
  mediaType: 'application/json',
  outputs: [{ name: 'rain', label: 'Rainfall', scope: null, type: 'number', unit: 'mm' }],
};
const reply = { rain: 13 };
const content = { 'application/json': { schema: { type: 'object' } } };
const requestBodyRef = { $ref: '#/components/requestBodies/Filters' };

function publication(requestBody: unknown, requestBodies = {}) {
  const schema = {
    type: 'object',
    properties: { rain: { type: 'number', title: 'Rainfall', 'x-unit': 'mm' } },
  } as const;
  const responses = {
    200: { description: 'Rainfall', content: { 'application/json': { schema } } },
  };
  const operation = { parameters: [], responses };
  return {
    openapi: '3.1.0' as const,
    info: { title: 'Weather', version: '1' },
    paths: {
      '/rain': { get: { ...operation, operationId: 'rain', summary: 'Rain', requestBody } },
      '/other': { get: { ...operation, operationId: 'other', summary: 'Other' } },
    },
    components: { requestBodies },
  };
}

it.each(
  [
    ['inline', publication({ required: true, content })],
    ['shared', publication(requestBodyRef, { Filters: { required: true, content } })],
    [
      'shared through another reference',
      publication(requestBodyRef, {
        Filters: { $ref: '#/components/requestBodies/Required' },
        Required: { required: true, content },
      }),
    ],
    // The type names only 3.1, but a session also reads 3.0.
    ['OpenAPI 3.0', { ...publication({ required: true, content }), openapi: '3.0.3' as '3.1.0' }],
  ] as const,
)('refuses a required %s request body before dispatch', (_kind, doc) => {
  const dispatch = jest.fn(() => reply);
  const source = offline(() => doc, dispatch);
  const reader = session();
  expect(() => reader.read('Weather', source, wanted)).toThrow(expect.objectContaining({
    code: 'incompatible_definition',
    dispatched: false,
  }));
  expect(dispatch).not.toHaveBeenCalled();
  expect(reader.read('Weather', source, { ...wanted, operation: 'Other' })).toEqual(reply);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it.each(
  [
    ['explicitly optional', publication({ required: false, content })],
    ['optional by default', publication({ content })],
    ['shared and optional by default', publication(requestBodyRef, { Filters: { content } })],
    [
      'shared with a description beside its reference',
      publication(
        { ...requestBodyRef, description: 'Optional rain filters' },
        { Filters: { content } },
      ),
    ],
  ] as const,
)('reads a GET whose body is %s', (_kind, doc) => {
  const dispatch = jest.fn(() => reply);
  const source = offline(() => doc, dispatch);
  expect(session().read('Weather', source, wanted)).toEqual(reply);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it.each(
  [
    ['a missing reference target', publication(requestBodyRef)],
    [
      'a constraint beside a reference',
      publication({ ...requestBodyRef, required: false }, { Filters: { required: true, content } }),
    ],
    ['a malformed body', publication(null)],
    ['a malformed required flag', publication({ required: 'false', content })],
  ] as const,
)('refuses %s only for the selected operation', (_kind, doc) => {
  const dispatch = jest.fn(() => reply);
  const source = offline(() => doc, dispatch);
  const reader = session();
  expect(() => reader.read('Weather', source, wanted)).toThrow(expect.objectContaining({
    code: 'invalid_publication',
    dispatched: false,
  }));
  expect(dispatch).not.toHaveBeenCalled();
  expect(reader.read('Weather', source, { ...wanted, operation: 'Other' })).toEqual(reply);
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('refuses a proposal for an operation that requires a request body', () => {
  const doc = publication({ required: true, content });
  const binding = propose(wanted, doc, new Map());
  expect(() => validate(wanted, doc, new Map(), binding)).toThrow(
    expect.objectContaining({ code: 'incompatible_definition', stage: 'validate' }),
  );
});

it.each(['first', 'second'])(
  'reports a tie when the operation that requires a body is published %s',
  place => {
    const { paths, ...doc } = publication({ required: true, content });
    const needs = paths['/rain'];
    const free = { get: { ...paths['/other'].get, summary: 'Rain' } };
    const tied = place === 'first'
      ? { '/rain': needs, '/other': free }
      : { '/other': free, '/rain': needs };
    const dispatch = jest.fn(() => reply);
    const source = offline(() => ({ ...doc, paths: tied }), dispatch);
    expect(() => session().read('Weather', source, wanted)).toThrow(
      expect.objectContaining({ code: 'ambiguous_match', dispatched: false }),
    );
    expect(dispatch).not.toHaveBeenCalled();
  },
);

it.each(
  [
    ['required', publication({ required: true, content })],
    ['malformed', publication(null)],
  ] as const,
)('reads a reply to a call the host made with a %s request body', (_kind, doc) => {
  const received = { contractVersion: '1', body: reply };
  const { outputs } = wanted;
  expect(() => session().checkOutputs('Weather', doc, { operationId: 'rain', outputs })).not
    .toThrow();
  expect(session().readReply('Weather', doc, { operationId: 'rain', outputs }, received)).toEqual(
    reply,
  );
});
