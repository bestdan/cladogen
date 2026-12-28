import { expect, it } from '@jest/globals';
import { type HeldSeriesRequirement, offline, type SeriesOutput, session } from '../src';
import { refusal } from './failure';

type Loose = any;
const none = { type: 'null' };
const object = (properties: Loose) => ({
  type: 'object',
  required: Object.keys(properties),
  properties,
});
const rain = { title: 'Rainfall', type: 'number', 'x-unit': 'mm' };
const number = (name: string, label: string, unit: string) => ({
  name,
  label,
  unit,
  type: 'number',
  scope: null as string | null,
});

function stations() {
  const report: Loose = object({
    r: rain,
    t: { title: 'Air temperature', type: 'number', description: 'Unit: C' },
    w: { title: 'Wind speed', type: 'number', 'x-unit': 'km/h' },
    p: { title: 'Pressure', type: 'number', 'x-unit': 'hPa' },
    h: { title: 'Humidity', type: 'integer', 'x-unit': 'percent' },
  });
  const fields: Loose = {
    id: { title: 'Station number', type: 'integer', 'x-unit': 'count' },
    report: { anyOf: [report, none] },
  };
  const schema = object({
    stations: { type: 'array', items: object(fields) },
    regional: rain,
  });
  const get: Loose = {
    operationId: 'stations',
    summary: 'Station reports',
    parameters: [],
    responses: { '200': { description: 'Reports', content: { 'application/json': { schema } } } },
  };
  const doc: Loose = {
    openapi: '3.1.0',
    info: { title: 'Weather', version: '1' },
    paths: { '/stations': { get }, '/other': { get: { operationId: 'other', responses: {} } } },
  };
  const series: SeriesOutput = {
    name: 'readings',
    key: 'station',
    columns: [
      number('station', 'Station number', 'count'),
      number('rain', 'Rainfall', 'mm'),
      number('temperature', 'Air temperature', 'C'),
      number('wind', 'Wind speed', 'km/h'),
      number('pressure', 'Pressure', 'hPa'),
      number('humidity', 'Humidity', 'percent'),
    ],
  };
  const wanted: HeldSeriesRequirement = { operationId: 'stations', outputs: [series] };
  const body: Loose = {
    regional: 97,
    stations: [
      { id: 3, report: { r: 0, t: -2, w: 15, p: 1010, h: 75 } },
      { id: 1, report: { r: 4.5, t: 8, w: 2, p: 995, h: 95 } },
    ],
  };
  const client = session();
  const check = () => client.checkOutputs('Weather', doc, wanted);
  const read = () =>
    client.readReply('Weather', doc, wanted, { contractVersion: doc.info.version, body });
  const source = offline(() => doc, () => body);
  const ask = () => client.read('Weather', source, {
    allowedProviders: ['Weather'],
    operation: 'Station reports',
    inputs: {},
    mediaType: 'application/json',
    outputs: wanted.outputs,
    contexts: wanted.contexts,
  });
  return { report, fields, schema, get, doc, series, wanted, body, check, read, ask };
}

it('reads five measurements from each report and keeps stations with no report', () => {
  const { body, check, read, ask } = stations();
  const first = { station: 3, rain: 0, temperature: -2, wind: 15, pressure: 1010, humidity: 75 };
  const last = { station: 1, rain: 4.5, temperature: 8, wind: 2, pressure: 995, humidity: 95 };
  const blank = {
    station: 2,
    rain: null,
    temperature: null,
    wind: null,
    pressure: null,
    humidity: null,
  };
  expect(check()).toBeUndefined();
  for (const run of [read, ask]) expect(run()).toEqual({ readings: [first, last] });
  body.stations.splice(1, 0, { id: 2, report: null });
  for (const run of [read, ask]) expect(run()).toEqual({ readings: [first, blank, last] });
  body.stations = [{ id: 2, report: null }, { id: 4, report: null }];
  expect(read()).toEqual({ readings: [blank, { ...blank, station: 4 }] });
  body.stations = [];
  expect(read()).toEqual({ readings: [] });
});

it('checks keys even when a report is null, unless the caller asks for no key', () => {
  const { series, body, read } = stations();
  series.columns = series.columns.slice(0, 2);
  body.stations = [{ id: 8, report: null }, { id: 8, report: null }];
  expect(read).toThrow(refusal('invalid_reply', 'key'));
  series.key = 'rain';
  expect(read).toThrow(refusal('invalid_reply', 'key'));
  series.key = null;
  expect(read()).toEqual({ readings: [{ station: 8, rain: null }, { station: 8, rain: null }] });
});

it('follows local references through a move and keeps the title and unit of each measurement', () => {
  const { fields, report, doc, schema, body, series, check, read } = stations();
  series.columns = series.columns.slice(0, 2);
  const expected = { readings: [{ station: 3, rain: 0 }, { station: 1, rain: 4.5 }] };
  expect(read()).toEqual(expected);
  doc.info.version = '2';
  const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
  const amount = { ...rain, title: 'Amount' };
  const observed = object({ depth: { ...ref('Amount'), title: 'Rainfall' } });
  doc.components = {
    schemas: {
      Report: observed,
      Amount: amount,
      None: none,
      Maybe: { anyOf: [ref('None'), ref('Report')] },
    },
  };
  // The old path now holds the same title in another unit.
  report.properties.r = { ...rain, 'x-unit': 'in' };
  fields.now = { ...ref('Maybe'), title: 'Rainfall' };
  schema.properties.stations.items = object(fields);
  for (const row of body.stations) {
    row.now = { depth: row.report.r };
    row.report.r = 99;
  }
  expect(check()).toBeUndefined();
  expect(read()).toEqual(expected);
  body.stations[0].now = null;
  expect(read()).toEqual({ readings: [{ station: 3, rain: null }, { station: 1, rain: 4.5 }] });
  delete doc.components.schemas.None;
  expect(check).toThrow(refusal('invalid_publication'));
});

it('compares both uses of a report by scope, ID and removal notice', () => {
  const { fields, report, body, wanted, get, series, doc, read, check } = stations();
  series.columns = series.columns.slice(0, 2);
  doc.components = { schemas: { Report: report } };
  fields.forecast = fields.report = { anyOf: [{ $ref: '#/components/schemas/Report' }, none] };
  for (const row of body.stations) row.forecast = null;
  expect(check).toThrow(refusal('ambiguous_match'));
  const identity = { id: 'rain', version: '1' };
  report.properties.r = { ...rain, 'x-identity': identity };
  expect(check).toThrow(refusal('invalid_publication'));
  wanted.contexts = { Observed: ['report'], Predicted: ['forecast'] };
  series.columns[1].scope = 'Observed';
  const observed = { readings: [{ station: 3, rain: 0 }, { station: 1, rain: 4.5 }] };
  expect(read()).toEqual(observed);
  doc.info.version = '2';
  report.properties.r.title = 'Total rain';
  expect(read()).toEqual(observed);
  identity.version = '2';
  expect(check).toThrow(refusal('incompatible_definition', 'meaning version'));
  identity.version = '1';
  get['x-removed'] = [{ labels: ['Rainfall'], parent: 'report', unit: 'mm' }];
  expect(check).toThrow(refusal('invalid_publication', 'removal'));
  delete report.properties.r;
  expect(check).toThrow(refusal('removed'));
});

const invalid: [string, (row: Loose) => void, string][] = [
  ['missing report', row => {
    delete row.report;
  }, 'rain'],
  ['list for a report', row => {
    row.report = [];
  }, 'rain'],
  ['number for a report', row => {
    row.report = 0;
  }, 'rain'],
  ['missing measurement', row => {
    delete row.report.r;
  }, 'rain'],
  ['null for a required number', row => {
    row.report.r = null;
  }, 'rain'],
  ['number as text', row => {
    row.report.r = '4';
  }, 'rain'],
  ['fraction for an integer', row => {
    row.report.h = 1.5;
  }, 'humidity'],
];
it.each(invalid)('refuses the whole list for a %s after a null report', (_, change, column) => {
  const { body, read, ask } = stations();
  body.stations[0].report = null;
  change(body.stations[1]);
  for (const [run, stage] of [[read, 'reply'], [ask, 'decode']] as const) {
    expect(run).toThrow(expect.objectContaining({
      code: 'invalid_reply',
      stage,
      target: { kind: 'output', name: 'readings', column },
    }));
  }
});

const unsupported: [string, (report: Loose) => Loose][] = [
  ['a second object', report => ({ anyOf: [report, object({})] })],
  ['three alternatives', report => ({ anyOf: [report, none, { type: 'string' }] })],
  ['a labelled null', report => ({ anyOf: [report, { ...none, title: 'Unknown' }] })],
  ['oneOf', report => ({ oneOf: [report, none] })],
  ['a type beside anyOf', report => ({ type: 'object', anyOf: [report, none] })],
  ['a nested union', report => ({ anyOf: [{ ...report, anyOf: [report, none] }, none] })],
  ['another constraint on null', report => ({ anyOf: [report, none], not: none })],
  ['three types', report => ({ ...report, type: ['object', 'null', 'string'] })],
];
it.each(unsupported)('keeps a report with %s out of the read', (_, wrap) => {
  const { fields, report, check } = stations();
  fields.report = wrap(report);
  expect(check).toThrow(refusal('incompatible_definition'));
  fields.other = { anyOf: [report, none] };
  expect(check).toThrow(refusal('ambiguous_match'));
});

it('allows null only at declared depths of a single value, including at the leaf', () => {
  const { schema, body, wanted, read, ask } = stations();
  const gauge = object({ amount: { ...rain, type: ['number', 'null'] } });
  const site = object({ gauge: { ...gauge, type: ['null', 'object'] } });
  schema.properties.regional = { anyOf: [none, object({ site })] };
  wanted.outputs = [number('total', 'Rainfall', 'mm')];
  for (const run of [read, ask]) {
    body.regional = { site: { gauge: { amount: 3 } } };
    expect(run()).toEqual({ total: 3 });
    for (const report of [null, { site: { gauge: null } }, { site: { gauge: { amount: null } } }]) {
      body.regional = report;
      expect(run()).toEqual({ total: null });
    }
    body.regional = { site: null };
    expect(run).toThrow(refusal('invalid_reply'));
  }
});

it('counts nullable parents from the row when the list moves deeper', () => {
  const { schema, body, fields, report, read, series } = stations();
  series.columns = series.columns.slice(0, 2);
  fields.report = { ...report, type: ['object', 'null'] };
  schema.properties.area = object({ sites: schema.properties.stations });
  delete schema.properties.stations;
  body.area = { sites: [body.stations[0], { id: 1, report: null }] };
  delete body.stations;
  expect(read()).toEqual({ readings: [{ station: 3, rain: 0 }, { station: 1, rain: null }] });
});

it('keeps listed text, lists and rows that could be null out of the read', () => {
  const { report, series, schema, check } = stations();
  report.properties.sky = { title: 'Sky', type: 'string', enum: ['clear'] };
  series.columns.push({
    name: 'sky',
    label: 'Sky',
    scope: null,
    type: 'string',
    values: ['clear'],
  });
  expect(check).toThrow(refusal('incompatible_definition'));
  series.columns.pop();
  const list = schema.properties.stations;
  schema.properties.stations = { anyOf: [object({ sites: list }), none] };
  expect(check).toThrow(refusal('incompatible_definition'));
  schema.properties.stations = { ...list, items: { anyOf: [list.items, none] } };
  expect(check).toThrow(refusal('incompatible_definition'));
});
