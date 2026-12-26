// Checks the prototype on parameters, paths and IDs behind a `$ref`, which the other scripts do not reach.
// The README in the folder above says how to build the two libraries.
//
//   node requests.mjs <main> <prototype>
//
// Prints what each library answers, and fails if the prototype does not answer as listed.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const load = folder => createRequire(import.meta.url)(resolve(folder, 'index.js'));
const libraries = process.argv.slice(2).map(load);

const Rainfall = { type: 'number', title: 'Rainfall', 'x-unit': 'mm' };
const Station = {
  name: 'station',
  in: 'query',
  required: true,
  description: 'Station',
  schema: { type: 'string' },
};
const id = name => ({ 'x-identity': { id: name, version: '1' } });
const to = (kind, name, beside) => ({ $ref: `#/components/${kind}/${name}`, ...beside });
const object = properties => ({ type: 'object', properties });
const replies = schema => ({
  200: { description: 'Rain', content: { 'application/json': { schema } } },
});
const reply = schema => ({ get }) => {
  get.responses = replies(schema);
};
const parameters = (...list) => ({ get }) => {
  get.parameters = list;
};
const old = change => parts => {
  parts.doc.openapi = '3.0.4';
  change(parts);
};
const besideRain = beside => old(reply(object({ rain: to('schemas', 'Rainfall', beside) })));
const besideDay = (beside, day = 'Day') => old(reply(to('schemas', day, beside)));
const schemaOf = schema => parameters({ ...Station, schema });
const Other = { name: 'other', in: 'query', description: 'Other', schema: { type: 'string' } };
const outside = { $ref: 'other.yaml#/T' };
// Moves the only path into a definition, with something else beside the reference.
const movedPath = beside => ({ doc }) => {
  doc.components.pathItems.Rain = doc.paths['/rain'];
  doc.paths['/rain'] = to('pathItems', 'Rain', beside);
};
const secondPath = path => ({ doc, get }) => {
  doc.components.pathItems.Second = { get: { ...get, operationId: 'second' } };
  doc.paths['/second'] = path;
};

// [what it shows, what the prototype should answer, how the contract differs]
const examples = [
  ['Parameter', 13, parameters(to('parameters', 'Station'))],
  [
    '  another description beside it',
    'incompatible_definition',
    parameters(to('parameters', 'Station', { description: 'Gauge' })),
  ],
  [
    '  its label only beside it',
    13,
    parameters(to('parameters', 'Unlabelled', { description: 'Station' })),
  ],
  [
    '  the same in OpenAPI 3.0',
    'incompatible_definition',
    old(parameters(to('parameters', 'Unlabelled', { description: 'Station' }))),
  ],
  [
    '  an ID beside it',
    'incompatible_definition',
    parameters(to('parameters', 'Station', id('s'))),
  ],
  [
    '  an ID it replaces is used again',
    'invalid_publication',
    parameters({ ...Station, ...id('a') }, to('parameters', 'Identified', id('b'))),
  ],
  [
    '  `required` beside it',
    'invalid_publication',
    parameters(to('parameters', 'Station', { required: false })),
  ],
  [
    '  another with the same label',
    'ambiguous_match',
    parameters(to('parameters', 'Station'), { ...Other, description: 'Station' }),
  ],
  [
    '  another that is missing',
    'invalid_publication',
    parameters(Station, to('parameters', 'Gone')),
  ],
  ['Schema of a parameter', 13, schemaOf(to('schemas', 'Text'))],
  [
    '  a limit beside it',
    'incompatible_definition',
    schemaOf(to('schemas', 'Text', { minLength: 1 })),
  ],
  ['  in another file', 'invalid_publication', schemaOf(outside)],
  ['  `$dynamicRef`', 'invalid_publication', schemaOf({ type: 'string', $dynamicRef: '#t' })],
  [
    '  another file, optional and not named',
    13,
    parameters(Station, { ...Other, schema: outside }),
  ],
  ['Path', 13, movedPath()],
  ['  words beside it', 13, movedPath({ summary: 'Rain' })],
  ['  an operation beside it', 'invalid_publication', movedPath({ post: {} })],
  ['  a second operation', 'ambiguous_match', secondPath(to('pathItems', 'Second'))],
  ['  missing', 'invalid_publication', secondPath(to('pathItems', 'Gone'))],
  ['  round in a circle', 'invalid_publication', secondPath({ $ref: '#/paths/~1second' })],
  [
    'Reply',
    13,
    ({ get }) => {
      get.responses[200] = to('responses', 'Rain');
    },
  ],
  [
    '  `headers` beside it',
    'invalid_publication',
    ({ get }) => {
      get.responses[200] = to('responses', 'Rain', { headers: {} });
    },
  ],
  ['Title beside a value, OpenAPI 3.0', 'incompatible_definition', besideRain({ title: 'Rain' })],
  ['  an ID beside it', 'incompatible_definition', besideRain(id('r'))],
  ['Title beside an object, OpenAPI 3.0', 13, besideDay({ title: 'Today' })],
  ['  a scope beside it', 13, besideDay({ 'x-scope': 'Forecast' })],
  ['  a unit beside it', 13, besideDay({ 'x-unit': 'in' })],
  ['  a unit in its description', 13, besideDay({ description: 'Unit: in' })],
  ['  an ID beside it', 13, besideDay(id('d'))],
  ['  an ID that the value also has', 'invalid_publication', besideDay(id('i'), 'IdentifiedDay')],
  ['  an ID that differs from its own', 13, besideDay(id('d'), 'DayWithId')],
  ['  the same in OpenAPI 3.1', 13, reply(to('schemas', 'DayWithId', id('d')))],
  [
    'ID on a definition used twice',
    'invalid_publication',
    reply(object({ rain: to('schemas', 'Identified'), snow: to('schemas', 'Identified') })),
  ],
  ['`$ref` to an `$anchor`', 'invalid_publication', reply(object({ rain: { $ref: '#rain' } }))],
  [
    '`$ref` below an `$id`',
    'invalid_publication',
    reply({ $id: 'https://example.com/', ...object({ rain: to('schemas', 'Rainfall') }) }),
  ],
  [
    '`$ref` through an `$id`',
    'invalid_publication',
    reply(object({ rain: to('schemas', 'Based/properties/rain') })),
  ],
  [
    'Unit beside a `$ref` in an `anyOf`',
    13,
    reply(
      object({
        rain: {
          title: 'Rainfall',
          anyOf: [to('schemas', 'Bare', { 'x-unit': 'mm' }), { type: 'null' }],
        },
      }),
    ),
  ],
  [
    '  the same in OpenAPI 3.0',
    'incompatible_definition',
    old(
      reply(
        object({
          rain: {
            title: 'Rainfall',
            anyOf: [to('schemas', 'Bare', { 'x-unit': 'mm' }), { type: 'null' }],
          },
        }),
      ),
    ),
  ],
  [
    'Removal notice, and another file',
    'removed',
    parts => {
      reply(object({ rain: outside }))(parts);
      parts.get['x-removed'] = [{ labels: ['Rainfall'], unit: 'mm' }];
    },
  ],
  ['Another file under `not`', 13, reply(object({ rain: Rainfall, snow: { not: outside } }))],
  [
    'Another file in another reply',
    13,
    ({ doc }) => {
      doc.paths['/snow'] = {
        get: { operationId: 'snow', summary: 'Snow', responses: replies(outside) },
      };
    },
  ],
];

const caller = {
  allowedProviders: ['Weather'],
  operation: 'Rain',
  inputs: { station: { label: 'Station', type: 'string', value: 'S17' } },
  mediaType: 'application/json',
  outputs: [{ name: 'v', label: 'Rainfall', scope: null, type: 'number', unit: 'mm' }],
};
for (const [name, expected, change] of examples) {
  const get = {
    operationId: 'rain',
    summary: 'Rain',
    parameters: [Station],
    responses: replies(object({ rain: Rainfall })),
  };
  const components = {
    parameters: {
      Station,
      Unlabelled: { ...Station, description: undefined },
      Identified: { ...Other, ...id('a') },
    },
    schemas: {
      Rainfall: { ...Rainfall, $anchor: 'rain' },
      Text: { type: 'string' },
      Bare: { type: 'number' },
      Day: object({ rain: Rainfall }),
      DayWithId: { ...object({ rain: Rainfall }), ...id('e') },
      IdentifiedDay: object({ rain: to('schemas', 'Identified') }),
      Identified: { ...Rainfall, ...id('i') },
      Based: { $id: 'https://example.com/', ...object({ rain: to('schemas', 'Rainfall') }) },
    },
    responses: { Rain: get.responses[200] },
    pathItems: {},
  };
  const info = { title: 'Weather', version: '1' };
  const parts = { get, doc: { openapi: '3.1.0', info, paths: { '/rain': { get } }, components } };
  change(parts);
  const doc = JSON.stringify(parts.doc);
  const answers = libraries.map(({ offline, session, ReadError }) => {
    try {
      const source = offline(() => JSON.parse(doc), () => ({ rain: 13 }));
      return session().read('Weather', source, caller).v;
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      return error.code;
    }
  });
  const wrong = answers[1] !== expected;
  if (wrong) process.exitCode = 1;
  console.log(
    name.padEnd(38),
    ...answers.map(answer => String(answer).padEnd(24)),
    wrong ? `expected ${expected}` : '',
  );
}
