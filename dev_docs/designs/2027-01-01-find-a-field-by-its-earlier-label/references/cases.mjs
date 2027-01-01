// Runs the cases in the design's table on two builds of the library. The README in the folder above says
// how to build them.
//
//   node cases.mjs <main> <prototype>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const load = folder => createRequire(import.meta.url)(resolve(folder, 'index.js'));
const [main, prototype] = process.argv.slice(2, 4).map(load);

const old = 'Precipitation amount';
const list = 'x-earlier-labels';
const requirement = {
  allowedProviders: ['A'],
  operation: 'Hourly precipitation',
  inputs: { station: { label: 'Station', type: 'string', value: 'S17' } },
  mediaType: 'application/json',
  outputs: [{ name: 'amount', label: old, scope: 'Observed', type: 'number', unit: 'mm' }],
};

// The value of `depth` is always 14, and that of `other` is always 15.
function contract(change, version = 'v2', openapi = '3.1.0') {
  const depth = {
    type: 'number',
    title: 'Accumulated precipitation',
    'x-unit': 'mm',
    'x-scope': 'Observed',
    'x-identity': { id: 'a14', version: '1' },
  };
  const fields = { depth };
  const station = { name: 'site', in: 'query', required: true, description: 'Station' };
  const operation = {
    operationId: 'getHourly',
    summary: 'Hourly precipitation',
    parameters: [{ ...station, schema: { type: 'string' } }],
    responses: {
      200: {
        content: { 'application/json': { schema: { type: 'object', properties: fields } } },
      },
    },
  };
  const doc = { openapi, info: { title: 'A', version }, paths: { '/hourly': { get: operation } } };
  change({ doc, operation, fields, depth, station: operation.parameters[0] });
  return doc;
}

function read(client, doc) {
  const provider = {
    discover: () => doc,
    dispatch: () => ({ contractVersion: doc.info.version, body: { depth: 14, other: 15 } }),
  };
  try {
    return String(client.read('A', provider, requirement).amount);
  } catch (error) {
    if (!error.code) throw error;
    return error.code;
  }
}

const listed = ({ depth }) => depth[list] = [old];
const notRenamed = ({ depth }) => depth.title = old;
const noticed = ({ operation }) => {
  operation['x-removed'] = [{ labels: [old], scope: 'Observed', unit: 'mm' }];
};
const newMeaning = ({ depth }) => {
  Object.assign(depth, { title: 'Snowfall', 'x-identity': { id: 'a14', version: '2' } });
};
const other = (title, more) => ({ fields, depth }) => {
  const { 'x-identity': _, [list]: __, ...rest } = depth;
  fields.other = { ...rest, title, ...more };
};
const all = (...changes) => parts => changes.forEach(change => change(parts));
// Moves the field into a shared definition, and keeps `beside` next to the reference.
const shared = (definition, beside) => ({ doc, fields, depth }) => {
  doc.components = { schemas: { Depth: { ...depth, ...definition } } };
  fields.depth = { $ref: '#/components/schemas/Depth', ...beside };
};
const renamed = { title: 'New', [list]: [old] };

const cases = {
  'Renamed, with no list': contract(() => {}),
  'Renamed, and lists the old label': contract(listed),
  'Another field takes the old label, with no list': contract(other(old)),
  'Another field takes the old label, and the list is there': contract(all(listed, other(old))),
  'Two fields list the old label': contract(all(listed, other('Net rain', { [list]: [old] }))),
  'Listed, but the unit is now cm': contract(all(listed, ({ depth }) => depth['x-unit'] = 'cm')),
  'Listed, but the scope is now Forecast': contract(
    all(listed, ({ depth }) => depth['x-scope'] = 'Forecast'),
  ),
  'The list is text, not a list': contract(({ depth }) => depth[list] = old),
  'Listed, and a removal notice has the old label': contract(all(listed, noticed)),
  'The meaning changed, and the list was left behind': contract(all(listed, newMeaning)),
  'The meaning changed, with a removal notice': contract(all(newMeaning, noticed)),
  'The same, and another field takes the old label': contract(all(newMeaning, noticed, other(old))),
  'Operation renamed and listed': contract(all(notRenamed, ({ operation }) => {
    Object.assign(operation, { summary: 'Hourly rain', [list]: ['Hourly precipitation'] });
  })),
  'Input renamed and listed': contract(all(notRenamed, ({ station }) => {
    Object.assign(station, { description: 'Site', [list]: ['Station'] });
  })),
  'Shared definition renamed and listed': contract(shared(renamed)),
  'New title beside the $ref, with no list': contract(shared({ title: old }, { title: 'New' })),
  'New title and list beside the $ref': contract(shared({ title: old }, renamed)),
  'List on the definition, another title beside the $ref': contract(
    shared(renamed, { title: 'Other' }),
  ),
  'New title and list beside the $ref, in OpenAPI 3.0': contract(
    shared({ title: old }, renamed),
    'v2',
    '3.0.3',
  ),
};
const print = (name, results) => console.log(name.padEnd(56), ...results.map(r => r.padEnd(24)));
print('Each in a new session', ['main', 'prototype']);
for (const [name, doc] of Object.entries(cases)) {
  print(name, [main, prototype].map(library => read(library.session(), doc)));
}

const client = prototype.session();
read(client, contract(listed));
print('Prototype, a session that learned the ID by the list', []);
print('  The next contract drops the list', [read(client, contract(() => {}, 'v3'))]);
const changed = contract(
  all(listed, ({ depth }) => depth['x-identity'] = { id: 'a14', version: '2' }),
  'v4',
);
print('  The meaning version then changes, and the list stays', [read(client, changed)]);
print('  The same, read again', [read(client, changed)]);

const second = prototype.session();
read(second, contract(listed));
const retired = contract(all(newMeaning, noticed), 'v3');
print('Prototype, a session that learned the ID before the meaning changed', []);
print('  The next contract has a removal notice', [read(second, retired)]);
print('  The same, read again', [read(second, retired)]);
