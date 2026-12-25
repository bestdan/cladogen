export type Location = { name: string; in: 'path' | 'query' };
type Output = { name: string; scope: string | null; path: [string, ...string[]] };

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

export type ObjectSchema = {
  type: 'object';
  properties: Record<
    string,
    ObjectSchema | {
      type: 'number';
      title: string;
      description: string;
      'x-identity'?: Identity;
      'x-scope'?: string;
    }
  >;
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
