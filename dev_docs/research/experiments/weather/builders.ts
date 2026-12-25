import type { Identity, ObjectSchema, Parameter, Publication } from '../../../../src/contract';
// Publisher shorthand. Each call produces a complete OpenAPI document.
export function publish(
  provider: string,
  contractVersion: string,
  route: `/${string}`,
  operationId: string,
  summary: string,
  operation: Identity,
  parameters: Parameter[],
  schema: ObjectSchema,
): Publication {
  return {
    openapi: '3.1.0',
    info: { title: provider, version: contractVersion },
    paths: {
      [route]: {
        get: {
          operationId,
          summary,
          'x-identity': operation,
          parameters,
          responses: {
            '200': { description: 'Hourly result', content: { 'application/json': { schema } } },
          },
        },
      },
    },
  };
}

export function input(
  name: string,
  location: Parameter['in'],
  description: string,
  id: string,
  format?: 'date-time',
): Parameter {
  return {
    name,
    in: location,
    description,
    required: true,
    schema: { type: 'string', ...(format && { format }) },
    'x-identity': { id, version: '1' },
  };
}

export function amount(
  parent: string,
  field: string,
  title: string,
  scope: string,
  identity: Identity,
): ObjectSchema {
  return {
    type: 'object',
    properties: {
      [parent]: {
        type: 'object',
        properties: {
          [field]: {
            type: 'number',
            title,
            description: 'Unit: mm',
            'x-scope': scope,
            'x-identity': identity,
          },
        },
      },
    },
  };
}
