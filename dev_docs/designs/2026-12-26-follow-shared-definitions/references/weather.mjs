// Prints what each library answers for the examples in the README, which is in the folder above and
// says how to build them.
//
//   node weather.mjs <main> <prototype>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const load = folder => createRequire(import.meta.url)(resolve(folder, 'index.js'));
const libraries = process.argv.slice(2).map(load);

const Rainfall = { type: 'number', title: 'Rainfall', 'x-unit': 'mm' };
const object = properties => ({ type: 'object', properties });
const list = items => ({ type: 'array', items });
const to = (name, beside) => ({ $ref: `#/components/schemas/${name}`, ...beside });
const Day = object({ rainfall: Rainfall });
const named = { name: { type: 'string', title: 'Station' }, rainfall: Rainfall };
const Station = object({ ...named, nearby: list(to('Station')) });
const Hudson = {
  name: 'Hudson',
  rainfall: 13,
  nearby: [{ name: 'Albany', rainfall: 99, nearby: [] }],
};
const Observed = { ...Rainfall, title: 'Observed rainfall' };
const days = { today: { rainfall: 13 }, yesterday: { rainfall: 7 } };

// [what it shows, reply schema, definitions, reply, what the app asks for, changes to the document]
const examples = [
  ['Definition moved', object({ rainfall: to('Rainfall') }), { Rainfall }, { rainfall: 13 }],
  [
    'Hidden duplicate',
    object({ observed: to('Day'), forecast: Day }),
    { Day },
    { observed: { rainfall: 13 }, forecast: { rainfall: 99 } },
  ],
  ['One definition, two days', object({ today: to('Day'), yesterday: to('Day') }), { Day }, days],
  [
    '  the app says which day',
    object({ today: to('Day'), yesterday: to('Day') }),
    { Day },
    days,
    { scope: 'today', contexts: { today: ['today'] } },
  ],
  [
    'One place, and a list of the same',
    object({ latest: to('Day'), history: list(to('Day')) }),
    { Day },
    { latest: { rainfall: 13 }, history: [{ rainfall: 7 }] },
  ],
  ['Holds itself', to('Station'), { Station }, Hudson],
  [
    '  the app rules out nearby stations',
    to('Station'),
    { Station },
    Hudson,
    { contexts: { nearby: ['nearby'] } },
  ],
  [
    '  the app names the station',
    object({ station: to('Station') }),
    { Station },
    { station: Hudson },
    { scope: 'station', contexts: { station: ['station'] } },
  ],
  [
    '  the publisher labels them apart',
    to('Station'),
    {
      Station: object({ ...named, nearby: list(to('Nearby')) }),
      Nearby: object({ ...named, rainfall: { ...Rainfall, title: 'Nearby rainfall' } }),
    },
    Hudson,
  ],
  [
    'Title beside a $ref, ask for it',
    object({ rainfall: to('Observed', { title: 'Forecast rainfall' }) }),
    { Observed },
    { rainfall: 99 },
    { label: 'Forecast rainfall' },
  ],
  [
    '  ask for the title it replaces',
    object({ rainfall: to('Observed', { title: 'Forecast rainfall' }) }),
    { Observed },
    { rainfall: 99 },
    { label: 'Observed rainfall' },
  ],
  [
    '  one of two days has its own title',
    object({ today: to('Rainfall', { title: 'Rainfall today' }), yesterday: to('Rainfall') }),
    { Rainfall },
    { today: 13, yesterday: 7 },
  ],
  [
    'Scope beside a $ref, OpenAPI 3.1',
    object({ rainfall: to('Rainfall', { 'x-scope': 'Forecast' }) }),
    { Rainfall },
    { rainfall: 99 },
    { scope: 'Forecast' },
  ],
  [
    '  OpenAPI 3.0',
    object({ rainfall: to('Rainfall', { 'x-scope': 'Forecast' }) }),
    { Rainfall },
    { rainfall: 99 },
    { scope: 'Forecast' },
    { openapi: '3.0.4' },
  ],
  [
    '  OpenAPI 3.0, no scope asked for',
    object({ rainfall: to('Rainfall', { 'x-scope': 'Forecast' }) }),
    { Rainfall },
    { rainfall: 99 },
    {},
    { openapi: '3.0.4' },
  ],
  [
    'Units disagree',
    object({ rainfall: to('Rainfall', { 'x-unit': 'in' }) }),
    { Rainfall },
    { rainfall: 13 },
  ],
  [
    'Another file, beside the field',
    object({ rainfall: Rainfall, forecast: { $ref: 'forecast.yaml#/Day' } }),
    {},
    { rainfall: 13 },
  ],
  [
    'Another path in another file',
    Day,
    {},
    { rainfall: 13 },
    {},
    { paths: { '/snow': { $ref: 'snow.yaml' } } },
  ],
  [
    'Removal notice, field still there',
    object({ rainfall: to('Rainfall') }),
    { Rainfall },
    { rainfall: 13 },
    {},
    { notice: { labels: ['Rainfall'], unit: 'mm' } },
  ],
];

for (const [name, schema, schemas, body, asks = {}, changes = {}] of examples) {
  const { contexts, ...wanted } = asks;
  const { notice, paths, ...top } = changes;
  const get = {
    operationId: 'rain',
    responses: { 200: { description: 'Rain', content: { 'application/json': { schema } } } },
    ...(notice && { 'x-removed': [notice] }),
  };
  const doc = JSON.stringify({
    openapi: '3.1.0',
    info: { title: 'Weather', version: '1' },
    paths: { '/rain': { get }, ...paths },
    components: { schemas },
    ...top,
  });
  const output = {
    name: 'v',
    label: 'Rainfall',
    scope: null,
    type: 'number',
    unit: 'mm',
    ...wanted,
  };
  const answers = libraries.map(({ session, ReadError }) => {
    const request = { operationId: 'rain', contexts, outputs: [output] };
    try {
      return session().readReply('Weather', JSON.parse(doc), request, {
        contractVersion: '1',
        body,
      }).v;
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      return error.code;
    }
  });
  console.log(name.padEnd(38), ...answers.map(answer => String(answer).padEnd(24)));
}
