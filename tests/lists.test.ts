import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type FailureCode,
  offline,
  propose,
  type Publication,
  type Requirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';

// A station has one amount of rain, and may also list amounts for other hours or stations. An app
// that asks for one amount never means one of those.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const reference = { $ref: '#/components/schemas/Other' };
const none = { type: 'null' };
const named = { title: 'Precipitation amount', 'x-scope': 'Observed' };
const amount = { ...named, type: 'number', 'x-unit': 'mm' };
const amounts = { type: 'array', items: amount };
const rows = { type: 'array', items: { type: 'object', properties: { rain: amount } } };

function fixture() {
  const doc: Loose = structuredClone(original);
  const { get } = doc.paths['/stations/{code}/rain'];
  const { observed } = get.responses['200'].content['application/json'].schema.properties;
  const [[field, rain]] = Object.entries<Loose>(observed.properties);
  delete rain['x-identity'];
  const caller: Requirement = structuredClone(requirement);
  const execute = jest.fn(() => ({ observed: { rain: 13 } }));
  const source = offline(() => doc as Publication, execute);
  const client = session();
  const read = () => client.read('A', source, caller);
  const revise = () => {
    doc.info.version = 'v2';
    expect(read).toThrow(refusal('stale_reply'));
  };
  // Puts another field on each side of the wanted one, because a proposal takes the first match. A
  // session would keep the field it found on the first side, so each read has its own.
  const beside = (other: Loose) =>
    [{ other, [field]: rain }, { [field]: rain, other }].map(properties => () => {
      observed.properties = properties;
      return session().read('A', source, caller);
    });
  return { doc, get, observed, rain, caller, execute, read, revise, beside };
}

// Everything here is a list, or null in its place.
const lists: [string, Loose][] = [
  ['of amounts', amounts],
  ['with a label of its own', { ...named, type: 'array', items: { type: 'number' } }],
  ['with its label on a part of it', { type: 'array', allOf: [named] }],
  ['that starts with an amount', { type: 'array', prefixItems: [amount] }],
  ['that gives no type', { items: amount }],
  ['of lists of amounts', { type: 'array', items: amounts }],
  ['of rows', rows],
  ['of rows with an object in each', {
    type: 'array',
    items: { type: 'object', properties: { gauge: { type: 'object', properties: { amount } } } },
  }],
  ['that may be null by its type', { ...named, ...amounts, type: ['array', 'null'] }],
  ['that may be null by nullable', { ...named, ...amounts, nullable: true }],
  ['that may be null by anyOf', { ...named, anyOf: [amounts, none] }],
  ['that may be null by oneOf, with null first', { ...named, oneOf: [none, amounts] }],
  ['that may be null by const', { ...named, anyOf: [amounts, { const: null }] }],
  ['that may be null by enum', { ...named, anyOf: [amounts, { enum: [null] }] }],
  ['that may be null inside another part', { ...named, allOf: [{ anyOf: [amounts, none] }] }],
  ['that may be null by if', { ...named, if: none, else: amounts }],
  ['that may be null by then', { ...named, if: { type: 'array' }, then: amounts, else: none }],
  ['whose label is on the list beside null', { anyOf: [{ ...named, ...amounts }, none] }],
  ['whose label is on the null', { anyOf: [amounts, { ...named, ...none }] }],
  ['of rows that may be null', { ...named, anyOf: [rows, none] }],
  ['given by its values', { ...named, enum: [[13], [99], null] }],
];
it.each(lists)('reads one amount beside a list %s', (_, list) => {
  for (const read of fixture().beside(list)) expect(read()).toEqual({ amount: 13 });
});
it.each(lists)('refuses an amount that is only in a list %s', (_, list) => {
  const { observed, read, execute } = fixture();
  observed.properties = { list };
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

// Each of these is, or may be, a single value.
const rivals: [string, Loose][] = [
  ['in another object', { type: 'object', properties: { amount } }],
  ['in a map', { type: 'object', additionalProperties: amount }],
  ['in a combined schema', { anyOf: [amount, { type: 'string' }] }],
  ['that may be a list by its type', { ...amount, type: ['array', 'number'] }],
  ['that may be a list by anyOf', { ...named, anyOf: [amounts, { type: 'number' }, none] }],
  ['that may be a list by if', { ...named, if: { type: 'array' }, then: amounts }],
  ['that may be a list by enum', { ...named, enum: [[13], 13] }],
  ['beside a list', { anyOf: [amounts, amount] }],
  ['that lists items but gives no type', { ...named, items: amount }],
  ['that is only ever null', { ...named, anyOf: [none] }],
  ['that may be a list behind a reference', { ...named, anyOf: [reference, none] }],
  ['beside a reference', { ...named, ...amounts, ...reference }],
];
it.each(rivals)('refuses one amount beside another %s', (_, rival) => {
  for (const read of fixture().beside(rival)) expect(read).toThrow(refusal('ambiguous_match'));
});

// As a host writes it out after following a definition of a station once.
const station = (more: Loose) => ({ type: 'object', properties: { rain: amount, ...more } });
it('reads the outer station if a station lists others, but not if it holds one', () => {
  const { observed, read, revise } = fixture();
  observed.properties = station({ nearby: { type: 'array', items: station({}) } }).properties;
  expect(read()).toEqual({ amount: 13 });
  observed.properties = station({ parent: station({}) }).properties;
  revise();
  expect(read).toThrow(refusal('ambiguous_match'));
});

it.each([['of rows', rows], ['of rows that may be null', { anyOf: [rows, none] }]])(
  'gives the title of a list %s to no value',
  (_, list: Loose) => {
    const { observed, caller, read } = fixture();
    observed.properties = { nearby: { ...list, title: 'Nearby stations', 'x-scope': 'Observed' } };
    caller.outputs[0].label = 'Nearby stations';
    expect(read).toThrow(refusal('no_match'));
    // A list of anything else is named by what it holds.
    observed.properties.nearby = {
      ...{ title: 'Nearby stations', 'x-scope': 'Observed' },
      ...{ type: 'array', items: { type: 'number' } },
    };
    expect(read).toThrow(refusal('incompatible_definition'));
  },
);

const measure = { 'x-identity': { id: 'rain', version: '1' } };
const labelled = { ...amount, title: 'Reworded', ...measure };
it.each([
  ['an amount in a list', { type: 'array', items: labelled }],
  ['an amount in a row', { type: 'array', items: { type: 'object', properties: { labelled } } }],
  ['a list of rows', { ...rows, ...measure, 'x-scope': 'Observed' }],
])('refuses an amount whose ID is also on %s', (_, list) => {
  const { rain, beside } = fixture();
  Object.assign(rain, measure);
  for (const read of beside(list)) {
    expect(read).toThrow(refusal('invalid_publication', 'duplicate identity'));
  }
});

const moves: [string, FailureCode, object][] = [
  ['its ID', 'incompatible_definition', measure],
  ['another version of it', 'incompatible_definition', {
    'x-identity': { id: 'rain', version: '2' },
  }],
];
it.each(moves)('refuses a known amount once a list has %s', (_, code, identity) => {
  const { observed, rain, read, revise } = fixture();
  Object.assign(rain, measure);
  expect(read()).toEqual({ amount: 13 });
  delete rain['x-identity'];
  observed.properties.hours = { type: 'array', items: { ...amount, ...identity } };
  revise();
  expect(read).toThrow(refusal(code));
});

it('applies a removal notice for a list to one amount with its label', () => {
  const { get, read } = fixture();
  get['x-removed'] = [{ labels: [amount.title], scope: 'Observed', unit: 'mm' }];
  expect(read).toThrow(refusal('invalid_publication', 'removal notice for a live output'));
});

it('refuses a proposal for an amount in a list', () => {
  const { doc, observed } = fixture();
  observed.properties.hours = amounts;
  const binding = propose(requirement, doc, new Map());
  binding.outputs[0].path = ['observed', 'hours'];
  expect(() => validate(requirement, doc, new Map(), binding))
    .toThrow(refusal('invalid_proposal', 'ineligible output'));
});
