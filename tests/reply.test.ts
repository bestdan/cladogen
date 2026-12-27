import { expect, it } from '@jest/globals';
import { amount } from '../dev_docs/research/experiments/weather/builders';
import { original } from '../dev_docs/research/experiments/weather/client/installed';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type FailureCode,
  type HeldReply,
  type HeldRequirement,
  offline,
  type Publication,
  ReadError,
  type Requirement,
  session,
} from '../src';
import { refusal } from './failure';

// The host makes these calls itself, and Cladogen reads the replies.

// The documents are written as a publisher would, so they go around the types.
type Loose = any;
const reference = { $ref: '#/components/schemas/Other' };
const parameters = [reference, { name: 'trace', in: 'header', required: true }];
const measure = { id: 'a14', version: '1' };

function fixture() {
  const schema: Loose = amount(
    'observed',
    'rain',
    'Precipitation amount',
    'Observed',
    measure,
  );
  const { observed } = schema.properties;
  const content: Loose = { 'application/json': { schema } };
  const post: Loose = {
    operationId: 'estimateRain',
    summary: 'Estimate precipitation',
    'x-identity': { id: 'a20', version: '1' },
    // Nothing about the inputs can be read, because the host deals with them.
    parameters,
    requestBody: reference,
    responses: { '200': { description: 'An estimate', content } },
  };
  const paths: Loose = { '/estimates': { parameters, post } };
  const doc = { openapi: '3.1.0', info: { title: 'A', version: 'v1' }, paths };
  const wanted: HeldRequirement = {
    operationId: 'estimateRain',
    outputs: structuredClone(requirement.outputs),
  };
  const reply: HeldReply & { body: Loose } = {
    contractVersion: 'v1',
    body: { observed: { rain: 13 } },
  };
  const client = session();
  const check = () => client.checkOutputs('A', doc, wanted);
  const read = () => client.readReply('A', doc, wanted, reply);

  // The same outputs behind a GET that Cladogen calls.
  const rain = structuredClone(original) as Loose;
  rain.info = doc.info;
  rain.paths['/stations/{code}/rain'].get.responses = post.responses;
  const source = offline(() => rain as Publication, () => reply.body);
  const ordinary = (reader = client) => {
    const { outputs, contexts } = wanted;
    return reader.read('A', source, { ...requirement, outputs, contexts });
  };
  return {
    doc,
    paths,
    post,
    content,
    schema,
    observed,
    rain: observed.properties.rain,
    wanted,
    reply,
    client,
    check,
    read,
    held: read,
    ordinary,
  };
}
type Fixture = ReturnType<typeof fixture>;

function caught(run: () => unknown) {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw Error('expected a refusal');
}

const methods: [string, (f: Fixture) => void][] = [
  ['post', () => {}],
  ['get', ({ paths, post }) => {
    paths['/estimates'] = { parameters, get: post };
  }],
  ['additional', ({ paths, post }) => {
    paths['/estimates'] = { additionalOperations: { ESTIMATE: post } };
  }],
];
it.each(methods)('reads the reply to a call the host made with a %s operation', (_, change) => {
  const f = fixture();
  change(f);
  expect(f.check()).toBeUndefined();
  expect(f.read()).toEqual({ amount: 13 });
  f.reply.body = { observed: { rain: null } };
  expect(f.read).toThrow(refusal('invalid_reply', 'invalid scalar'));
  f.rain.type = ['number', 'null'];
  expect(f.read()).toEqual({ amount: null });
  expect(f.client.counts).toMatchObject({ discoveries: 0, dispatches: 0 });
});

it('takes a scope from the operation’s own description', () => {
  const { post, rain, wanted, read } = fixture();
  delete rain['x-scope'];
  post.description = 'Gauge readings';
  expect(read).toThrow(refusal('incompatible_definition', 'scope'));
  wanted.contexts = { Observed: ['gauge readings'] };
  expect(read()).toEqual({ amount: 13 });
});

it('follows a field that was renamed and moved under the ID an earlier reply taught', () => {
  const f = fixture();
  expect(f.read()).toEqual({ amount: 13 });
  f.doc.info.version = f.reply.contractVersion = 'v2';
  f.schema.properties = amount('totals', 'depth', 'Accumulated', 'Observed', measure).properties;
  f.reply.body = { totals: { depth: 27 } };
  expect(f.read()).toEqual({ amount: 27 });
  expect(() => session().readReply('A', f.doc, f.wanted, f.reply)).toThrow(refusal('no_match'));
});

it('shares what outputs teach with the reads that Cladogen makes', () => {
  const held = fixture();
  held.read();
  held.rain.title = 'Reworded';
  expect(held.ordinary()).toEqual({ amount: 13 });

  const ordinary = fixture();
  ordinary.ordinary();
  ordinary.rain.title = 'Reworded';
  expect(ordinary.read()).toEqual({ amount: 13 });
});

const again = (f: Fixture, change: Partial<Requirement['outputs'][0]>) => {
  f.wanted.outputs.push({ ...f.wanted.outputs[0], name: 'again', ...change });
};
// A change, the refusal it leads to, and whether a good read comes first.
const refused: [string, FailureCode, boolean, (f: Fixture) => void][] = [
  ['a label nobody accepts', 'no_match', false, ({ rain }) => {
    rain.title = 'Reworded';
  }],
  ['two fields with the label', 'ambiguous_match', false, ({ observed, rain }) => {
    observed.properties.twin = { ...rain, 'x-identity': undefined };
  }],
  ['the label only on a list', 'incompatible_definition', false, ({ observed, rain }) => {
    const hours = { type: 'array', title: rain.title, 'x-scope': 'Observed' };
    observed.properties = { hours };
  }],
  ['one ID on two fields', 'invalid_publication', false, ({ observed, rain }) => {
    observed.properties.twin = { ...rain, title: 'Another' };
  }],
  ['another scope', 'incompatible_definition', false, ({ rain }) => {
    rain['x-scope'] = 'Forecast';
  }],
  ['another unit', 'incompatible_definition', false, ({ rain }) => {
    rain.description = 'Unit: in';
  }],
  ['another type', 'incompatible_definition', false, ({ rain }) => {
    rain.type = 'string';
  }],
  ['another meaning version', 'incompatible_definition', true, ({ rain }) => {
    rain['x-identity'] = { ...measure, version: '2' };
  }],
  ['a known ID under another meaning', 'invalid_publication', true, ({ rain, wanted }) => {
    wanted.outputs[0].label = rain.title = 'Snowfall';
  }],
  ['a reference where the output was', 'invalid_publication', false, ({ observed }) => {
    observed.properties.rain = reference;
  }],
  ['a reference around the reply', 'invalid_publication', false, ({ content }) => {
    content['application/json'].schema = reference;
  }],
  ['no JSON reply', 'incompatible_definition', false, ({ content }) => {
    delete content['application/json'];
  }],
  ['an unsafe field name', 'invalid_publication', false, ({ observed, rain }) => {
    observed.properties = { constructor: rain };
  }],
  ['no outputs wanted', 'invalid_request', false, ({ wanted }) => {
    wanted.outputs = [];
  }],
  ['a repeated output name', 'invalid_request', false, f => again(f, { name: 'amount' })],
  ['one measurement wanted twice', 'invalid_request', false, f => again(f, {})],
  ['a missing scope', 'invalid_request', false, f => {
    f.wanted.outputs[0].scope = undefined as never;
  }],
  ['an output that is text', 'invalid_request', false, ({ wanted }) => {
    wanted.outputs.unshift('amount' as never);
  }],
  ['a type that is never read', 'invalid_request', false, ({ wanted }) => {
    wanted.outputs[0].type = 'string';
  }],
];
it.each(refused)('refuses %s as %s, as an ordinary read does', (_, code, taught, change) => {
  const f = fixture();
  const reader = session();
  if (taught) {
    f.read();
    f.ordinary(reader);
    f.doc.info.version = f.reply.contractVersion = 'v2';
  }
  change(f);
  // An ordinary read discovers the new contract only after a refusal.
  if (taught) caught(() => f.ordinary(reader));
  expect(() => f.ordinary(reader)).toThrow(refusal(code));
  // The host learns of it before the call, and again if it calls anyway.
  for (const run of [f.check, f.read]) {
    const error = caught(run);
    expect(error).toEqual(refusal(code));
    expect(error).toMatchObject({ stage: 'validate', dispatched: false });
  }
});

it.each(
  [
    ['a missing field', {}, 'missing output'],
    ['text', { observed: { rain: '13' } }, 'invalid scalar'],
  ] as const,
)('withholds %s, and learns nothing from that reply', (_, body, reason) => {
  const { reply, rain, read } = fixture();
  reply.body = body;
  const error = caught(read);
  expect(error).toEqual(refusal('invalid_reply', reason));
  expect(error).toMatchObject({
    stage: 'reply',
    dispatched: false,
    target: { kind: 'output', name: 'amount' },
  });
  rain.title = 'Reworded';
  expect(read).toThrow(refusal('no_match'));
});

it('teaches nothing before the call', () => {
  const { rain, check, read } = fixture();
  check();
  rain.title = 'Reworded';
  expect(read).toThrow(refusal('no_match'));
});

it.each([undefined, 'v2'])(
  'withholds a reply that names contract version %s, until it is read against that version',
  contractVersion => {
    const { doc, rain, wanted, client } = fixture();
    let opened = 0;
    const reply = {
      contractVersion,
      get body() {
        opened++;
        return { observed: { rain: 13 } };
      },
    };
    const read = () => client.readReply('A', doc, wanted, reply);
    // A fault in the wrong contract says nothing about this reply.
    rain.title = 'Reworded';
    doc.info.title = 'B';
    const error = caught(read);
    expect(error).toEqual(refusal('stale_reply'));
    expect(error).toMatchObject({ stage: 'reply', dispatched: false });
    expect(opened).toBe(0);
    rain.title = 'Precipitation amount';
    doc.info = { title: 'A', version: 'v2' };
    if (contractVersion) expect(read()).toEqual({ amount: 13 });
    else expect(read).toThrow(refusal('stale_reply'));
  },
);

it('reads the same reply again without the output that a refusal named', () => {
  const f = fixture();
  again(f, { name: 'wind', label: 'Wind run', unit: 'km' });
  const error = caught(f.read) as ReadError;
  expect(error).toMatchObject({ code: 'no_match', target: { kind: 'output', name: 'wind' } });
  f.wanted.outputs = f.wanted.outputs.filter(({ name }) => name !== 'wind');
  expect(f.read()).toEqual({ amount: 13 });
});

it('follows an ID that another read taught between the check and the reply', () => {
  const { observed, rain, schema, wanted, reply, check, read } = fixture();
  delete rain['x-identity'];
  observed.properties.gauge = { ...rain, title: 'Gauge catch', 'x-identity': measure };
  const { outlook } = amount('outlook', 'rain', rain.title, 'Forecast', measure).properties;
  schema.properties.outlook = outlook;
  reply.body = { observed: { rain: 1, gauge: 2 }, outlook: { rain: 3 } };
  check();
  wanted.outputs[0].scope = 'Forecast';
  expect(read()).toEqual({ amount: 3 });
  // The label chose `rain` at the check. A known ID outranks a label.
  wanted.outputs[0].scope = 'Observed';
  expect(read()).toEqual({ amount: 2 });
});

const operations: [string, FailureCode, (f: Fixture) => void][] = [
  ['a document from another provider', 'invalid_publication', ({ doc }) => {
    doc.info.title = 'B';
  }],
  ['an operation ID nobody publishes', 'no_match', ({ wanted }) => {
    wanted.operationId = 'estimateSnow';
  }],
  ['one that may be behind a reference', 'invalid_publication', ({ paths, wanted }) => {
    paths['/moved'] = reference;
    wanted.operationId = 'estimateSnow';
  }],
  ['an operation beside a reference', 'invalid_publication', ({ paths, post }) => {
    paths['/estimates'] = { ...reference, post };
  }],
  ['an operation ID that two operations use', 'invalid_publication', ({ paths, post }) => {
    paths['/archive'] = { get: { operationId: post.operationId } };
  }],
  ['an identity that two operations share', 'invalid_publication', ({ paths, post }) => {
    paths['/archive'] = { get: { operationId: 'archive', 'x-identity': post['x-identity'] } };
  }],
  ['no operation ID on either side', 'invalid_request', ({ post, wanted }) => {
    delete post.operationId;
    delete (wanted as Loose).operationId;
  }],
];
it.each(operations)('refuses %s as %s', (_, code, change) => {
  const f = fixture();
  change(f);
  expect(f.check).toThrow(refusal(code));
  expect(f.read).toThrow(refusal(code));
});

it.each(['held', 'ordinary'] as const)(
  'refuses an operation whose meaning version changed since the %s read that taught it',
  first => {
    const f = fixture();
    // The host now calls the operation that the ordinary read uses.
    if (first === 'ordinary') f.post['x-identity'].id = 'a10';
    f[first]();
    f.post['x-identity'].version = '2';
    f.doc.info.version = f.reply.contractVersion = 'v2';
    const error = caught(f.check);
    expect(error).toEqual(refusal('incompatible_definition', 'meaning version'));
    expect(error).toMatchObject({ target: { kind: 'operation' } });
    expect(f.read).toThrow(refusal('incompatible_definition', 'meaning version'));
  },
);

it('does not tie an operation’s ID to the ID the host calls it by', () => {
  const f = fixture();
  f.read();
  f.post.operationId = f.wanted.operationId = 'computeRain';
  expect(f.read()).toEqual({ amount: 13 });
});
