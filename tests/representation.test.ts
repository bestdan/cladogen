import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import { type FailureCode, offline, type Publication, type Requirement, session } from '../src';
import { refusal } from './failure';

// The ways a publisher can state an output's unit and type. Several documents here are malformed on
// purpose, so they go around the types.
type Loose = any;
const facts = { title: 'Precipitation amount', 'x-scope': 'Observed' };
const identity = { id: 'a14', version: '1' };
const prose = 'Water collected by the gauge.';
const number = { type: 'number' };
const none = { type: 'null' };

function fixture(rain: Loose, beside: Loose = {}) {
  const doc: Loose = structuredClone(original);
  const { schema } = doc.paths['/stations/{code}/rain'].get.responses['200']
    .content['application/json'];
  // Whatever stands beside the output comes first, so a proposer that took the first match would.
  schema.properties.observed.properties = { ...beside, rain };
  const caller: Requirement = structuredClone(requirement);
  const execute = jest.fn((_: unknown): unknown => undefined);
  const source = offline(() => doc as Publication, execute);
  const client = session();
  const read = (value: unknown = 13) => {
    execute.mockReturnValue({ observed: { rain: value, other: 99 } });
    return client.read('A', source, caller);
  };
  return { schema, caller, execute, read };
}

// Every form that can be read, and the values besides 13 that it admits.
const forms: [string, Loose, unknown[]][] = [
  ['x-unit beside prose', { ...number, 'x-unit': 'mm', description: prose }, [13.5]],
  ['two units that agree', { ...number, 'x-unit': 'mm', description: 'Unit: mm' }, [13.5]],
  ['an integer', { type: 'integer', 'x-unit': 'mm' }, []],
  ['a number or null', { type: ['number', 'null'], description: 'Unit: mm' }, [13.5, null]],
  ['null or an integer', { type: ['null', 'integer'], 'x-unit': 'mm' }, [null]],
  ['an anyOf with its unit beside it', { 'x-unit': 'mm', anyOf: [number, none] }, [13.5, null]],
  ['an anyOf with its unit inside the number', {
    description: prose,
    anyOf: [none, { type: 'integer', 'x-unit': 'mm' }],
  }, [null]],
  ['an anyOf with the same unit beside and inside', {
    'x-unit': 'mm',
    anyOf: [{ ...number, description: 'Unit: mm' }, none],
  }, [13.5, null]],
  ['a nullable type with matching anyOf branches', {
    type: ['number', 'null'],
    'x-unit': 'mm',
    anyOf: [number, none],
  }, [13.5, null]],
  ['a nullable anyOf whose number repeats its type in another anyOf', {
    'x-unit': 'mm',
    anyOf: [{ ...number, anyOf: [number] }, none],
  }, [13.5, null]],
];
it.each(forms)('reads %s, and only the values it declares', (_, form, admitted) => {
  const { read } = fixture({ ...facts, ...form });
  expect(read(13)).toEqual({ amount: 13 });
  for (const value of [13.5, null, '13']) {
    if (admitted.includes(value)) expect(read(value)).toEqual({ amount: value });
    else expect(() => read(value)).toThrow(refusal('invalid_reply', 'invalid scalar'));
  }
});

const unreadable: [string, Loose][] = [
  ['another unit', { ...number, 'x-unit': 'cm' }],
  ['a unit that differs only in case', { ...number, 'x-unit': 'MM' }],
  ['a unit that differs only in spacing', { ...number, 'x-unit': 'mm ' }],
  ['prose that names a unit', { ...number, description: 'Rain in mm. Unit: mm' }],
  ['x-unit against the description', { ...number, 'x-unit': 'mm', description: 'Unit: in' }],
  ['the description against x-unit', { ...number, 'x-unit': 'in', description: 'Unit: mm' }],
  ['an x-unit that is not text', { ...number, 'x-unit': null, description: 'Unit: mm' }],
  ['a unit inside an anyOf against the one beside it', {
    'x-unit': 'mm',
    anyOf: [{ ...number, 'x-unit': 'cm' }, none],
  }],
  ['a non-nullable type beside an anyOf with null', {
    ...number,
    'x-unit': 'mm',
    anyOf: [number, none],
  }],
  ['a type beside an anyOf of text or null', {
    ...number,
    'x-unit': 'mm',
    anyOf: [{ type: 'string' }, none],
  }],
  ['a type list beside an anyOf that is narrower', {
    type: ['number', 'null'],
    'x-unit': 'mm',
    anyOf: [{ type: 'integer' }, none],
  }],
  ['a type list with no null', { type: ['number', 'integer'], 'x-unit': 'mm' }],
  ['a type list with text too', { type: ['number', 'string', 'null'], 'x-unit': 'mm' }],
  ['text or null', { type: ['string', 'null'], 'x-unit': 'mm' }],
  ['an anyOf with one schema', { 'x-unit': 'mm', anyOf: [number] }],
  ['an anyOf with two numbers', { 'x-unit': 'mm', anyOf: [number, { type: 'integer' }] }],
  ['an anyOf with two numbers and null', {
    'x-unit': 'mm',
    anyOf: [number, { type: 'integer' }, none],
  }],
  ['an anyOf of text or null', { 'x-unit': 'mm', anyOf: [{ type: 'string' }, none] }],
  ['an anyOf whose null says more', {
    'x-unit': 'mm',
    anyOf: [number, { ...none, 'x-unit': 'cm' }],
  }],
  // What the number says of itself could contradict what is said beside it.
  ['an anyOf whose number has its own label', {
    'x-unit': 'mm',
    anyOf: [{ ...number, title: 'Snow' }, none],
  }],
  ['an anyOf whose number has its own scope', {
    'x-unit': 'mm',
    anyOf: [{ ...number, 'x-scope': 'Forecast' }, none],
  }],
  ['an anyOf whose number has its own ID', {
    'x-unit': 'mm',
    anyOf: [{ ...number, 'x-identity': { id: 'snow', version: '1' } }, none],
  }],
  ['an anyOf whose number has its own anyOf', {
    'x-unit': 'mm',
    anyOf: [{ ...number, anyOf: [{ type: 'string' }, none] }, none],
  }],
  ['a oneOf', { 'x-unit': 'mm', oneOf: [number, none] }],
  // A label, scope or ID inside an anyOf could contradict the one beside it, whatever the type says.
  ['a type beside an anyOf with its own label', {
    ...number,
    'x-unit': 'mm',
    anyOf: [{ ...number, title: 'Snow' }],
  }],
  ['a type beside an anyOf with its own scope', {
    ...number,
    'x-unit': 'mm',
    anyOf: [{ ...number, 'x-scope': 'Forecast' }],
  }],
  ['a type beside an anyOf with its own ID', {
    ...number,
    'x-unit': 'mm',
    anyOf: [{ ...number, 'x-identity': { id: 'snow', version: '1' } }],
  }],
  ['an anyOf whose number has a label inside its own anyOf', {
    'x-unit': 'mm',
    anyOf: [{ ...number, anyOf: [{ ...number, title: 'Snow' }] }, none],
  }],
  ['a nullable type beside an allOf of only null', {
    type: ['number', 'null'],
    'x-unit': 'mm',
    allOf: [none],
  }],
  ['a nullable type beside an anyOf of only null', {
    type: ['number', 'null'],
    'x-unit': 'mm',
    anyOf: [none],
  }],
  ['a nullable type beside an allOf of both a number and null', {
    type: ['number', 'null'],
    'x-unit': 'mm',
    allOf: [number, none],
  }],
];
it.each(unreadable)('refuses %s without dispatching', (_, form) => {
  const { read, execute } = fixture({ ...facts, ...form });
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

const combiners = ['allOf', 'anyOf', 'oneOf'];
const definitions =
  '#/paths/~1stations~1{code}~1rain/get/responses/200/content/application~1json/schema/$defs/';

it.each(combiners)('refuses a different unit in %s without dispatching', keyword => {
  const { read, execute } = fixture({
    ...facts,
    ...number,
    description: 'Unit: mm',
    [keyword]: [{ ...number, description: 'Unit: inches' }],
  });
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

it.each(combiners)('refuses a different type in %s without dispatching', keyword => {
  const { read, execute } = fixture({
    ...facts,
    ...number,
    description: 'Unit: mm',
    [keyword]: [{ type: 'integer', 'x-unit': 'mm' }],
  });
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

it.each(combiners)('reads a field when %s repeats its type and unit', keyword => {
  const { read } = fixture({
    ...facts,
    ...number,
    description: 'Unit: mm',
    [keyword]: [{ ...number, 'x-unit': 'mm' }],
  });
  expect(read(13.5)).toEqual({ amount: 13.5 });
});

it.each(combiners)('reads a field when %s only adds a minimum', keyword => {
  const { read } = fixture({
    ...facts,
    ...number,
    description: 'Unit: mm',
    [keyword]: [{ minimum: 0 }],
  });
  expect(read()).toEqual({ amount: 13 });
});

it('refuses a different unit reached through a reference inside two combinations', () => {
  const { schema, read, execute } = fixture({
    ...facts,
    ...number,
    'x-unit': 'mm',
    allOf: [{ anyOf: [{ $ref: definitions + 'Inches' }] }],
  });
  schema.$defs = { Inches: { ...number, 'x-unit': 'in' } };
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

it('reads an allOf with a boolean schema and a recursive local reference', () => {
  const limits = { $ref: definitions + 'Limits' };
  const { schema, read } = fixture({
    ...facts,
    ...number,
    'x-unit': 'mm',
    allOf: [true, limits],
  });
  schema.$defs = { Limits: { minimum: 0, allOf: [limits] } };
  expect(read()).toEqual({ amount: 13 });
});

it('refuses a nested nullable type beside a non-nullable number', () => {
  const { read, execute } = fixture({
    ...facts,
    ...number,
    'x-unit': 'mm',
    allOf: [{ type: ['number', 'null'] }],
  });
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

it('refuses a label reached through an allOf and also through an anyOf', () => {
  const shared = { $ref: definitions + 'Snow' };
  const { schema, read, execute } = fixture({
    ...facts,
    ...number,
    'x-unit': 'mm',
    allOf: [shared],
    anyOf: [shared],
  });
  // The label is one level down, so both ways reach the same schema and not only equal references.
  schema.$defs = { Snow: { allOf: [{ ...number, title: 'Snow' }] } };
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
  expect(execute).not.toHaveBeenCalled();
});

it('matches no unit when a malformed requirement names none', () => {
  const { caller, read } = fixture({ ...facts, ...number, description: prose });
  delete (caller.outputs[0] as Loose).unit;
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
});

// Beside an output that can be read. A form that became readable must still count as a rival.
const good = { ...facts, ...number, 'x-unit': 'mm', 'x-identity': identity };
const rivals: [string, FailureCode, Loose][] = [
  ['the label on an integer', 'ambiguous_match', { type: 'integer', 'x-unit': 'mm' }],
  ['the label on a number or null', 'ambiguous_match', {
    type: ['number', 'null'],
    'x-unit': 'mm',
  }],
  ['the label on an anyOf', 'ambiguous_match', { anyOf: [{ ...number, 'x-unit': 'mm' }, none] }],
  ['the label on units that disagree', 'ambiguous_match', {
    ...number,
    'x-unit': 'in',
    description: 'Unit: mm',
  }],
  ['the label on units that disagree, neither the wanted one', 'ambiguous_match', {
    ...number,
    'x-unit': 'in',
    description: 'Unit: cm',
  }],
  ['the label on an anyOf that cannot be read', 'ambiguous_match', { anyOf: [number, number] }],
  ['the label on a type beside an anyOf', 'ambiguous_match', {
    ...number,
    'x-unit': 'mm',
    anyOf: [number, none],
  }],
  // It states no unit of its own, so it cannot be read, but it may be the one the caller wants.
  ['the label on a number whose only unit is inside an anyOf', 'ambiguous_match', {
    ...number,
    anyOf: [{ ...number, 'x-unit': 'mm' }],
  }],
  ['the ID on an anyOf in another unit', 'invalid_publication', {
    title: 'Snow',
    'x-identity': identity,
    anyOf: [{ ...number, 'x-unit': 'in' }, none],
  }],
  ['the ID inside an anyOf', 'invalid_publication', {
    title: 'Snow',
    anyOf: [{ ...number, 'x-scope': 'Observed', 'x-identity': identity }, none],
  }],
];
it.each(rivals)('refuses a readable output beside %s', (_, code, rival) => {
  const { read, execute } = fixture(good, { other: { ...facts, ...rival } });
  expect(read).toThrow(refusal(code));
  expect(execute).not.toHaveBeenCalled();
});

it('reads one of two outputs that differ only in unit or scope, whatever their form', () => {
  const rain = { ...facts, anyOf: [{ ...number, 'x-unit': 'mm' }, none] };
  const inches = { ...facts, 'x-unit': 'in', type: ['number', 'null'] };
  expect(fixture(rain, { other: inches }).read()).toEqual({ amount: 13 });
  const forecast = { ...rain, 'x-scope': 'Forecast' };
  expect(fixture(rain, { other: forecast }).read()).toEqual({ amount: 13 });
});

it('gives an anyOf no scope when its own differs from the name of what holds it', () => {
  const anyOf = [{ ...number, 'x-unit': 'mm' }, none];
  const { caller, read } = fixture({ ...facts, 'x-scope': 'Forecast', anyOf });
  caller.contexts = { Observed: ['observed'] };
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible scope'));
});

it('does not read a reply that is one bare number or null', () => {
  const { schema, read } = fixture({});
  for (const key of Object.keys(schema)) delete schema[key];
  Object.assign(schema, facts, { 'x-unit': 'mm', anyOf: [number, none] });
  expect(read).toThrow(refusal('incompatible_definition', 'incompatible representation'));
});
