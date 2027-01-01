export type Location = { name: string; in: 'path' | 'query' };
type Output = { name: string; scope: string | null; path: [string, ...string[]] };

export type Binding = {
  provider: string;
  contractVersion: string;
  operationId: string;
  inputs: Record<string, Location>;
  outputs: [Output, ...Output[]];
};
// Where a series is. The path of the list starts at the reply, and that of each column at the row.
export type SeriesLocation = { name: string; list: string[]; columns: Output[] };
// Wider than `Binding`, so that code that reads or changes the path of an output still compiles.
export type SeriesBinding = Omit<Binding, 'outputs'> & {
  outputs: [Output | SeriesLocation, ...(Output | SeriesLocation)[]];
};

export type Identity = { id: string; version: string };
type LabelHistory = { 'x-earlier-labels'?: string[] };

export type Parameter = Location & LabelHistory & {
  description: string;
  // Optional if it is false or absent, except in the path.
  required?: boolean;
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
  & LabelHistory
  & { title: string; 'x-identity'?: Identity; 'x-scope'?: string }
  & (
    | { type: Numeric | [Numeric, 'null'] | ['null', Numeric] }
    | { type?: undefined; anyOf: [OptionalNumber, Null] | [Null, OptionalNumber] }
  );

// Text that lists every value it can hold, in `enum`, or in `const` if there is only one.
export type TextSchema =
  & LabelHistory
  & { type: 'string'; title: string; 'x-identity'?: Identity; 'x-scope'?: string }
  & ({ enum: string[]; const?: undefined } | { const: string; enum?: undefined });

export type ObjectSchema = {
  type: 'object';
  properties: Record<string, ObjectSchema | OutputSchema | TextSchema>;
};

// What a publisher removed on purpose. `document.ts` checks each notice, and a malformed one matches
// nothing. `reason` is for people.
export type OutputNotice = {
  labels: string[];
  scope?: string;
  // The name of the object that directly held the output.
  parent?: string;
  reason?: string;
  // A number has a unit. Text has none, so its notice gives the type instead.
} & ({ unit: string; type?: string } | { unit?: undefined; type: 'string' });
export type OperationNotice = { labels: string[]; operationIds: string[]; reason?: string };

// What a host passes with a reply it already has. Its operations can use any method, and
// `document.ts` checks the parts that are read.
export type OpenApiDocument = {
  info: { title: string; version: string };
  paths?: object;
  'x-removed'?: OperationNotice[];
};

export type Publication = {
  openapi: '3.1.0';
  info: { title: string; version: string };
  'x-removed'?: OperationNotice[];
  paths: Record<`/${string}`, {
    get: LabelHistory & {
      operationId: string;
      summary: string;
      description?: string;
      'x-identity'?: Identity;
      'x-removed'?: OutputNotice[];
      parameters: Parameter[];
      responses: {
        '200': { description: string; content: { 'application/json': { schema: ObjectSchema } } };
      };
    };
  }>;
};
