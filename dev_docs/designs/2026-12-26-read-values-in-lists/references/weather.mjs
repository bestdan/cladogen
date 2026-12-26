// Prints what a weather app gets for each example in the README in the folder above, which says how to build
// the two libraries. It then times a large reply.
//
//   node --expose-gc weather.mjs <main> <prototype>
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const [main, prototype] = process.argv.slice(2)
  .map(folder => createRequire(import.meta.url)(resolve(folder, 'index.js')));

const amount = (title, more) => ({ title, 'x-unit': 'mm', type: 'number', ...more });
const month = (title = 'Month', more) => ({ title, 'x-unit': 'months', type: 'integer', ...more });
const object = properties => ({ type: 'object', properties });
const list = (row, more) => ({ type: 'array', items: object(row), ...more });
const document = (schema, more) => ({
  openapi: '3.1.0',
  info: { title: 'W', version: '1' },
  paths: {
    '/rain': {
      get: {
        operationId: 'rain',
        responses: { 200: { content: { 'application/json': { schema } } } },
      },
    },
    ...more,
  },
});
const one = (name, label, unit = 'mm', scope = null) => ({
  name,
  label,
  scope,
  type: 'number',
  unit,
});
const series = (label = 'Rainfall (median)', key = 'month') => ({
  name: 'median',
  key,
  columns: [one('month', 'Month', 'months'), one('amount', label)],
});
function read(library, schema, body, output, { contexts, more } = {}) {
  const wanted = { operationId: 'rain', contexts, outputs: [output] };
  try {
    const reply = { contractVersion: '1', body };
    const values = library.session().readReply('W', document(schema, more), wanted, reply);
    return JSON.stringify(Object.values(values)[0]);
  } catch (error) {
    if (!(error instanceof library.ReadError)) throw error;
    return `${error.code} (${error.message}${
      error.target?.column ? '.' + error.target.column : ''
    })`;
  }
}
const show = (name, ...results) => console.log([name, ...results].join(' | '));

const contract = object({
  median: list({ month: month(), amount: amount('Rainfall (median)') }),
  wettest: list({ month: month(), amount: amount('Rainfall (90th percentile)') }),
});
const rows = [{ month: 0, amount: 13 }, { month: 1, amount: 20 }];
const other = [{ month: 0, amount: 99 }, { month: 1, amount: 98 }];
const ask = (median, schema = contract, output = series(), options) =>
  read(prototype, schema, { median, wettest: other }, output, options);

console.log('\nToday, and with the prototype');
show(
  'one value from the list',
  read(main, contract, { median: rows, wettest: other }, one('v', 'Rainfall (median)')),
);
show('the series', ask(rows));

console.log('\nWhat the reply holds');
show('another order', ask([rows[1], rows[0]]));
show('a gap', ask([rows[0], { month: 5, amount: 7 }]));
show('no rows', ask([]));
show('more in a row', ask([{ ...rows[0], note: 'x' }]));
show('a repeated key', ask([rows[0], { month: 0, amount: 20 }]));
show(
  'a repeated key, key: null',
  ask([rows[0], { month: 0, amount: 20 }], contract, {
    name: 'median',
    key: null,
    columns: [one('amount', 'Rainfall (median)')],
  }),
);
show('no key in one row', ask([rows[0], { amount: 20 }]));
show('no amount in one row', ask([rows[0], { month: 1 }]));
show('null, not declared', ask([rows[0], { month: 1, amount: null }]));
show('a row that is not an object', ask([rows[0], null]));
show('no list', ask(undefined));
show('null for the list', ask(null));
const nullable = { type: ['number', 'null'] };
const optional = part =>
  object({ median: list({ month: month(), amount: amount('Rainfall (median)'), ...part }) });
show(
  'a declared null amount',
  ask(
    [rows[0], { month: 1, amount: null }],
    optional({ amount: amount('Rainfall (median)', nullable) }),
  ),
);
show(
  'a declared null key',
  ask(
    [rows[0], { month: null, amount: 20 }],
    optional({ month: month('Month', { type: ['integer', 'null'] }) }),
  ),
);

console.log('\nWhat the contract holds');
const same = object({
  p50: list({ month: month(), amount: amount('Rainfall') }),
  p90: list({ month: month(), amount: amount('Rainfall') }),
});
const both = { p50: rows, p90: other };
show('two lists with one label', read(prototype, same, both, series('Rainfall')));
const scoped = {
  ...series(),
  columns: [one('month', 'Month', 'months', 'Median'), one('amount', 'Rainfall', 'mm', 'Median')],
};
show(
  'the same, and the list named in contexts',
  read(prototype, same, both, scoped, { contexts: { Median: ['p50'] } }),
);
show('the column is not there', ask(rows, contract, series('Snowfall')));
show(
  'two columns in different lists',
  ask(rows, contract, {
    name: 'median',
    key: null,
    columns: [one('a', 'Rainfall (median)'), one('b', 'Rainfall (90th percentile)')],
  }),
);
show('two months in a row', ask(rows, optional({ until: month() })));
show('key left out', ask(rows, contract, { ...series(), key: undefined }));
const deep = object({ stations: list({ median: contract.properties.median }) });
show('a list in a list', read(prototype, deep, { stations: [{ median: rows }] }, series()));
const variants = {
  type: 'array',
  items: { oneOf: [contract.properties.median.items, object({})] },
};
show('rows of different shapes', ask(rows, object({ median: variants })));
const values = { type: 'array', title: 'Rainfall (median)', items: { type: 'number' } };
show('a list of plain numbers', ask([13, 20], object({ median: values })));
const maybe = { anyOf: [contract.properties.median, { type: 'null' }] };
show('a list that may be null', ask(rows, object({ median: maybe })));
const moved = object({
  data: object({ median: list({ month: month(), rain: amount('Rainfall (median)') }) }),
});
const movedRows = rows.map(row => ({ month: row.month, rain: row.amount }));
show(
  'the list and the field move',
  read(prototype, moved, { data: { median: movedRows } }, series()),
);
const condition = {
  if: { properties: { full: { const: false } } },
  then: { required: ['median'] },
  else: { not: { required: ['median'] } },
};
show('if, then and else at the root', ask(rows, { ...contract, ...condition }));
const reference = { ...contract.properties, other: { $ref: '#/components/schemas/Other' } };
show('a $ref elsewhere in the reply, the series', ask(rows, object(reference)));
show(
  'a $ref to a path',
  ask(rows, contract, series(), { more: { '/b': { $ref: '#/paths/~1rain' } } }),
);

console.log('\nOne value and a list with the same label: main | prototype');
const station = object({
  rainfall: amount('Rainfall'),
  nearby: list({ rainfall: amount('Rainfall') }),
});
const hudson = { rainfall: 13, nearby: [{ rainfall: 99 }] };
const beside = [main, prototype].map(library =>
  read(library, station, hudson, one('v', 'Rainfall'))
);
show('one value, beside a list', ...beside);
const parent = object({
  rainfall: amount('Rainfall'),
  parent: object({ rainfall: amount('Rainfall') }),
});
const nested = { rainfall: 13, parent: { rainfall: 99 } };
show(
  'one value, beside another in an object',
  ...[main, prototype].map(library => read(library, parent, nested, one('v', 'Rainfall'))),
);
show(
  'the list',
  read(prototype, station, hudson, { name: 'v', key: null, columns: [one('rain', 'Rainfall')] }),
);

const titled = [
  ['a list of numbers', { type: 'array', items: { type: 'number' }, title: 'Rainfall' }],
  ['a list that may be null', { ...list({}), type: ['array', 'null'], title: 'Rainfall' }],
  ['the same, written as anyOf', { anyOf: [list({}), { type: 'null' }], title: 'Rainfall' }],
];
for (const [name, node] of titled) {
  const titledBeside = object({ rainfall: amount('Rainfall'), values: node });
  const read1 = library =>
    read(library, titledBeside, { rainfall: 13, values: [] }, one('v', 'Rainfall'));
  show(`one value, beside ${name}`, read1(main), read1(prototype));
}

console.log('\nWhich refusal, and for which column');
const snow = { month: month(), snow: amount('Snowfall') };
const [only, extra] = [
  list({ rain: amount('Rainfall') }),
  list({ rain: amount('Rainfall'), ...snow }),
];
const rainAndSnow = {
  name: 'v',
  key: null,
  columns: [one('rain', 'Rainfall'), one('snow', 'Snowfall')],
};
for (const schema of [object({ only, extra }), object({ extra, only })]) {
  show('one column in two lists', read(prototype, schema, {}, rainAndSnow));
}
const unscoped = {
  name: 'v',
  key: null,
  columns: [one('rain', 'Rainfall (median)', 'mm', undefined)],
};
delete unscoped.columns[0].scope;
show('a column with no scope', ask(rows, contract, unscoped));

console.log('\nIDs and notices, in one session');
const id = { 'x-identity': { id: 'rain', version: '1' } };
const labelled = (title, more) =>
  object({ median: list({ month: month(), amount: amount(title, more) }) });
function steps(...reads) {
  const client = prototype.session();
  return reads.map(([schema, output, body, notice]) => {
    const doc = document(schema);
    if (notice) doc.paths['/rain'].get['x-removed'] = [notice];
    try {
      const wanted = { operationId: 'rain', outputs: [output] };
      const reply = { contractVersion: '1', body };
      return JSON.stringify(Object.values(client.readReply('W', doc, wanted, reply))[0]);
    } catch (error) {
      if (!(error instanceof prototype.ReadError)) throw error;
      return error.code;
    }
  });
}
const [first] = rows;
const body = { median: [first] };
const renamed = labelled('Median rain', id);
show(
  'renamed, with an ID',
  ...steps([labelled('Rainfall (median)', id), series(), body], [renamed, series(), body]),
);
show('the same after a restart', ...steps([renamed, series(), body]));
const single = one('v', 'Rainfall');
const gone = object({ rain: amount('Rainfall'), months: list({ rain: amount('Total', id) }) });
show(
  'an ID moves from one value into a list, and another field takes the label',
  ...steps(
    [object({ rain: amount('Rainfall', id) }), single, { rain: 13 }],
    [gone, single, { rain: 99 }],
  ),
);
const notice = { labels: ['Rainfall (median)'], unit: 'mm', parent: 'median' };
show('a column removed with a notice', ...steps([object({}), series(), {}, notice]));
show('a notice for a column that is there', ...steps([contract, series(), body, notice]));
show(
  'a notice for a list, and one value with its label',
  ...steps([
    object({ rain: amount('Rainfall') }),
    single,
    { rain: 13 },
    { ...notice, labels: ['Rainfall'] },
  ]),
);

console.log('\nA read that Cladogen sends');
const summary = 'Monthly rainfall';
const sent = document(contract);
Object.assign(sent.paths['/rain'].get, { summary, parameters: [] });
const caller = {
  allowedProviders: ['W'],
  operation: summary,
  inputs: {},
  mediaType: 'application/json',
  outputs: [series(), one('v', 'Rainfall (median)')],
};
const source = prototype.offline(() => sent, () => ({ median: rows, wettest: other }));
const reader = prototype.session();
for (const outputs of [[series()], [series()], caller.outputs]) {
  try {
    show(
      'read',
      JSON.stringify(reader.read('W', source, { ...caller, outputs })),
      `${reader.counts.hits} hits`,
    );
  } catch (error) {
    if (!(error instanceof prototype.ReadError)) throw error;
    show('read, with one value from the list', error.code);
  }
}

// Six lists, as for five percentiles and a normal. The other operations only make the document longer.
console.log('\nA large reply: median and longest of 40, in ms');
const names = ['10th', '25th', '50th', '75th', '90th'].map(name => `${name} percentile`).concat(
  'normal',
);
const quantities = ['Rainfall', 'Snowfall', 'Rainfall to date'];
const large = object(Object.fromEntries(names.map((name, i) => [
  `series${i}`,
  list({
    month: month(),
    ...Object.fromEntries(
      quantities.map((title, j) => [`quantity${j}`, amount(`${title} (${name})`)]),
    ),
  }),
])));
const more = Object.fromEntries(Array.from({ length: 35 }, (_, i) => [
  `/other${i}`,
  { post: { operationId: `other${i}`, responses: {} } },
]));
const requests = names.map((name, i) => ({
  name: `series${i}`,
  key: 'month',
  columns: [
    one('month', 'Month', 'months'),
    ...quantities.map((title, j) => one(`quantity${j}`, `${title} (${name})`)),
  ],
}));
function time(work) {
  const times = Array.from({ length: 40 }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return [times[20], times[39]].map(ms => ms.toFixed(1)).join(' to ');
}
for (const months of [361, 721, 7201]) {
  const body = Object.fromEntries(names.map((_, i) => [
    `series${i}`,
    Array.from({ length: months }, (_, m) => ({
      month: m,
      quantity0: 1000 * i + m / 8,
      quantity1: m / 4,
      quantity2: 1000 * m + i,
    })),
  ]));
  const text = JSON.stringify(body);
  const doc = document(large, more);
  const client = prototype.session();
  const wanted = { operationId: 'rain', outputs: requests };
  const reply = { contractVersion: '1', body };
  const all = () => client.readReply('W', doc, wanted, reply);
  Object.assign(doc.paths['/rain'].get, { summary, parameters: [] });
  const source = prototype.offline(() => doc, () => body);
  const first = () => prototype.session().read('W', source, { ...caller, outputs: requests });
  const each = () =>
    requests.map(r => client.readReply('W', doc, { ...wanted, outputs: [r] }, reply));
  const times = {
    'JSON.parse': time(() => JSON.parse(text)),
    checkOutputs: time(() => client.checkOutputs('W', doc, wanted)),
    'readReply, all six': time(all),
    'readReply, six times': time(each),
    'read, all six, in a new session': time(first),
  };
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  const kept = all();
  globalThis.gc();
  const memory = Math.round((process.memoryUsage().heapUsed - before) / 1000);
  const size = `${months} rows, ${Math.round(text.length / 1000)} KB, result ${memory} KB`;
  show(size, Object.keys(kept).length, JSON.stringify(times));
}
