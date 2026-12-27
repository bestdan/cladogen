import { expect, it } from '@jest/globals';
import {
  type FailureCode,
  type HeldMixedRequirement,
  type HeldSeriesRequirement,
  type MixedRequirement,
  offline,
  propose,
  ReadError,
  type Requirement,
  type SeriesBinding,
  type SeriesOutput,
  type SeriesRequirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';

// An app draws a chart of the rain in each month. The reply holds one list for a median year and one
// for a wet year. Either the host has the reply, or Cladogen asks for it.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const reference = { $ref: '#/components/schemas/Other' };
const none = { type: 'null' };
const amount = (title: string, more = {}) => ({ title, type: 'number', 'x-unit': 'mm', ...more });
const month = { title: 'Month', type: 'integer', 'x-unit': 'months' };
const object = (properties: Loose) => ({ type: 'object', properties });
const list = (properties: Loose, more = {}) => ({
  type: 'array',
  items: object(properties),
  ...more,
});
const median = 'Rainfall (median)';
const wettest = 'Rainfall (wettest)';
const identified = (id: string, version = '1') => ({ 'x-identity': { id, version } });

const number = (name: string, label: string, unit = 'mm') => (
  { name, label, scope: null as string | null, type: 'number', unit }
);
const monthly = (name: string, label: string): SeriesOutput => ({
  name,
  key: 'month',
  columns: [number('month', 'Month', 'months'), number('rain', label)],
});
const condition = {
  name: 'condition',
  label: 'Condition',
  scope: null,
  type: 'string',
  values: ['dry', 'wet'],
};

function fixture() {
  const rows: Loose = { month, amount: amount(median) };
  const lists: Loose = {
    // Each on one side of the wanted list, so taking the first or the last match fails.
    wettest: list({ month, amount: amount(wettest) }),
    median: list(rows),
    driest: list({ month, amount: amount('Rainfall (driest)') }),
  };
  const media: Loose = { schema: object(lists) };
  const post: Loose = {
    operationId: 'rainByMonth',
    responses: { '200': { content: { 'application/json': media } } },
  };
  const doc: Loose = { info: { title: 'A', version: 'v1' }, paths: { '/months': { post } } };
  const series = monthly('median', median);
  const wanted: HeldSeriesRequirement = { operationId: 'rainByMonth', outputs: [series] };
  const body: Loose = {
    wettest: [{ month: 1, amount: 90 }, { month: 2, amount: 91 }, { month: 3, amount: 92 }],
    median: [{ month: 1, amount: 13 }, { month: 2, amount: 20 }, { month: 3, amount: 7 }],
    driest: [{ month: 1, amount: 0 }, { month: 2, amount: 1 }, { month: 3, amount: 2 }],
  };
  const reply = { contractVersion: 'v1', body };
  const client = session();
  const check = () => client.checkOutputs('A', doc, wanted);
  const read = () => client.readReply('A', doc, wanted, reply);
  // The same contract and reply, but Cladogen makes the call.
  const published = () => {
    const { '/months': { post }, ...others } = doc.paths;
    const get = { ...post, summary: 'Rain by month', parameters: [] };
    return { ...doc, paths: { '/months': { get }, ...others } };
  };
  const source = offline(published, () => reply.body);
  const caller = (): SeriesRequirement => ({
    allowedProviders: ['A'],
    operation: 'Rain by month',
    inputs: {},
    mediaType: 'application/json',
    contexts: wanted.contexts,
    outputs: wanted.outputs,
  });
  const ask = () => client.read('A', source, caller());
  return {
    ...{ doc, post, media, lists, rows, series, wanted, body, reply, client },
    ...{ check, read, published, source, caller, ask },
  };
}
type Fixture = ReturnType<typeof fixture>;

function caught(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof ReadError) return error;
    throw error;
  }
  throw Error('expected a refusal');
}
const year = [{ month: 1, rain: 13 }, { month: 2, rain: 20 }, { month: 3, rain: 7 }];

const replies: [string, Loose[], Loose[]][] = [
  [
    'in the order of the reply',
    [{ month: 3, amount: 7 }, { month: 1, amount: 13 }],
    [{ month: 3, rain: 7 }, { month: 1, rain: 13 }],
  ],
  [
    'with a month missing',
    [{ month: 1, amount: 13 }, { month: 9, amount: 7 }],
    [{ month: 1, rain: 13 }, { month: 9, rain: 7 }],
  ],
  ['when there are none', [], []],
  [
    'without a field that nobody asked for',
    [{ month: 1, amount: 13, depth: 4 }],
    [{ month: 1, rain: 13 }],
  ],
  [
    'with a null that the contract declares',
    [{ month: 1, amount: null }],
    [{ month: 1, rain: null }],
  ],
];
it.each(replies)('reads the rows %s', (_, sent, expected) => {
  const { rows, body, check, read, ask } = fixture();
  rows.amount.type = ['number', 'null'];
  body.median = sent;
  expect(check()).toBeUndefined();
  for (const run of [read, ask]) expect(run()).toEqual({ median: expected });
});

it('reads several series beside a single value with the label of a column', () => {
  const { lists, wanted, body, read, ask } = fixture();
  lists.total = amount(median);
  body.total = 40;
  wanted.outputs.unshift(monthly('wet', wettest), number('total', median));
  for (const run of [read, ask]) {
    expect(run()).toEqual({
      wet: [{ month: 1, rain: 90 }, { month: 2, rain: 91 }, { month: 3, rain: 92 }],
      total: 40,
      median: year,
    });
  }
});

const amounts = [{ month: 1, amount: 13 }, { month: 2, amount: 20 }, { month: 3, amount: 7 }];
const places: [string, (f: Fixture) => void][] = [
  ['as the whole reply', ({ media, rows, reply }) => {
    media.schema = list(rows);
    reply.body = amounts;
  }],
  ['at a new path, with a renamed field', ({ media, reply }) => {
    media.schema = object({ data: object({ normal: list({ month, depth: amount(median) }) }) });
    const normal = year.map(({ month, rain }) => ({ month, depth: rain }));
    reply.body = { data: { normal } };
  }],
  ['whose rows hold a column in an object', ({ rows, body }) => {
    rows.gauge = object({ amount: rows.amount });
    delete rows.amount;
    body.median = year.map(({ month, rain }) => ({ month, gauge: { amount: rain } }));
  }],
  ['whose rows hold another list with the label', ({ rows }) => {
    rows.hours = list({ amount: amount(median) });
  }],
  ['beside conditions on the reply', ({ media }) => {
    media.schema.if = { properties: { median: { minItems: 1 } } };
    media.schema.then = { required: ['wettest'] };
  }],
  ['beside a reference that nothing compares', ({ doc, media }) => {
    media.schema.not = reference;
    doc.paths['/other'] = { get: { operationId: 'other', responses: reference } };
  }],
];
it.each(places)('finds a list %s', (_, change) => {
  const f = fixture();
  change(f);
  for (const run of [f.read, f.ask]) expect(run()).toEqual({ median: year });
});

it('tells two lists with one label apart by their names', () => {
  const { lists, series, wanted, read, ask } = fixture();
  lists.wettest = list({ month, amount: amount(median) });
  for (const run of [read, ask]) expect(run).toThrow(refusal('ambiguous_match'));
  wanted.contexts = { Typical: ['median'] };
  for (const column of series.columns) column.scope = 'Typical';
  for (const run of [read, ask]) expect(run()).toEqual({ median: year });
});

it('reads rows that nothing tells apart only if the caller says so', () => {
  const { series, body, read } = fixture();
  body.median[2].month = 1;
  expect(read).toThrow(refusal('invalid_reply'));
  series.key = null;
  // Without a key to look for in one list, every column has to match in one list alone.
  expect(read).toThrow(refusal('ambiguous_match'));
  series.columns.shift();
  expect(read()).toEqual({ median: [{ rain: 13 }, { rain: 20 }, { rain: 7 }] });
});

const badReplies: [string, FailureCode, string | undefined, (body: Loose) => void][] = [
  ['two rows with one key', 'invalid_reply', 'month', ({ median }) => {
    median[2].month = 1;
  }],
  ['a row whose key is null', 'invalid_reply', 'month', ({ median }) => {
    median[2].month = null;
  }],
  ['a row without a column', 'invalid_reply', 'rain', ({ median }) => {
    delete median[2].amount;
  }],
  ['a column of the wrong type', 'invalid_reply', 'rain', ({ median }) => {
    median[2].amount = '7';
  }],
  ['a null that was not declared', 'invalid_reply', 'rain', ({ median }) => {
    median[2].amount = null;
  }],
  ['a word that the publisher does not list', 'invalid_reply', 'condition', ({ median }) => {
    median[2].condition = 'foggy';
  }],
  ['a word that the caller does not accept', 'incompatible_definition', 'condition', body => {
    body.median[2].condition = 'frozen';
  }],
  ['a row that is null', 'invalid_reply', undefined, ({ median }) => {
    median[2] = null;
  }],
  ['a row that is a number', 'invalid_reply', undefined, ({ median }) => {
    median[2] = 3;
  }],
  ['a row that is a list', 'invalid_reply', undefined, ({ median }) => {
    median[2] = [3, 7];
  }],
  ['a row that is absent', 'invalid_reply', undefined, ({ median }) => {
    delete median[2];
  }],
  ['no list', 'invalid_reply', undefined, body => {
    delete body.median;
  }],
  ['null in place of the list', 'invalid_reply', undefined, body => {
    body.median = null;
  }],
  ['an object in place of the list', 'invalid_reply', undefined, body => {
    body.median = { 0: body.median[0] };
  }],
];
it.each(badReplies)('refuses the whole series for %s', (_, code, column, change) => {
  const { rows, series, body, check, read, ask } = fixture();
  rows.month = { ...month, type: ['integer', 'null'] };
  rows.condition = { title: 'Condition', type: 'string', enum: ['dry', 'wet', 'frozen'] };
  series.columns.push(condition);
  for (const row of body.median) row.condition = 'dry';
  const good = { median: year.map(row => ({ ...row, condition: 'dry' })) };
  for (const run of [read, ask]) expect(run()).toEqual(good);
  change(body);
  expect(check()).toBeUndefined();
  for (
    const [run, at] of [
      [read, { stage: 'reply', dispatched: false }],
      [ask, { stage: 'decode', dispatched: true }],
    ] as const
  ) {
    const error = caught(run);
    expect(error).toEqual(refusal(code));
    expect(error).toMatchObject(at);
    expect(error.target).toEqual({ kind: 'output', name: 'median', ...(column && { column }) });
  }
});

const badRequests: [string, string | undefined, (series: Loose) => void][] = [
  ['no key', undefined, series => {
    delete series.key;
  }],
  ['a key that names no column', undefined, series => {
    series.key = 'year';
  }],
  ['no column but the key', undefined, series => {
    series.columns.pop();
  }],
  ['no columns', undefined, series => {
    series.columns = undefined;
  }],
  ['two columns with one name', undefined, series => {
    series.columns.push({ ...series.columns[1] });
  }],
  ['a column that is null', undefined, series => {
    series.columns.push(null);
  }],
  ['a column that is text', undefined, series => {
    series.columns.push('rain');
  }],
  ['a column with no scope', 'rain', series => {
    delete series.columns[1].scope;
  }],
  ['a column that is a series', 'rain', series => {
    series.columns[1] = { ...series.columns[1], ...monthly('rain', median) };
  }],
  ['a column of a type that is never read', 'rain', series => {
    series.columns[1].type = 'boolean';
  }],
];
it.each(badRequests)('refuses a request with %s', (_, column, change) => {
  const { series, check, read, ask } = fixture();
  change(series);
  for (const run of [check, read, ask]) {
    const error = caught(run);
    expect(error).toEqual(refusal('invalid_request'));
    expect(error.target).toEqual({ kind: 'output', name: 'median', ...(column && { column }) });
  }
});

const rain = amount(median);
const badContracts: [string, FailureCode, string | undefined, (f: Fixture) => void][] = [
  ['two lists with the label', 'ambiguous_match', 'rain', ({ lists }) => {
    lists.driest = list({ month, amount: rain });
  }],
  // The first list has no key, so taking it would report that instead of the tie.
  ['the label in a list without the key too', 'ambiguous_match', 'rain', ({ lists }) => {
    lists.wettest = list({ amount: rain });
  }],
  ['a list of numbers with the label', 'ambiguous_match', 'rain', ({ lists }) => {
    lists.driest = { title: median, type: 'array', items: { type: 'number' } };
  }],
  ['a second field with the label in the rows', 'ambiguous_match', 'rain', ({ rows }) => {
    rows.gauge = object({ rain });
  }],
  ['two keys in the rows', 'ambiguous_match', 'month', ({ rows }) => {
    rows.until = month;
  }],
  ['a second key in another part of the list', 'ambiguous_match', 'month', ({ lists }) => {
    lists.median.allOf = [{ items: object({ until: month }) }];
  }],
  ['a key in another list only', 'no_match', 'month', ({ rows }) => {
    delete rows.month;
  }],
  ['the columns in two lists', 'incompatible_definition', undefined, ({ series }) => {
    series.columns.push(number('wet', wettest));
  }],
  ['no column with the label', 'no_match', 'rain', ({ rows }) => {
    rows.amount.title = 'Reworded';
  }],
  ['the label on a single value only', 'incompatible_definition', 'rain', ({ lists, rows }) => {
    lists.total = rain;
    delete rows.amount;
  }],
  ['another unit', 'incompatible_definition', 'rain', ({ rows }) => {
    rows.amount['x-unit'] = 'in';
  }],
  ['the list in another list', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.stations = list({ median: lists.median });
    delete lists.median;
  }],
  ['the list in a map', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.stations = { ...object({}), additionalProperties: lists.median };
    delete lists.median;
  }],
  ['a list of numbers', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.median = { type: 'array', items: rain };
  }],
  ['a list that may be null by its type', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.median.type = ['array', 'null'];
  }],
  ['a list that may be null by anyOf', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.median = { anyOf: [lists.median, none] };
  }],
  ['rows of two shapes', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.median.items = { oneOf: [lists.median.items, object({})] };
  }],
  ['first rows of another shape', 'incompatible_definition', 'rain', ({ lists }) => {
    lists.median.prefixItems = [object({ note: { type: 'string' } })];
  }],
  ['an ID that another list also has', 'invalid_publication', 'rain', ({ lists, rows }) => {
    Object.assign(rows.amount, identified('rain'));
    Object.assign(lists.driest.items.properties.amount, identified('rain'));
  }],
  ['the ID of the key on another list', 'invalid_publication', 'month', ({ lists, rows }) => {
    rows.month = { ...month, ...identified('month') };
    lists.driest.items.properties.month = rows.month;
  }],
  ['an unsafe name for the list', 'invalid_publication', 'rain', ({ lists }) => {
    lists.constructor = lists.median;
    delete lists.median;
  }],
  ['a reference in another list', 'invalid_publication', undefined, ({ lists }) => {
    lists.driest.items = reference;
  }],
  ['a reference in a condition', 'invalid_publication', undefined, ({ media }) => {
    media.schema.if = reference;
  }],
  ['a dynamic reference', 'invalid_publication', undefined, ({ lists }) => {
    lists.driest.items = { $dynamicRef: '#row' };
  }],
  ['a recursive reference', 'invalid_publication', undefined, ({ lists }) => {
    lists.driest.items = { $recursiveRef: '#' };
  }],
  ['an operation that is a reference', 'invalid_publication', undefined, ({ doc }) => {
    doc.paths['/other'] = { get: reference };
  }],
  ['a path that is a reference', 'invalid_publication', undefined, ({ doc }) => {
    doc.paths['/other'] = reference;
  }],
];
it.each(badContracts)('refuses %s as %s, before the call and after', (_, code, column, change) => {
  const f = fixture();
  change(f);
  for (const run of [f.check, f.read, f.ask]) {
    const error = caught(run);
    expect(error).toEqual(refusal(code));
    expect(error).toMatchObject({ stage: 'validate', dispatched: false });
    expect(error.target).toEqual({ kind: 'output', name: 'median', ...(column && { column }) });
  }
});

it.each([{ $dynamicRef: '#row' }, reference])(
  'still reads a single value beside a reference that refuses a series',
  hidden => {
    const { doc, lists, wanted, body, read } = fixture();
    Object.assign(lists, { total: rain, other: hidden });
    doc.paths['/other'] = reference;
    body.total = 40;
    wanted.outputs = [number('total', median)];
    expect(read()).toEqual({ total: 40 });
  },
);

it('follows a column by its ID after it is renamed, but not to another meaning version', () => {
  const { rows, check, read } = fixture();
  Object.assign(rows.amount, identified('rain'));
  check();
  rows.amount.title = 'Reworded';
  // The check before the call taught nothing.
  expect(read).toThrow(refusal('no_match'));
  rows.amount.title = median;
  read();
  rows.amount.title = 'Reworded';
  expect(read()).toEqual({ median: year });
  Object.assign(rows.amount, identified('rain', '2'));
  expect(read).toThrow(refusal('incompatible_definition', 'meaning version'));
});

it('refuses a series once the ID of its column is on a single value', () => {
  const { lists, rows, read } = fixture();
  Object.assign(rows.amount, identified('rain'));
  read();
  // Another measure takes the label, so following the label would return it.
  delete rows.amount['x-identity'];
  lists.total = amount('Reworded', identified('rain'));
  expect(read).toThrow(refusal('incompatible_definition'));
});

it('keeps what a series and a single value teach apart', () => {
  const { lists, rows, series, wanted, body, client, doc, reply } = fixture();
  Object.assign(rows.amount, identified('rows'));
  lists.total = amount(median, identified('total'));
  body.total = 40;
  const single = number('total', median);
  // Each is read before the other has taught anything, and again after.
  for (const outputs of [[series], [single], [series]]) {
    const values = client.readReply('A', doc, { ...wanted, outputs }, reply);
    expect(values).toEqual(outputs[0] === series ? { median: year } : { total: 40 });
  }
});

it('never lets a key choose the list of another column', () => {
  const { lists, rows, series, read } = fixture();
  rows.month = { ...month, ...identified('month') };
  lists.wettest = list({ month: { ...month, ...identified('other') }, amount: amount(wettest) });
  const months = { name: 'median', key: null, columns: [series.columns[0]] };
  const { key, columns } = { ...series };
  Object.assign(series, months);
  expect(read).toThrow(refusal('ambiguous_match'));
  Object.assign(series, { key, columns });
  expect(read()).toEqual({ median: year });
  Object.assign(series, months);
  expect(read).toThrow(refusal('ambiguous_match'));
  // The key itself is still followed by its ID.
  Object.assign(series, { key, columns });
  rows.month.title = 'Calendar month';
  expect(read()).toEqual({ median: year });
});

const text = { title: 'Condition', type: 'string', enum: ['dry', 'wet'] };
const removals: [string, FailureCode, (f: Fixture) => void][] = [
  ['a column that is gone', 'removed', () => {}],
  ['a column that is gone, if a single value has its label', 'removed', ({ lists }) => {
    Object.assign(lists, { total: rain, sky: text });
  }],
  ['a column that is still there', 'invalid_publication', ({ rows }) => {
    Object.assign(rows, { amount: rain, condition: text });
  }],
];
it.each(removals)('reports a notice for %s as %s', (_, code, change) => {
  const f = fixture();
  const { post, rows, series, check, read, ask } = f;
  delete rows.amount;
  post['x-removed'] = [
    { labels: [median], unit: 'mm', parent: 'median' },
    { labels: ['Condition'], type: 'string', parent: 'median' },
  ];
  change(f);
  // A number and text get the same answer.
  for (const column of [number('rain', median), condition]) {
    series.columns = [series.columns[0], column];
    for (const run of [check, read, ask]) {
      const error = caught(run);
      expect(error).toEqual(refusal(code));
      expect(error.target).toMatchObject({ name: 'median', column: column.name });
    }
  }
});

// What a proposal for the fixture has to say, written by hand.
const proposal = (): SeriesBinding => ({
  provider: 'A',
  contractVersion: 'v1',
  operationId: 'rainByMonth',
  inputs: {},
  outputs: [{
    name: 'median',
    list: ['median'],
    columns: [
      { name: 'month', scope: null, path: ['month'] },
      { name: 'rain', scope: null, path: ['amount'] },
    ],
  }],
});

it('proposes the path of the list once, and each column from the row', () => {
  const { caller, published } = fixture();
  expect(propose(caller() as Requirement, published(), new Map())).toEqual(proposal());
});

it('reads the rows that a custom proposer points to, whatever order its columns have', () => {
  const { source, caller } = fixture();
  const binding = proposal();
  (binding.outputs[0] as Loose).columns.reverse();
  expect(session(() => binding).read('A', source, caller())).toEqual({ median: year });
});

const forgeries: [string, (series: Loose, columns: Loose[]) => void][] = [
  ['another list', series => {
    series.list = ['wettest'];
  }],
  ['a list that is not there', series => {
    series.list = ['normal'];
  }],
  ['no list', series => {
    delete series.list;
  }],
  ['a list that is text', series => {
    series.list = 'median';
  }],
  ['the list as part of each column', (series, columns) => {
    series.list = [];
    for (const column of columns) column.path.unshift('median');
  }],
  ['a column from the reply', (_, columns) => {
    columns[1].path = ['median', 'amount'];
  }],
  ['the path of another column', (_, columns) => {
    columns[1].path = ['month'];
  }],
  ['a path that is text', (_, columns) => {
    columns[1].path = 'amount';
  }],
  ['a path with a name of its own', (_, columns) => {
    columns[1].path = Object.assign(['amount'], { note: 'extra' });
  }],
  ['a column missing', (_, columns) => {
    columns.pop();
  }],
  ['a column that nobody asked for', (_, columns) => {
    columns.push({ name: 'wet', scope: null, path: ['amount'] });
  }],
  ['one column twice', (_, columns) => {
    columns.push({ ...columns[1] });
  }],
  ['one column twice and another missing', (_, columns) => {
    columns[0] = { ...columns[1] };
  }],
  ['a column under another name', (_, columns) => {
    columns[1].name = 'amount';
  }],
  ['another scope', (_, columns) => {
    columns[1].scope = 'Observed';
  }],
  ['no scope', (_, columns) => {
    delete columns[1].scope;
  }],
  ['a unit', (_, columns) => {
    columns[1].unit = 'mm';
  }],
  ['a column that is null', (_, columns) => {
    columns[1] = null;
  }],
  ['no columns', series => {
    delete series.columns;
  }],
  ['its own key', series => {
    series.key = 'month';
  }],
  ['a single value instead', series => {
    delete series.list;
    delete series.columns;
    Object.assign(series, { scope: null, path: ['median', 'amount'] });
  }],
];
it.each(forgeries)('refuses a proposal with %s before the call', (_, forge) => {
  const { source, caller } = fixture();
  const binding = proposal();
  const [series] = binding.outputs as Loose[];
  forge(series, series.columns);
  const error = caught(() => session(() => binding).read('A', source, caller()));
  expect(error).toEqual(refusal('invalid_proposal'));
  expect(error.target).toMatchObject({ kind: 'output', name: 'median' });
  expect(source.executions).toBe(0);
});

it('refuses a tie or a bad request even if a custom proposer picks a list', () => {
  const { lists, series, source, caller } = fixture();
  const client = session(proposal);
  const ask = () => client.read('A', source, caller());
  lists.driest = list({ month, amount: rain });
  expect(ask).toThrow(refusal('ambiguous_match'));
  delete (series as Loose).key;
  expect(ask).toThrow(refusal('invalid_request'));
  expect(source.executions).toBe(0);
});

it('shows how each column matched in the proof', () => {
  const { lists, rows, wanted, caller, published } = fixture();
  Object.assign(rows.amount, identified('rain'));
  lists.total = amount(median);
  wanted.outputs.push(number('total', median));
  const check = (prior: Parameters<typeof propose>[2]) => {
    const binding = propose(caller() as Requirement, published(), prior);
    return validate(caller(), published(), prior, binding);
  };
  const first = check(new Map());
  expect(first.proof.outputs).toEqual({
    median: { month: 'label', rain: 'label' },
    total: 'label',
  });
  // Now the ID is known, so the label no longer has to match.
  rows.amount.title = 'Reworded';
  expect(check(first.identities).proof.outputs).toEqual({
    median: { month: 'label', rain: 'id' },
    total: 'label',
  });
});

it('reads a list that was remembered without a new proposal, but not without a new reply', () => {
  const { client, body, ask } = fixture();
  ask();
  body.median = [{ month: 4, amount: 5 }];
  expect(ask()).toEqual({ median: [{ month: 4, rain: 5 }] });
  expect(client.counts).toMatchObject({ proposals: 1, hits: 1, dispatches: 2 });
});

it('follows a remembered list that moved, and never reads the list that took its place', () => {
  const { doc, lists, reply, body, ask } = fixture();
  ask();
  lists.normal = lists.median;
  // The same fields at the same path, for another measure.
  lists.median = list({ month, amount: amount('Snowfall (median)') });
  Object.assign(body, { normal: body.median, median: body.wettest });
  doc.info.version = reply.contractVersion = 'v2';
  expect(ask).toThrow(refusal('stale_reply'));
  expect(ask()).toEqual({ median: year });
});

it('refuses a remembered list whose column changed its meaning version', () => {
  const { doc, rows, source, ask } = fixture();
  Object.assign(rows.amount, identified('rain'));
  ask();
  Object.assign(rows.amount, identified('rain', '2'));
  doc.info.version = 'v2';
  expect(ask).toThrow(refusal('stale_reply'));
  const { executions } = source;
  expect(ask).toThrow(refusal('incompatible_definition', 'meaning version'));
  expect(source.executions).toBe(executions);
});

it('leaves a remembered list once a reply that the host has teaches the ID of another', () => {
  const { doc, lists, body, wanted, client, reply, ask } = fixture();
  const old = structuredClone(doc);
  const { median: renamed } =
    old.paths['/months'].post.responses['200'].content['application/json'].schema.properties;
  Object.assign(renamed.items.properties.amount, identified('rain'));
  // Now another list has the label, and the one with the ID has new wording.
  const rows = { month, amount: amount('Reworded', identified('rain')) };
  Object.assign(lists, { normal: list(rows) });
  body.normal = [{ month: 1, amount: 50 }];
  expect(ask()).toEqual({ median: year });
  client.readReply('A', old, wanted, reply);
  expect(ask()).toEqual({ median: [{ month: 1, rain: 50 }] });
});

it('keeps the types of requests that ask for no series', () => {
  const { doc, reply, lists, body, client, source, caller } = fixture();
  lists.total = rain;
  body.total = 40;
  const wanted = { operationId: 'rainByMonth', outputs: [number('total', median)] };
  const mixed: HeldMixedRequirement = wanted;
  // These lines are the test: they compile only if no result can hold rows.
  const numbers: Record<string, number | null> = client.readReply('A', doc, wanted, reply);
  const values: Record<string, number | string | null> = client.readReply('A', doc, mixed, reply);
  const inferred: typeof values = numbers as ReturnType<typeof client.readReply>;
  expect([numbers, values, inferred]).toEqual([{ total: 40 }, { total: 40 }, { total: 40 }]);
  const mixedCaller: MixedRequirement = { ...caller(), outputs: [number('total', median)] };
  const read: typeof values = client.read('A', source, mixedCaller);
  const same: typeof values = read as ReturnType<typeof client.read>;
  expect(same).toEqual({ total: 40 });
  type Asked = Parameters<ReturnType<typeof session>['read']>[2]['outputs'][0];
  // @ts-expect-error A host that took this type from `read` before series has no use for one.
  const asked: Asked = monthly('median', median);
  expect(asked.name).toBe('median');
});
