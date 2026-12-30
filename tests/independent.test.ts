import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type Case,
  check,
  type Expectation,
  type Field,
  kind,
  manifestLine,
  mechanisms,
  packet,
  type Reply,
  type Result,
  type Step,
  type Variant,
} from '../dev_docs/research/experiments/independent/check';
import { observe, prepare, run, treeHash } from '../dev_docs/research/experiments/independent/run';
import * as library from '../src';
import { completeSet } from './independent-set';

const kit = 'dev_docs/research/experiments/independent/';
type Set = ReturnType<typeof completeSet>;
const text = (data: unknown) => JSON.stringify(data);
const pick = <T extends { id: string }>(items: T[], id: string) => items.find(i => i.id === id)!;
const whole = (s: Set, id: string) => pick(s.inputs.cases, id) as Case;
const variant = (s: Set, id: string) => pick(s.inputs.cases, id) as Variant;
function keyed(keys: Set['keys'], id: string, read: string, start = 'used') {
  return keys.expectations.find(e => e.case === id && e.start === start && e.read === read)!;
}
// Replaces a prediction, leaving nothing of the old one behind.
function predict(e: Expectation, result: Result) {
  const { case: id, start, read, evidence } = e;
  for (const field of Object.keys(e)) Reflect.deleteProperty(e, field);
  Object.assign(e, { case: id, start, read, evidence }, result);
}
const refusal = (code: string, stage: string, dispatched = false): Result => ({
  outcome: 'refuse',
  code,
  stage,
  target: null,
  dispatched,
});

it('checks and runs a complete exposed set covering every mechanism', () => {
  const { inputs, keys, second } = completeSet();
  const checked = check({ inputs: text(inputs), keys: text(keys), second: text(second) });
  expect(checked.problems).toEqual([]);
  const { summary } = run(library, checked);
  // The one disputed read has two faults, and its key names the one the runtime does not report.
  expect(summary).toEqual({ match: keys.expectations.length - 1, disputed: 1 });
});

// Three of these reads return a null that their publication never declared, which the rules then
// allowed. dev_docs/decisions/2026-12-24-read-ordinary-units-and-types.md now has them refused. A
// refused reply teaches no ID, so the fourth cannot follow a new label.
const superseded: Record<string, string> = {
  'weather-61 first': 'invalid_reply',
  'weather-61 after': 'no_match',
  'infra-30 repeat': 'invalid_reply',
  'infra-31 repeat': 'invalid_reply',
};
// These replies name a newer contract version, which the rules then always withheld. Now a reply is read if the
// new contract leads to the same request (dev_docs/decisions/2026-12-30-read-a-reply-after-the-contract-changed.md).
// Each path is where the new contract keeps the output. The last one follows an ID that its publisher reused.
const readSince: Record<string, string[]> = {
  ...Object.fromEntries(
    ['07', '08', '09', '10', '11', '12'].map(id => [`infra-${id} transition`, ['timing', 'delta']]),
  ),
  'infra-13 notice': ['peak'],
  ...Object.fromEntries(['16', '17', '18', '19'].map(id => [`infra-${id} swap`, ['gate']])),
  'infra-16 combined': ['counts', 'manual'],
  'infra-19 combined': ['counts', 'manual'],
  'science-14 r_drift': ['field', 'visibility'],
  'science-15 r_drift': ['field', 'visibility'],
  'science-16 r_drift': ['measured', 'no3'],
  'science-23 r_drift': ['lab', 'soc'],
  'science-39 r_drift': ['counts', 'cells'],
  'infra-23 transition': ['length'],
};
// The published files keep their recorded hashes, so they still use the names from before
// `contractVersion`.
const renamed = (source: string) =>
  source
    .replaceAll('"expectedRevision"', '"expectedContractVersion"')
    .replaceAll('"revision"', '"contractVersion"')
    .replaceAll('"revision-skip"', '"contract-version-skip"');
// These cases were published after their one independent run, so they only catch regressions now.
it.each([
  ['weather', { match: 326, disputed: 33, 'unnecessary refusal': 2 }],
  ['infra', { match: 125, 'unsupported acceptance': 14, 'unnecessary refusal': 2 }],
  ['science', { match: 139, 'unsupported acceptance': 5, disputed: 8 }],
])('still meets every published %s prediction', (domain, counts) => {
  const file = (name: string) =>
    renamed(readFileSync(
      `dev_docs/research/2026-12-22-independent-run/references/${domain}.${name}.json`,
      'utf8',
    ));
  const checked = check({ inputs: file('inputs'), keys: file('keys'), second: file('second') });
  expect(checked.problems).toEqual([]);
  const { reads, summary } = run(library, checked);
  expect(reads).toHaveLength(checked.keys.length);
  const named = (r: { case: string; read: string }) => r.case + ' ' + r.read;
  const since = reads.filter(r => r.verdict === 'unsupported acceptance');
  expect(since.map(named).sort())
    .toEqual(Object.keys(readSince).filter(read => read.startsWith(domain)).sort());
  for (const r of since) {
    const key = checked.keys.find(k => named(k) === named(r) && k.start === r.start);
    expect(key).toMatchObject({ code: 'stale_reply', stage: 'dispatch' });
    const { outputs } = r.observed as Extract<Result, { outcome: 'accept' }>;
    expect(Object.values(outputs).map(o => o.path)).toEqual([readSince[named(r)]]);
  }
  const differ = reads.filter(r =>
    r.verdict !== 'match' && r.verdict !== 'disputed' && r.verdict !== 'unsupported acceptance'
  );
  expect(differ).toEqual(differ.map(r => ({
    ...r,
    verdict: 'unnecessary refusal',
    observed: expect.objectContaining({ code: superseded[named(r)] }),
  })));
  // A read that newly differs in a field its key leaves open is no failure, but should be noticed.
  expect(summary).toEqual(counts);
});

it('gives authors a worked example that runs, and the coverage the checker enforces', () => {
  const rules = readFileSync(kit + packet, 'utf8');
  const blocks = Array.from(rules.matchAll(/^```json\n(.*?)^```$/gms), match => match[1]);
  const [inputs, keys] = blocks.slice(-2);
  const checked = check({ inputs, keys, second: keys });
  const uncovered = Object.keys(mechanisms).filter(name => name !== 'meaning-version');
  expect(checked.problems).toEqual(
    uncovered.map(name => name + ' has no undisputed pair of acceptance and refusal or miss'),
  );
  // Its disputed stages are the documentation's own gap, so only those may differ.
  const { reads } = run(library, checked);
  expect(reads.filter(r => r.fields.length)).toEqual([]);
  expect(reads).toHaveLength(8);
  const listed = Array.from(rules.matchAll(/^\| `([a-z-]+)` +\|/gm), match => match[1]);
  expect(listed).toEqual(Object.keys(mechanisms));
});

const uncovered = (name: string) =>
  name + ' has no undisputed pair of acceptance and refusal or miss';
const repeats = 'publication 1 reply repeats a value, so a value cannot identify its path';
const incomplete: [string, (s: Set) => void, string[]][] = [
  ['a read without an expectation in one start', ({ keys }) => {
    keys.expectations.shift();
  }, ['keys: weather-01 start 1 read 1 has no expectation']],
  ['an expectation given twice', ({ keys }) => {
    keys.expectations.push(keys.expectations[0]);
  }, ['keys: expectation 107 repeats an earlier one']],
  ['an expectation for no read', ({ keys }) => {
    keys.expectations.push({ ...keys.expectations[0], read: 'other' });
  }, ['keys: expectation 107 matches no read']],
  ['one of two outputs left out', ({ keys }) => {
    Reflect.deleteProperty(keyed(keys, 'weather-61', 'before'), 'outputs');
    Object.assign(keyed(keys, 'weather-61', 'before'), {
      outputs: { amount: { path: ['observed', 'rain'], value: 13 } },
    });
  }, ['keys: weather-61 start 1 read 1 must key exactly the outputs its requirement names']],
  ['no evidence', ({ keys }) => {
    Reflect.deleteProperty(keys.expectations[2], 'evidence');
  }, ['keys expectations 3 has no evidence']],
  ['a refusal without dispatched', ({ keys }) => {
    Reflect.deleteProperty(keys.expectations[0], 'dispatched');
  }, ['keys expectations 1 has no dispatched']],
  ['a stage that contradicts dispatched', ({ keys }) => {
    Object.assign(keys.expectations[0], { stage: 'decode' });
  }, ['keys: weather-01 start 1 read 1 has a stage that contradicts dispatched']],
  ['a target the requirement does not have', ({ keys }) => {
    Object.assign(keys.expectations[0], { target: { kind: 'input', name: 'amount' } });
  }, ['keys: weather-01 start 1 read 1 targets a name its requirement does not have']],
  ['a miss without a catalog', ({ keys }) => {
    predict(keys.expectations[0], { outcome: 'miss' });
  }, ['keys: weather-01 start 1 read 1 can only miss if it uses a catalog']],
  ['a value that is not at its path', ({ keys }) => {
    Object.assign(keyed(keys, 'weather-30', 'first'), {
      outputs: { amount: { path: ['observed', 'rain'], value: 99 } },
    });
  }, ['keys: weather-30 start 1 read 1 keys a value that the reply does not hold at that path']],
  ['a mechanism without a pair', s => {
    s.inputs.cases.pop();
    s.keys.expectations.pop();
  }, [uncovered('catalog')]],
  ['a mechanism whose only refusal is disputed', ({ keys }) => {
    keys.expectations.at(-1)!.disputed = { fields: ['outcome'], why: 'Open 16' };
  }, [uncovered('catalog')]],
  ['a pair without an acceptance', ({ keys }) => {
    predict(keyed(keys, 'weather-80', 'lookup', 'new'), { outcome: 'miss' });
  }, [
    'weather-81 and weather-80 must pair one acceptance with one refusal or miss',
    uncovered('catalog'),
  ]],
  ['a pair that varies other evidence than its mechanism', s => {
    variant(s, 'weather-04').mechanism = 'unit-conflict';
  }, ['weather-04 must vary unit to test unit-conflict', uncovered('scope-conflict')]],
  [
    'a catalog read of a provider it does not allow',
    s => {
      Object.assign(whole(s, 'weather-80').steps[0], { allowedProviders: ['A'] });
    },
    ['weather-80', 'weather-81'].map(id =>
      id + ' start 1 read 1 uses a catalog, so it must allow its provider'
    ),
  ],
  ['a change to a whole structure', s => {
    variant(s, 'weather-81').change = { op: 'set', at: ['steps'], value: [] };
  }, ['weather-81 change must replace one plain value, not a whole structure']],
  ['a change without an effect', s => {
    variant(s, 'weather-08').change.value = 'A';
  }, ['weather-08 change has no effect']],
  ['an insertion outside a list', s => {
    variant(s, 'weather-81').change = { op: 'insert', at: ['steps', 0, 'catalog', 9], value: 1 };
  }, ['weather-81 change must insert into a list']],
  ['a change to a place that does not exist', s => {
    variant(s, 'weather-81').change = { op: 'remove', at: ['steps', 0, 'catalog', 9] };
  }, ['weather-81 change removes nothing']],
  ['a case used as a variant of a variant', s => {
    variant(s, 'weather-42').variantOf = 'weather-41';
  }, ['weather-42 must be a variant of a full case']],
  ['an ID used by two cases', s => {
    whole(s, 'weather-30').id = 'weather-20';
  }, ['weather-20 is used twice', 'weather-31 must be a variant of a full case']],
  ['one contract version published twice', s => {
    const { publications } = whole(s, 'weather-80');
    publications.push(publications[0]);
  }, [
    'weather-80 publishes one contract version twice',
    'weather-81 publishes one contract version twice',
  ]],
  ['a published contract version that does not exist', s => {
    whole(s, 'weather-70').steps[1] = { act: 'publish', provider: 'A', contractVersion: 'v9' };
    s.inputs.cases = [whole(s, 'weather-70')];
  }, ['weather-70 step 5 publishes a contract version that is not in publications']],
  ['one read ID used in a start and after it', s => {
    const c = whole(s, 'weather-30');
    if (c.steps[0].act === 'read') c.steps[0].id = 'first';
  }, ['weather-30 repeats the ID of a read', 'weather-31 repeats the ID of a read']],
  ['a requirement that does not exist', s => {
    const c = whole(s, 'weather-80');
    if (c.steps[0].act === 'read') c.steps[0].requirement = 'other';
  }, [
    'weather-80 start 1 read 1 names no requirement',
    'weather-81 start 1 read 1 names no requirement',
  ]],
  ['two equal values in a reply', s => {
    whole(s, 'weather-30').publications[0].reply = { observed: { rain: 13 }, also: [13] };
  }, ['weather-30 ' + repeats, 'weather-31 ' + repeats]],
  ['a reply without a declared field', s => {
    whole(s, 'weather-80').publications[0].reply = { observed: {} };
  }, [
    'weather-80 publication 1 reply lacks a field its document declares',
    'weather-81 publication 1 reply lacks a field its document declares',
  ]],
  ['a read before its provider publishes', s => {
    whole(s, 'weather-80').starts[0].steps = [];
  }, [
    'weather-80 start 1 read 1 comes before its provider publishes',
    'weather-81 start 1 read 1 comes before its provider publishes',
  ]],
  ['a read without one of its input values', s => {
    const [lookup] = whole(s, 'weather-80').steps;
    if (lookup.act === 'read') Reflect.deleteProperty(lookup.inputs, 'end');
  }, [
    'weather-80 start 1 read 1 must give a value for exactly the inputs its requirement names',
    'weather-81 start 1 read 1 must give a value for exactly the inputs its requirement names',
  ]],
  ['a catalog read that expects drift', s => {
    const [lookup] = whole(s, 'weather-80').steps;
    if (lookup.act === 'read') lookup.reply = { contractVersion: 'r3' };
  }, [
    'weather-80 start 1 read 1 uses a catalog, so its reply may only replace the body',
    'weather-81 start 1 read 1 uses a catalog, so its reply may only replace the body',
  ]],
  ['a misspelled property', s => {
    Object.assign(whole(s, 'weather-40').requirements.rain, { alias: ['Rainfall'] });
  }, ['weather-40 requirements 1 property 5 is not part of the format']],
  ['an ID that describes its case', s => {
    whole(s, 'weather-01').id = 'rain-moves';
  }, ['inputs cases 1 id must be a word and a number, such as weather-01']],
];
it.each(incomplete)('reports %s without quoting the case', (_, damage, problems) => {
  const s = completeSet();
  damage(s);
  const found = check({ inputs: text(s.inputs), keys: text(s.keys) }).problems;
  expect(found).toEqual(problems);
  expect(found.join()).not.toMatch(/rain|observed|precipitation|drifted|S17|a14/i);
});

it('does not mistake a field or role for the evidence it is named after', () => {
  expect(kind(['document', 'schema', 'properties', 'title'])).toBe('other');
  expect(kind(['steps', 0, 'inputs', 'scope'])).toBe('input');
});

it('reports a file that does not parse without quoting it', () => {
  const { keys } = completeSet();
  expect(check({ inputs: '{"rain": S17}', keys: text(keys) }).problems).toEqual([
    'inputs is not valid JSON',
  ]);
});

const dispute = (...fields: Field[]) => ({ fields, why: 'Open 1' });
const disagreements: [string, (s: Set) => void, string[]][] = [
  ['a missing expectation', ({ second }) => {
    second.expectations.shift();
  }, ['second keys: weather-01 start 1 read 1 has no expectation']],
  ['another code and stage', ({ second }) => {
    Object.assign(second.expectations[0], { code: 'ambiguous_match', stage: 'validate' });
  }, ['weather-01 start 1 read 1: the keys disagree on code, stage']],
  ['another field in the reply', ({ second }) => {
    Object.assign(keyed(second, 'weather-60', 'after'), {
      outputs: { amount: { path: ['observed', 'twin'], value: 32 } },
    });
  }, ['weather-60 start 1 read 3: the keys disagree on path, value']],
  ['another outcome', ({ second }) => {
    predict(keyed(second, 'weather-30', 'first'), refusal('no_match', 'propose'));
  }, ['weather-30 start 1 read 1: the keys disagree on outcome']],
  ['a dispute in one file only', ({ second }) => {
    second.expectations[0].disputed = dispute('stage');
  }, ['weather-01 start 1 read 1: the keys disagree on what is disputed']],
  ['nothing beyond a field both dispute', ({ keys, second }) => {
    keys.expectations[0].disputed = second.expectations[0].disputed = dispute('stage');
    Object.assign(second.expectations[0], { stage: 'validate', evidence: 'Another reason' });
  }, []],
];
it.each(disagreements)('compares two key files that differ in %s', (_, change, problems) => {
  const s = completeSet();
  change(s);
  expect(check({ inputs: text(s.inputs), keys: text(s.keys), second: text(s.second) }).problems)
    .toEqual(problems);
});

// Runs one case against its key after one prediction is changed or the runtime is replaced.
function judge(
  [id, read, start]: [id: string, read: string, start?: string],
  change: (e: Expectation) => void,
  runtime = library,
) {
  const { inputs, keys } = completeSet();
  const checked = check({ inputs: text(inputs), keys: text(keys) });
  change(keyed({ expectations: checked.keys }, id, read, start));
  const cases = new Map([[id, checked.cases.get(id)!]]);
  return run(runtime, { ...checked, cases }).reads;
}
const accepted = (path: string[], value: number, station = 'S17') => ({
  request: {
    method: 'GET',
    path: `/stations/${station}/rain`,
    query: { from: '2030-05-10T08:00:00Z', until: '2030-05-10T09:00:00Z' },
    provider: 'A',
    expectedContractVersion: 'v1',
  },
  outputs: { amount: { path, value } },
});
const right = accepted(['observed', 'rain'], 13);
const verdicts: [string, string[], [string, string], (e: Expectation) => void][] = [
  ['wrong acceptance', ['request'], ['weather-30', 'second'], e => {
    Object.assign(e, accepted(['observed', 'rain'], 13, 'S19'));
  }],
  ['wrong acceptance', ['path', 'value'], ['weather-60', 'after'], e => {
    Object.assign(e, { outputs: { amount: { path: ['observed', 'twin'], value: 32 } } });
  }],
  ['unsupported acceptance', ['outcome'], ['weather-60', 'after'], e => {
    predict(e, refusal('ambiguous_match', 'validate'));
  }],
  ['unnecessary refusal', ['outcome'], ['weather-03', 'after'], e => {
    predict(e, { outcome: 'accept', ...right });
  }],
  ['wrong reason', ['code'], ['weather-03', 'after'], e => {
    Object.assign(e, { code: 'ambiguous_match' });
  }],
  ['wrong reason', ['code', 'stage', 'dispatched'], ['weather-08', 'after'], e => {
    predict(e, refusal('stale_reply', 'dispatch', true));
  }],
  ['dispatched refusal', ['code', 'stage', 'dispatched'], ['weather-01', 'drifted'], e => {
    predict(e, refusal('permission_denied', 'request'));
  }],
  ['disputed', [], ['weather-03', 'after'], e => {
    Object.assign(e, { stage: 'validate', disputed: dispute('stage') });
  }],
  ['wrong reason', ['code'], ['weather-03', 'after'], e => {
    Object.assign(e, { code: 'x', stage: 'validate', disputed: dispute('stage') });
  }],
];
it.each(verdicts)('classifies %s by %j in %j', (verdict, fields, place, change) => {
  const reads = judge(place, change);
  expect(reads.find(r => r.start === 'used' && r.read === place[1])).toMatchObject({
    verdict,
    fields,
  });
});

it('inserts one element and leaves the full case as it was', () => {
  const s = completeSet();
  const [lookup] = whole(s, 'weather-80').steps;
  const value = { ...(lookup.act === 'read' && lookup.catalog![0]), alias: 'Rainfall by hour' };
  variant(s, 'weather-81').change = {
    op: 'insert',
    at: ['steps', 0, 'catalog', 1],
    value,
  };
  const { cases } = check({ inputs: text(s.inputs), keys: text(s.keys) });
  const aliases = (id: string) =>
    cases.get(id)!.steps.flatMap(s => s.act === 'read' ? s.catalog!.map(f => f.alias) : []);
  const [first, ...others] = aliases('weather-80');
  expect(aliases('weather-81')).toEqual([first, 'Rainfall by hour', ...others]);
  expect(others).toHaveLength(4);
});

it.each<[string, Reply, Result]>([
  [
    'a reply without a contract version',
    { contractVersion: null },
    refusal('stale_reply', 'dispatch', true),
  ],
  ['another contract version', { contractVersion: 'v2' }, refusal('stale_reply', 'dispatch', true)],
  ['a dispatch fault', { fault: 'dispatch' }, refusal('provider_failed', 'dispatch', true)],
  [
    'another body',
    { body: { observed: { rain: 5 } } },
    { outcome: 'accept', ...accepted(['observed', 'rain'], 5) },
  ],
])('makes the provider give %s for one read only', (_, reply, expected) => {
  const s = completeSet();
  const c = whole(s, 'weather-30');
  c.starts[0].steps.push({ ...c.starts[0].steps[1], id: 'changed', reply } as Step);
  const seen = observe(library, c, 'used');
  expect(seen.get('changed')).toEqual(expected);
  expect(seen.get('second')).toMatchObject({ outcome: 'accept' });
});

it('marks what follows a mismatch in the same session as no separate evidence', () => {
  const reads = judge(['weather-01', 'drifted'], e => Object.assign(e, { code: 'no_match' }));
  expect(reads.map(r => [r.start, r.read, r.afterMismatch])).toEqual([
    ['new', 'after', false],
    ['used', 'before', false],
    ['used', 'drifted', false],
    ['used', 'after', true],
  ]);
});

const drift: [string, string] = ['weather-01', 'drifted'];
it.each<[string, boolean, [string, string], (e: Expectation) => void]>([
  ['target', false, drift, e => {
    Object.assign(e, { target: { kind: 'operation' }, disputed: dispute('target') });
  }],
  ['stage before dispatch', false, ['weather-41', 'first'], e => {
    Object.assign(e, { stage: 'validate', disputed: dispute('stage') });
  }],
  ['stage after dispatch', true, drift, e => {
    Object.assign(e, { stage: 'refresh', disputed: dispute('stage') });
  }],
  ['code', true, drift, e => {
    Object.assign(e, { code: 'no_match', disputed: dispute('code') });
  }],
  ['acceptance that went as predicted', false, ['weather-01', 'before'], e => {
    e.disputed = dispute('outcome');
  }],
  ['outcome', true, drift, e => {
    predict(e, { outcome: 'accept', ...right });
    e.disputed = dispute('outcome');
  }],
])('after a disputed %s, sets afterMismatch to %s on the next read', (
  _,
  marked,
  place,
  change,
) => {
  const reads = judge(place, change).filter(r => r.start === 'used');
  const at = reads.findIndex(r => r.read === place[1]);
  expect(reads[at]).toMatchObject({ verdict: 'disputed', afterMismatch: false });
  expect(reads[at + 1]).toMatchObject({ verdict: 'match', afterMismatch: marked });
});

// A runtime that reads correctly, then does something else.
type Client = ReturnType<typeof library.session>;
function altered(finish: (again: () => unknown) => Record<string, number>) {
  return {
    ...library,
    session: () => {
      const client = library.session();
      const read: Client['read'] = (...args) => {
        client.read(...args);
        return finish(() => client.read(...args));
      };
      return { ...client, read };
    },
  };
}
it('treats a second request for one read as a wrong request', () => {
  const [first] = judge(
    ['weather-30', 'first'],
    () => {},
    altered(again => {
      again();
      return { amount: 13 };
    }),
  );
  expect(first).toMatchObject({ verdict: 'wrong acceptance', fields: ['request'] });
});

it('finds the field a wrong value came from, or that the reply never held it', () => {
  const after = (runtime: typeof library) =>
    judge(['weather-60', 'after'], () => {}, runtime).find(r => r.read === 'after');
  expect(after(altered(() => ({ amount: 32 })))).toMatchObject({
    verdict: 'wrong acceptance',
    observed: { outputs: { amount: { path: ['observed', 'twin'], value: 32 } } },
  });
  expect(after(altered(() => ({ amount: 13 })))).toMatchObject({
    verdict: 'wrong acceptance',
    observed: { outputs: { amount: { path: [], value: 13 } } },
  });
});

it('believes the provider, not the error, about whether a request was sent', () => {
  const runtime = altered(() => {
    throw new library.ReadError('no_match', 'validate', 'claims no request');
  });
  const [first] = judge(['weather-30', 'first'], e => {
    predict(e, refusal('no_match', 'validate'));
  }, runtime);
  expect(first).toMatchObject({ verdict: 'dispatched refusal', fields: ['dispatched'] });
});

it('keeps an unexpected exception apart from a refusal', () => {
  const runtime = altered(() => {
    throw new TypeError('bug');
  });
  const [first] = judge(['weather-30', 'first'], () => {}, runtime);
  expect(first).toMatchObject({ verdict: 'unexpected exception', observed: { name: 'TypeError' } });
});

let temp: string;
beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'cladogen-independent-'));
});
afterAll(() => rmSync(temp, { recursive: true, force: true }));

// `git write-tree` over the same four files. The names make Git's sorting rule for folders matter.
const written = 'f442e5fc8ca204923767b0bce20c80a74c51c8ad';
function sources(name: string) {
  const dir = join(temp, name);
  mkdirSync(join(dir, 'b'), { recursive: true });
  const files = { 'a.ts': 'a\n', 'b-x.ts': 'x\n', 'b/c.ts': 'c\n', 'run.sh': 'run\n' };
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  chmodSync(join(dir, 'run.sh'), 0o755);
  return dir;
}
function frozenSet() {
  const files = Object.entries(completeSet()).map(([name, data]) => ({
    path: `/anywhere/${name}.json`,
    content: Buffer.from(text(data)),
  }));
  files.push({ path: kit + packet, content: readFileSync(kit + packet) });
  return { files, manifest: files.map(f => manifestLine(f.path, f.content)).join('\n') + '\n' };
}

it('writes manifest lines that sha256sum can check', () => {
  expect(manifestLine('/some/where/keys.json', Buffer.from('abc'))).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  keys.json',
  );
});

it('prepares an unchanged set against the frozen source only', () => {
  const src = sources('src');
  const { files, manifest } = frozenSet();
  expect(treeHash(src)).toBe(written);
  expect(prepare(files, manifest, src, written).reasons).toEqual([]);
  appendFileSync(join(src, 'b/c.ts'), ' ');
  expect(prepare(files, manifest, src, written).reasons).toEqual(['src is not the frozen tree']);
  const added = sources('added');
  writeFileSync(join(added, 'new.ts'), '');
  expect(prepare(files, manifest, added, written).reasons).toEqual(['src is not the frozen tree']);
});

it('refuses a changed file, missing second keys and a set with problems', () => {
  const src = sources('unchanged');
  const { files, manifest } = frozenSet();
  // A trailing space changes no case, so only the manifest can notice it.
  ['inputs', 'keys', 'second keys', 'packet rules'].forEach((name, i) => {
    const changed = files.map((f, j) =>
      i === j ? { ...f, content: Buffer.concat([f.content, Buffer.from(' ')]) } : f
    );
    expect(prepare(changed, manifest, src, written).reasons).toEqual([
      name + ' differ from the manifest',
    ]);
  });
  expect(prepare(files.slice(0, 2), manifest, src, written).reasons).toEqual([
    'the second keys are missing',
  ]);
  const { inputs, keys, second } = completeSet();
  keys.expectations.pop();
  const lacking = [inputs, keys, second].map((data, i) => ({
    path: files[i].path,
    content: Buffer.from(text(data)),
  }));
  const signed = lacking.map(f => manifestLine(f.path, f.content)).join('\n');
  expect(prepare(lacking, signed, src, written).reasons).toEqual(['the checker reports problems']);
});

it('runs both commands from the source files', () => {
  const { files, manifest } = frozenSet();
  const paths = files.slice(0, 3).map(({ path, content }) => {
    const file = join(temp, path.split('/').at(-1)!);
    writeFileSync(file, content);
    return file;
  });
  const node = (script: string, ...args: string[]) =>
    spawnSync(process.execPath, ['--no-warnings', kit + script, ...args], { encoding: 'utf8' });
  expect(node('check.ts', ...paths)).toMatchObject({ status: 0, stdout: manifest });
  // One reader's file given twice would agree with itself.
  expect(node('check.ts', ...paths.slice(0, 2), paths[1])).toMatchObject({ status: 2, stdout: '' });
  // An empty manifest stops the run whatever src holds, so this survives later changes to it.
  const empty = join(temp, 'empty.sha256');
  writeFileSync(empty, '');
  const refused = node('run.ts', ...paths, empty);
  expect(refused).toMatchObject({ status: 2, stdout: '' });
  expect(refused.stderr).toContain('inputs differ from the manifest');
  expect(refused.stderr).toContain('packet rules differ from the manifest');
});
