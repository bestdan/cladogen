import { expect, it, jest } from '@jest/globals';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type Binding,
  type FailureCode,
  type HeldMixedRequirement,
  type HeldRequirement,
  type MixedRequirement,
  offline,
  propose,
  type Publication,
  ReadError,
  type Requirement,
  session,
  validate,
} from '../src';
import { refusal } from './failure';

// A weather app shows an amount of rain, and must also know whether it was corrected for wind. The
// publisher lists the words it uses, and the app says which of them it can handle.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const none = { type: 'null' };
const text = { type: 'string', title: 'Precipitation correction', 'x-scope': 'Observed' };
const both = { enum: ['as_measured', 'wind_corrected'] };
const notice = {
  labels: ['Precipitation correction'],
  scope: 'Observed',
  type: 'string',
  parent: 'observed',
};

function fixture(correction: Loose = { ...text, ...both }) {
  const doc: Loose = structuredClone(original);
  const { get } = doc.paths['/stations/{code}/rain'];
  const { observed } = get.responses['200'].content['application/json'].schema.properties;
  if (correction) observed.properties.correction = correction;
  const wanted = {
    name: 'correction',
    label: 'Precipitation correction',
    scope: 'Observed' as string | null,
    type: 'string',
    values: ['as_measured'],
  };
  const caller: MixedRequirement = {
    ...structuredClone(requirement),
    outputs: [...requirement.outputs, wanted],
  };
  const body: Loose = { observed: { rain: 13, correction: 'as_measured' } };
  const execute = jest.fn(() => body);
  const source = offline(() => doc as Publication, execute);
  const client = session();
  const held = (): HeldMixedRequirement => {
    const { contexts, outputs } = caller;
    return { operationId: 'readRain', contexts, outputs };
  };
  const read = () => client.read('A', source, caller);
  const check = () => client.checkOutputs('A', doc, held());
  const reply = () =>
    client.readReply('A', doc, held(), { contractVersion: doc.info.version, body });
  return { doc, get, observed, caller, wanted, body, execute, client, read, check, reply };
}
type Fixture = ReturnType<typeof fixture>;

function caught(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return error as ReadError;
  }
  throw Error('expected a refusal');
}
// Whoever makes the call, the refusal is the same and comes before it.
function refusesBefore(f: Fixture, code: FailureCode, fragment?: string, name = 'correction') {
  for (const run of [f.read, f.check, f.reply]) {
    const error = caught(run);
    expect(error).toEqual(refusal(code, fragment));
    expect(error).toMatchObject({ dispatched: false, target: { kind: 'output', name } });
    expect(['propose', 'validate']).toContain(error.stage);
  }
  expect(f.execute).not.toHaveBeenCalled();
}
function returns(f: Fixture, value: unknown) {
  expect(f.check()).toBeUndefined();
  expect(f.reply()).toEqual(value);
  expect(f.read()).toEqual(value);
}
// The contract is fine, so the host learns of it only from the reply.
function refusesAfter(f: Fixture, code: FailureCode, fragment: string) {
  expect(f.check()).toBeUndefined();
  const target = { kind: 'output', name: 'correction' };
  for (const [run, stage] of [[f.read, 'decode'], [f.reply, 'reply']] as const) {
    const error = caught(run);
    expect(error).toEqual(refusal(code, fragment));
    expect(error).toMatchObject({ stage, dispatched: stage === 'decode', target });
    // Every part of an error that a log could hold.
    const { message, stack } = error;
    const shown = JSON.stringify([error, message, stack, (error as Loose).cause]);
    expect(shown).not.toContain(String(f.body.observed.correction));
  }
}

const readable: [string, Loose][] = [
  ['an enum', both],
  ['a const', { const: 'as_measured' }],
  ['prose beside its list', { ...both, description: 'How the gauge was read.' }],
  ['a default and a format', { ...both, default: 'as_measured', format: 'slug' }],
];
it.each(readable)('reads text listed by %s beside a number', (_, lists) => {
  returns(fixture({ ...text, ...lists }), { amount: 13, correction: 'as_measured' });
});

it('reads text by its alias, its ID and the name of what holds it, as it does a number', () => {
  const f = fixture({ ...text, ...both, 'x-identity': { id: 'c1', version: '1' } });
  const { observed, wanted } = f;
  Object.assign(wanted, { label: 'Wind correction', aliases: [' precipitation  CORRECTION'] });
  returns(f, { amount: 13, correction: 'as_measured' });
  observed.properties.correction.title = 'Reworded';
  returns(f, { amount: 13, correction: 'as_measured' });
  observed.properties.correction['x-identity'].version = '2';
  expect(f.reply).toThrow(refusal('incompatible_definition', 'meaning version'));

  const named = fixture({ ...text, ...both, 'x-scope': undefined });
  named.caller.contexts = { Observed: ['observed'] };
  returns(named, { amount: 13, correction: 'as_measured' });
});

const unread: [string, Loose][] = [
  ['no list', {}],
  ['both an enum and a const', { ...both, const: 'as_measured' }],
  ['a list that holds a number', { enum: ['as_measured', 5] }],
  ['a list that holds null', { enum: ['as_measured', null] }],
  ['a list that is not one', { enum: 'as_measured' }],
  ['an empty list', { enum: [] }],
  ['a const that is a number', { const: 5 }],
  ['a unit', { ...both, 'x-unit': 'mm' }],
  ['a unit in its description', { ...both, description: 'Unit: mm' }],
  ['a unit of null', { ...both, 'x-unit': null }],
  ['a list and may be null', { ...both, type: ['string', 'null'] }],
  ['a list inside an anyOf with null', {
    type: undefined,
    anyOf: [{ type: 'string', ...both }, none],
  }],
  ['a list and no type', { ...both, type: undefined }],
  ...['anyOf', 'oneOf', 'allOf'].map((key): [string, Loose] => [
    `an ${key} beside its list`,
    { ...both, [key]: [{ enum: ['wind_corrected'] }] },
  ]),
  ['a condition beside its list', { ...both, if: {}, then: { const: 'wind_corrected' } }],
  ['a not beside its list', { ...both, not: { const: 'as_measured' } }],
];
it.each(unread)('refuses text with %s before the call', (_, form) => {
  refusesBefore(fixture({ ...text, ...form }), 'incompatible_definition');
});

// Text that is not read could be the text the caller wants.
it.each([...unread, ['none of the values', { const: 'wind_corrected' }] as [string, Loose]])(
  'refuses listed text beside text that has its label and %s',
  (_, form) => {
    for (const first of [true, false]) {
      const f = fixture();
      const { correction, ...rest } = f.observed.properties;
      const other = { ...text, ...form };
      f.observed.properties = first
        ? { ...rest, other, correction }
        : { ...rest, correction, other };
      refusesBefore(f, 'ambiguous_match', 'ambiguous output');
    }
  },
);

it('refuses two texts with one label, even if neither lists an accepted value', () => {
  const f = fixture({ ...text, const: 'wind_corrected' });
  f.observed.properties.other = { ...text };
  refusesBefore(f, 'ambiguous_match', 'ambiguous output');
});

it('refuses a proposal that picks one of two texts, or a number, for the text it wants', () => {
  const { doc, caller, observed } = fixture();
  const binding = propose(caller as Requirement, doc, new Map()) as Binding;
  const accept = (field: string) => {
    const outputs = structuredClone(binding.outputs);
    outputs[1].path = ['observed', field];
    return () => validate(caller, doc, new Map(), { ...binding, outputs });
  };
  expect(accept('correction')().decode({ observed: { rain: 13, correction: 'as_measured' } }))
    .toEqual({ amount: 13, correction: 'as_measured' });
  expect(accept('rain')).toThrow(refusal('invalid_proposal', 'ineligible output'));
  observed.properties.other = { ...text, const: 'wind_corrected' };
  expect(accept('correction')).toThrow(refusal('ambiguous_match'));
  expect(accept('other')).toThrow(refusal('ambiguous_match'));
});

it('settles a tie by an ID the session knows, and never by the list', () => {
  const f = fixture({ ...text, ...both, 'x-identity': { id: 'c1', version: '1' } });
  returns(f, { amount: 13, correction: 'as_measured' });
  // The known text stops listing the value, and another one with its label starts to.
  f.observed.properties.correction.enum = ['wind_corrected'];
  f.observed.properties.other = { ...text, ...both };
  f.body.observed.other = 'as_measured';
  expect(f.reply).toThrow(refusal('incompatible_definition', 'no accepted value'));
  expect(f.check).toThrow(refusal('incompatible_definition', 'no accepted value'));
  f.observed.properties.correction.enum = both.enum;
  returns(f, { amount: 13, correction: 'as_measured' });
});

it('tells text from a number, a boolean or an amount in another scope with its label', () => {
  const f = fixture();
  const { title } = text;
  Object.assign(f.observed.properties, {
    factor: { type: 'number', title, 'x-scope': 'Observed', 'x-unit': 'mm' },
    corrected: { type: 'boolean', title, 'x-scope': 'Observed' },
    forecast: { ...text, ...both, 'x-scope': 'Forecast' },
  });
  returns(f, { amount: 13, correction: 'as_measured' });
  // One read can ask for the number too.
  f.caller.outputs.push({ ...requirement.outputs[0], name: 'factor', label: title });
  f.body.observed.factor = 7;
  returns(f, { amount: 13, correction: 'as_measured', factor: 7 });
  // Alone, the number is not what a caller of text wants.
  delete f.observed.properties.correction;
  expect(f.check).toThrow(refusal('incompatible_definition', 'representation: correction'));
});

it('reads listed text beside a list with its label, but not from the list', () => {
  const days = { ...text, type: 'array', items: { ...text, ...both } };
  const f = fixture();
  f.observed.properties = { days, ...f.observed.properties };
  returns(f, { amount: 13, correction: 'as_measured' });
  const alone = fixture(null);
  alone.observed.properties.days = days;
  refusesBefore(alone, 'incompatible_definition', 'representation: correction');
  // A notice says that the text is gone, and the list still has it.
  alone.get['x-removed'] = [notice];
  refusesBefore(alone, 'invalid_publication', 'removal notice for a live output: correction');
});

it('refuses text whose list has none of the caller’s values', () => {
  const f = fixture({ ...text, const: 'wind_corrected' });
  refusesBefore(f, 'incompatible_definition', 'no accepted value is listed: correction');
  // Values are compared exactly.
  f.wanted.values = ['Wind_Corrected', ' wind_corrected'];
  refusesBefore(f, 'incompatible_definition', 'no accepted value is listed: correction');
});

it('returns only a value on both lists', () => {
  const f = fixture();
  f.wanted.values = ['estimated', 'wind_corrected'];
  f.body.observed.correction = 'wind_corrected';
  returns(f, { amount: 13, correction: 'wind_corrected' });
  f.body.observed.correction = 'as_measured';
  refusesAfter(f, 'incompatible_definition', 'value not accepted: correction');
  // On the caller's list alone.
  f.body.observed.correction = 'estimated';
  refusesAfter(f, 'invalid_reply', 'unlisted value: correction');
});

it.each(['As_Measured', 'as_measured ', 'gale-0173', '', null, 5, true, ['as_measured'], {}])(
  'withholds %j, which the publisher does not list',
  value => {
    const f = fixture();
    f.body.observed.correction = value;
    expect(f.check()).toBeUndefined();
    expect(f.read).toThrow(refusal('invalid_reply', 'unlisted value: correction'));
    expect(f.reply).toThrow(refusal('invalid_reply', 'unlisted value: correction'));
    if (value === 'gale-0173') refusesAfter(f, 'invalid_reply', 'unlisted value');
    delete f.body.observed.correction;
    expect(f.read).toThrow(refusal('invalid_reply', 'missing output: correction'));
  },
);

it('refuses only the replies that hold a value the publisher added later', () => {
  const f = fixture({ ...text, const: 'as_measured' });
  returns(f, { amount: 13, correction: 'as_measured' });
  f.observed.properties.correction = { ...text, ...both };
  f.doc.info.version = 'v2';
  expect(f.read).toThrow(refusal('stale_reply'));
  returns(f, { amount: 13, correction: 'as_measured' });
  const discoveries = f.client.counts.discoveries;
  f.body.observed.correction = 'wind_corrected';
  refusesAfter(f, 'incompatible_definition', 'value not accepted');
  f.body.observed.correction = 'as_measured';
  returns(f, { amount: 13, correction: 'as_measured' });
  // The contract was never in doubt, so it is not fetched again.
  expect(f.client.counts.discoveries).toBe(discoveries);
  // The host can still read the amount from the reply it has.
  f.body.observed.correction = 'wind_corrected';
  f.caller.outputs.pop();
  expect(f.reply()).toEqual({ amount: 13 });
});

it('learns nothing from a reply whose value is not accepted', () => {
  const f = fixture({ ...text, ...both, 'x-identity': { id: 'c1', version: '1' } });
  f.body.observed.correction = 'wind_corrected';
  refusesAfter(f, 'incompatible_definition', 'value not accepted');
  f.observed.properties.correction.title = 'Reworded';
  expect(f.reply).toThrow(refusal('no_match'));
});

it('keeps a binding for each list of values', () => {
  const f = fixture();
  f.body.observed.correction = 'wind_corrected';
  f.wanted.values = ['wind_corrected'];
  returns(f, { amount: 13, correction: 'wind_corrected' });
  f.wanted.values = ['as_measured'];
  expect(f.read).toThrow(refusal('incompatible_definition', 'value not accepted'));
});

it('checks a reply against both lists as they were, not a later change to either', () => {
  const f = fixture({ ...text, enum: ['as_measured', 'wind_corrected'] });
  const { doc, caller, wanted, observed } = f;
  wanted.values.push('estimated');
  const binding = propose(caller as Requirement, doc, new Map());
  const { decode } = validate(caller, doc, new Map(), binding);
  wanted.values.push('wind_corrected');
  observed.properties.correction.enum.push('estimated');
  expect(() => decode({ observed: { rain: 13, correction: 'wind_corrected' } })).toThrow(
    refusal('incompatible_definition', 'value not accepted'),
  );
  expect(() => decode({ observed: { rain: 13, correction: 'estimated' } })).toThrow(
    refusal('invalid_reply', 'unlisted value'),
  );
});

const requests: [string, Loose][] = [
  ['text with a unit', { unit: 'mm' }],
  ['text with a unit of null', { unit: null }],
  ['text with no values', { values: undefined }],
  ['text with an empty list', { values: [] }],
  ['values that are not a list', { values: 'as_measured' }],
  ['values that are not text', { values: ['as_measured', 5] }],
  ['values that hold null', { values: ['as_measured', null] }],
  ['a number with values', { type: 'number', unit: 'mm' }],
  ['a number with values and no unit', { type: 'number' }],
  ['a boolean with values', { type: 'boolean' }],
];
it.each(requests)('refuses a request for %s', (_, change) => {
  const f = fixture();
  Object.assign(f.wanted, change);
  refusesBefore(f, 'invalid_request', 'unsupported representation');
});

it('refuses a requested unit of null, whatever the publisher states', () => {
  for (const unit of [{ 'x-unit': null }, {}]) {
    const f = fixture();
    const { properties } = f.observed;
    delete properties.rain.description;
    Object.assign(properties.rain, unit);
    f.caller.outputs = [{ ...requirement.outputs[0], unit: null as never }];
    refusesBefore(f, 'incompatible_definition', 'representation', 'amount');
  }
});

// What a notice says, and what a caller of the text and a caller of a number in `mm` then get.
const notices: [string, Loose, FailureCode, FailureCode][] = [
  ['a type of string and no unit', {}, 'removed', 'no_match'],
  ['a unit and no type', { type: undefined, unit: 'mm' }, 'no_match', 'removed'],
  ['a unit and a type of string', { unit: 'mm' }, 'no_match', 'removed'],
  ['neither', { type: undefined }, 'no_match', 'no_match'],
  ['another type and no unit', { type: 'number' }, 'no_match', 'no_match'],
  ['a list of types and no unit', { type: ['string'] }, 'no_match', 'no_match'],
  ['a unit that is not text', { unit: ['mm'] }, 'no_match', 'no_match'],
  ['a unit of null', { unit: null }, 'no_match', 'no_match'],
  ['an empty unit', { unit: '' }, 'no_match', 'no_match'],
  ['another scope', { scope: 'Forecast' }, 'no_match', 'no_match'],
];
it.each(notices)('matches a notice with %s to the right caller', (_, change, asText, asNumber) => {
  const f = fixture(null);
  f.get['x-removed'] = [{ ...notice, ...change }];
  f.caller.outputs = [f.wanted];
  refusesBefore(f, asText);
  const { label } = f.wanted;
  f.caller.outputs = [{ ...requirement.outputs[0], name: 'correction', label }];
  refusesBefore(f, asNumber);
  // A forgotten unit in the request is not a request for text either.
  f.caller.outputs = [
    { ...requirement.outputs[0], name: 'correction', label, unit: undefined as never },
  ];
  refusesBefore(f, 'no_match');
});

const live: [string, Loose][] = [
  ['as it was', both],
  ['with no list', {}],
  ['with none of the values', { const: 'wind_corrected' }],
  ['that may be null', { ...both, type: ['string', 'null'] }],
  ['in an anyOf with null', { type: undefined, anyOf: [{ type: 'string', ...both }, none] }],
  ['with a list and no type', { ...both, type: undefined }],
  ['with a constant and no type', { const: 'as_measured', type: undefined }],
  ['in an anyOf that gives no type', { type: undefined, anyOf: [{ const: 'as_measured' }, none] }],
];
it.each(live)('refuses a contract that has a notice for text and still holds it %s', (_, form) => {
  const f = fixture({ ...text, ...form });
  f.get['x-removed'] = [notice];
  refusesBefore(f, 'invalid_publication', 'removal notice for a live output: correction');
});

it('reads a number beside a notice for text that had its label', () => {
  const f = fixture({ ...text, type: 'number', 'x-unit': 'mm' });
  f.get['x-removed'] = [notice];
  f.caller.outputs = [{ ...requirement.outputs[0], label: f.wanted.label }];
  f.body.observed.correction = 7;
  returns(f, { amount: 7 });
});

it('reports removed text although a number has taken its label', () => {
  const f = fixture({ ...text, type: 'number', 'x-unit': 'mm' });
  refusesBefore(f, 'incompatible_definition', 'representation');
  f.get['x-removed'] = [notice];
  refusesBefore(f, 'removed', 'removed output: correction');
});

// An object with one shape today. What the publisher can do to it later, from the design.
const method = { type: 'string', const: 'as_measured', title: 'Precipitation correction' };
function shaped() {
  const properties: Loose = { method, factor: none, applied_on: none };
  const f = fixture({ type: 'object', properties });
  f.wanted.scope = null;
  f.body.observed.correction = { method: 'as_measured', factor: null, applied_on: null };
  returns(f, { amount: 13, correction: 'as_measured' });
  f.execute.mockClear();
  // A new session, so that nothing learned above settles a later change.
  const client = session();
  return {
    f: { ...f, client, read: () => client.read('A', offline(() => f.doc, f.execute), f.caller) },
    properties,
  };
}
const kept: [string, (f: Fixture, properties: Loose) => void][] = [
  ['the object is renamed', ({ observed, body }) => {
    const { correction, ...rest } = observed.properties;
    observed.properties = { ...rest, adjustment: correction };
    body.observed = { rain: 13, adjustment: body.observed.correction };
  }],
  ['the text is moved and renamed', ({ observed, body }) => {
    observed.properties.basis = method;
    delete observed.properties.correction;
    body.observed = { rain: 13, basis: 'as_measured' };
  }],
  ['a value is added', (_, properties) => {
    properties.method = { ...method, const: undefined, ...both };
  }],
  ['the text moves behind a reference', ({ doc }, properties) => {
    doc.components = { schemas: { Method: method } };
    properties.method = { $ref: '#/components/schemas/Method' };
  }],
  // Nothing reads the other two keys, so this goes unnoticed.
  ['another key is filled in', ({ body }, properties) => {
    properties.factor = { type: ['number', 'null'] };
    body.observed.correction.factor = 1.2;
  }],
];
it.each(kept)('still reads both values after %s', (_, change) => {
  const { f, properties } = shaped();
  change(f, properties);
  returns(f, { amount: 13, correction: 'as_measured' });
});

const lost: [string, FailureCode, (f: Fixture, properties: Loose) => void][] = [
  ['its constant is replaced', 'incompatible_definition', (_, properties) => {
    properties.method = { ...method, const: 'wind_corrected' };
  }],
  ['the text is removed', 'no_match', (_, properties) => {
    delete properties.method;
  }],
  ['the text is removed with a notice', 'removed', ({ get }, properties) => {
    delete properties.method;
    const { scope: _, ...unscoped } = notice;
    get['x-removed'] = [{ ...unscoped, parent: 'correction' }];
  }],
  ['the text may be null', 'incompatible_definition', (_, properties) => {
    properties.method = { ...method, type: ['string', 'null'] };
  }],
  ['the object splits into one shape per method', 'incompatible_definition', ({ observed }) => {
    const shape = (value: string) => (
      { type: 'object', properties: { method: { ...method, const: value } } }
    );
    observed.properties.correction = { anyOf: [shape('as_measured'), shape('wind_corrected')] };
  }],
];
it.each(lost)('refuses both values before the call after %s', (_, code, change) => {
  const { f, properties } = shaped();
  change(f, properties);
  const client = session();
  const held = { operationId: 'readRain', outputs: f.caller.outputs };
  const check = () => client.checkOutputs('A', f.doc, held);
  const reply = () =>
    client.readReply('A', f.doc, held, { contractVersion: f.doc.info.version, body: f.body });
  refusesBefore({ ...f, check, reply }, code);
});

it('refuses both values when the reply holds the value that was added', () => {
  const { f, properties } = shaped();
  properties.method = { ...method, const: undefined, ...both };
  f.body.observed.correction.method = 'wind_corrected';
  expect(f.read).toThrow(refusal('incompatible_definition', 'value not accepted'));
  expect(f.reply).toThrow(refusal('incompatible_definition', 'value not accepted'));
});

// These are checked by the compiler. A caller of numbers alone never sees the wider types.
it('keeps the types of number requests and of the proposers written for them', () => {
  const { doc, client, caller, body } = fixture();
  const source = offline(() => doc, () => body);
  const numbers: Requirement = structuredClone(requirement);
  const held: HeldRequirement = { operationId: 'readRain', outputs: numbers.outputs };
  const reply = { contractVersion: 'v1', body };
  const read: Record<string, number | null> = client.read('A', source, numbers);
  const kept: Record<string, number | null> = client.readReply('A', doc, held, reply);
  expect([read, kept]).toEqual([{ amount: 13 }, { amount: 13 }]);

  const units: string[] = [];
  const custom: typeof propose = (c, publication, prior) => {
    units.push(c.outputs[0].unit.toUpperCase());
    return propose(c, publication, prior);
  };
  const { amount }: Record<string, number | null> = session(custom).read('A', source, numbers);
  expect([amount, units]).toEqual([13, ['MM']]);
  const checked = validate(numbers, doc, new Map(), custom(numbers, doc, new Map()));
  const decoded: Record<string, number | null> = checked.decode(body);
  expect(decoded).toEqual({ amount: 13 });

  // @ts-expect-error Text may come back, so the host has to check which it has.
  const mixed: Record<string, number | null> = client.read('A', source, caller);
  expect(mixed).toEqual({ amount: 13, correction: 'as_measured' });
});

it('asks a custom proposer for text too, and checks what it answers', () => {
  const { doc, caller, body } = fixture();
  const source = offline(() => doc, () => body);
  const asked: unknown[] = [];
  const client = session((c, publication, prior) => {
    asked.push(...c.outputs.map(({ name }) => name));
    const binding = propose(c, publication, prior);
    if (c.outputs[0].name === 'correction') binding.outputs[0].path = ['observed', 'rain'];
    return binding;
  });
  expect(() => client.read('A', source, caller)).toThrow(refusal('invalid_proposal', 'correction'));
  expect(asked).toEqual(['amount', 'correction']);
});
// Throwaway: makes lost-checks compare this file.
const   badly = 1;
