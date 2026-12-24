export type Location = { name: string; in: 'path' | 'query' };
type Output = { name: string; scope: string; path: [string, ...string[]] };

export type Binding = {
  provider: string;
  revision: string;
  operationId: string;
  inputs: Record<string, Location>;
  outputs: [Output, ...Output[]];
};

export type Identity = { id: string; version: string };
export type Parameter = Location & {
  description: string;
  required: true;
  schema: { type: 'string'; format?: 'date-time' };
  'x-identity'?: Identity;
};

export type Numeric = 'number' | 'integer';
type Null = { type: 'null' };
// The unit is in `x-unit`, or is the whole description, as `Unit: <unit>`.
type Unit = { description?: string; 'x-unit'?: string };
type OptionalNumber = Unit & { type: Numeric };
export type OutputSchema =
  & Unit
  & { title: string; 'x-identity'?: Identity; 'x-scope'?: string }
  & (
    | { type: Numeric | [Numeric, 'null'] | ['null', Numeric] }
    | { type?: undefined; anyOf: [OptionalNumber, Null] | [Null, OptionalNumber] }
  );

export type ObjectSchema = {
  type: 'object';
  properties: Record<string, ObjectSchema | OutputSchema>;
};

export type Publication = {
  openapi: '3.1.0';
  info: { title: string; version: string };
  paths: Record<`/${string}`, {
    get: {
      operationId: string;
      summary: string;
      description?: string;
      'x-identity'?: Identity;
      parameters: Parameter[];
      responses: {
        '200': { description: string; content: { 'application/json': { schema: ObjectSchema } } };
      };
    };
  }>;
};
