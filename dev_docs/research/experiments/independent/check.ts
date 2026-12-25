// Checks one author's cases and keys without running anything or printing what they contain.
//   node --no-warnings dev_docs/research/experiments/independent/check.ts <inputs> <keys> [second keys]
// Problems go to stderr. With both key files and no problems, a SHA-256 manifest goes to stdout.
// It knows the case format and never loads the library, so it cannot leak behaviour into a key.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Alias, Binding, Capability, Publication } from '../../../../src';

export type Reply = {
  body?: unknown;
  contractVersion?: string | null;
  fault?: 'discover' | 'dispatch';
};
export type Read = {
  act: 'read';
  id: string;
  provider: string;
  requirement: string;
  allowedProviders: string[];
  inputs: Record<string, string>;
  reply?: Reply;
  catalog?: Alias[];
};
export type Step = { act: 'publish'; provider: string; contractVersion: string } | Read;
export type Published = { document: Publication; reply: unknown };
export type Case = {
  id: string;
  shows: string;
  publications: Published[];
  requirements: Record<string, Capability>;
  starts: { name: string; installed?: Binding; steps: Step[] }[];
  steps: Step[];
};
type Key = string | number;
export type Change = { op: 'set' | 'insert' | 'remove'; at: Key[]; value?: unknown };
export type Variant = {
  id: string;
  variantOf: string;
  mechanism: string;
  varies: string;
  tests: { start: string; read: string };
  change: Change;
};
export type Inputs = { domain: string; cases: (Case | Variant)[] };

const fields = [
  'outcome',
  'request',
  'path',
  'value',
  'code',
  'stage',
  'target',
  'dispatched',
] as const;
export type Field = typeof fields[number];
type Target = { kind: 'operation' } | { kind: 'input' | 'output'; name: string };
export type Result =
  | {
    outcome: 'accept';
    request: {
      method: string;
      path: string;
      query: Record<string, string>;
      provider: string;
      expectedContractVersion: string;
    };
    outputs: Record<string, { path: string[]; value: number | null }>;
  }
  | {
    outcome: 'refuse';
    code: string;
    stage: string;
    target: Target | null;
    dispatched: boolean;
  }
  // Only a catalog read can miss. The lookup returns null, which is not a refusal with a code.
  | { outcome: 'miss' };
export type Expectation = Result & {
  case: string;
  start: string;
  read: string;
  evidence: string;
  disputed?: { fields: Field[]; why: string };
};
export type Keys = { expectations: Expectation[] };

// Each mechanism the live documentation claims, and the pieces of evidence a pair may vary to test
// it. No list means any single piece. authoring-packet.md says what each one is and where it is
// documented.
export const mechanisms: Record<string, Kind[] | undefined> = {
  'contract-version-skip': undefined,
  'second-provider': undefined,
  'return-to-provider': undefined,
  'changed-second-provider': undefined,
  'moved-field': ['id'],
  'caller-alias': ['label'],
  'alias-withdrawal': ['label', 'requirement'],
  'scope-conflict': ['scope'],
  'unit-conflict': ['unit'],
  'format-conflict': ['format'],
  'meaning-version': ['version'],
  'reused-id': ['id'],
  'label-tie': ['label', 'id'],
  'known-id-tie': undefined,
  'new-sibling': undefined,
  'missing-ids': ['id', 'label'],
  'catalog': ['catalog'],
  'permission-withdrawal': ['permission'],
  'failed-decode': ['reply'],
  'stale-reply': ['reply', 'step'],
  'changed-input': undefined,
  'installed-mapping': ['installed'],
  'failed-rediscovery': ['reply'],
};
type Kind =
  | 'label'
  | 'id'
  | 'version'
  | 'scope'
  | 'unit'
  | 'format'
  | 'catalog'
  | 'installed'
  | 'permission'
  | 'input'
  | 'reply'
  | 'requirement'
  | 'step'
  | 'other';

// Which piece of evidence sits at a location. Names chosen by a publisher or caller are dropped
// first, so a field called "title" is not mistaken for a label.
export function kind(at: Key[]): Kind {
  const named = ['paths', 'properties', 'requirements', 'inputs'];
  const fixed = at.filter((_, i) => !named.includes(String(at[i - 1])));
  const last = fixed.at(-1);
  const within = (...keys: Key[]) => keys.some(key => fixed.includes(key));
  if (within('catalog')) return 'catalog';
  if (within('installed')) return 'installed';
  if (within('reply')) return 'reply';
  if (within('allowedProviders')) return 'permission';
  if (within('x-identity')) return last === 'version' ? 'version' : 'id';
  if (within('contexts', 'x-scope', 'scope')) return 'scope';
  if (last === 'unit' || (last === 'description' && within('properties'))) return 'unit';
  if (last === 'format') return 'format';
  if (
    within('title', 'summary', 'label', 'aliases', 'operationAliases')
    || (last === 'description' && within('parameters'))
  ) return 'label';
  if (last === 'requirement') return 'requirement';
  if (at[0] === 'steps' || at[0] === 'starts') return last === 'inputs' ? 'input' : 'step';
  return 'other';
}

// Structure. Every message names a position and a fixed word of the format, never an author's own
// name or value, so the person running the check learns nothing about the cases.
type Report = (problem: string) => void;
type Check = (value: unknown, at: string, report: Report) => void;
type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (value: unknown, key: Key): value is Json =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, key);

const must = (test: (value: unknown) => boolean, need: string): Check => (value, at, report) => {
  if (!test(value)) report(`${at} must be ${need}`);
};
const text = must(v => typeof v === 'string' && v.trim() !== '', 'a non-empty string');
const anyText = must(v => typeof v === 'string', 'a string');
const json: Check = () => {};
const oneOf = (...allowed: unknown[]) =>
  must(v => allowed.includes(v), 'one of ' + allowed.map(a => JSON.stringify(a)).join(', '));
const list = (item: Check, least = 0): Check => (value, at, report) => {
  if (!Array.isArray(value) || value.length < least) {
    return report(`${at} must be a list of at least ${least}`);
  }
  value.forEach((v, i) => item(v, `${at} ${i + 1}`, report));
};
// An object whose keys are the author's own names. They are reported by position.
const named = (item: Check, least = 0): Check => (value, at, report) => {
  if (!isObject(value) || Object.keys(value).length < least) {
    return report(`${at} must be an object with at least ${least} entries`);
  }
  Object.values(value).forEach((v, i) => item(v, `${at} ${i + 1}`, report));
};
const shape =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (value, at, report) => {
    if (!isObject(value)) return report(`${at} must be an object`);
    for (const [key, check] of Object.entries(required)) {
      if (own(value, key)) check(value[key], `${at} ${key}`, report);
      else report(`${at} has no ${key}`);
    }
    for (const [key, check] of Object.entries(optional)) {
      if (own(value, key)) check(value[key], `${at} ${key}`, report);
    }
    Object.keys(value).forEach((key, i) => {
      if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key)) {
        report(`${at} property ${i + 1} is not part of the format`);
      }
    });
  };

const identity = shape({ id: text, version: text });
const leaf = shape(
  { type: oneOf('number'), title: text, description: text },
  { 'x-identity': identity, 'x-scope': text },
);
const tree: Check = (value, at, report) =>
  isObject(value) && value.type === 'object'
    ? shape({ type: json, properties: named(tree, 1) })(value, at, report)
    : leaf(value, at, report);
const responseSchema: Check = (value, at, report) => {
  if (!isObject(value) || value.type !== 'object') report(`${at} must have type "object"`);
  else tree(value, at, report);
};
const operation = shape(
  {
    operationId: text,
    summary: text,
    parameters: list(shape(
      {
        name: text,
        in: oneOf('path', 'query'),
        description: text,
        required: oneOf(true),
        schema: shape({ type: oneOf('string') }, { format: text }),
      },
      { 'x-identity': identity },
    )),
    responses: shape({
      '200': shape({
        description: text,
        content: shape({ 'application/json': shape({ schema: responseSchema }) }),
      }),
    }),
  },
  { description: text, 'x-identity': identity },
);
const publication = shape({
  openapi: oneOf('3.1.0'),
  info: shape({ title: text, version: text }),
  paths: named(shape({ get: operation }), 1),
});
const label = { label: text };
const aliases = { aliases: list(text) };
const requirement = shape(
  {
    operation: text,
    inputs: named(shape({ ...label, type: text }, { ...aliases, format: text })),
    mediaType: text,
    outputs: list(shape({ ...label, name: text, scope: text, type: text, unit: text }, aliases), 1),
  },
  { contexts: named(list(text)), operationAliases: list(text) },
);
const binding = shape({
  provider: text,
  contractVersion: text,
  operationId: text,
  inputs: named(shape({ name: text, in: text })),
  outputs: list(shape({ name: text, scope: text, path: list(text, 1) }), 1),
});
const alias = shape(
  {
    provider: text,
    contractVersion: text,
    operationId: text,
    kind: oneOf('operation', 'input', 'output'),
    id: text,
    version: text,
    alias: text,
  },
  { scope: text },
);
const read = shape(
  {
    act: json,
    id: text,
    provider: text,
    requirement: text,
    allowedProviders: list(text),
    inputs: named(anyText),
  },
  {
    reply: shape(
      {},
      {
        body: json,
        contractVersion: must(v => v === null || typeof v === 'string', 'a string or null'),
        fault: oneOf('discover', 'dispatch'),
      },
    ),
    catalog: list(alias),
  },
);
const step: Check = (value, at, report) => {
  const act = isObject(value) ? value.act : undefined;
  if (act === 'read') read(value, at, report);
  else if (act === 'publish') {
    shape({ act: json, provider: text, contractVersion: text })(value, at, report);
  } else report(`${at} act must be "publish" or "read"`);
};
const fullCase = shape({
  id: text,
  shows: text,
  publications: list(shape({ document: publication, reply: json }), 1),
  requirements: named(requirement, 1),
  starts: list(shape({ name: text, steps: list(step) }, { installed: binding }), 1),
  steps: list(step, 1),
});
const variant = shape({
  id: text,
  variantOf: text,
  mechanism: must(v => typeof v === 'string' && Object.hasOwn(mechanisms, v), 'a listed mechanism'),
  varies: text,
  tests: shape({ start: text, read: text }),
  change: shape(
    {
      op: oneOf('set', 'insert', 'remove'),
      at: list(must(v => typeof v === 'string' || Number.isInteger(v), 'a name or an index'), 1),
    },
    { value: json },
  ),
});

const codes = [
  'permission_denied',
  'invalid_request',
  'invalid_publication',
  'no_match',
  'ambiguous_match',
  'incompatible_definition',
  'invalid_proposal',
  'stale_binding',
  'stale_reply',
  'invalid_reply',
  'provider_failed',
];
const stages = ['request', 'discover', 'propose', 'validate', 'dispatch', 'refresh', 'decode'];
const common = {
  outcome: json,
  case: text,
  start: text,
  read: text,
  evidence: text,
};
const disputed = { disputed: shape({ fields: list(oneOf(...fields), 1), why: text }) };
const outcomes: Record<string, Check> = {
  accept: shape(
    {
      ...common,
      request: shape({
        method: text,
        path: text,
        query: named(anyText),
        provider: text,
        expectedContractVersion: text,
      }),
      outputs: named(
        shape({
          path: list(text, 1),
          value: must(v => v === null || Number.isFinite(v), 'a number or null'),
        }),
        1,
      ),
    },
    disputed,
  ),
  refuse: shape(
    {
      ...common,
      code: oneOf(...codes),
      stage: oneOf(...stages),
      target: (value, at, report) => {
        if (value === null) return;
        const operates = isObject(value) && value.kind === 'operation';
        shape(operates ? { kind: json } : { kind: oneOf('input', 'output'), name: text })(
          value,
          at,
          report,
        );
      },
      dispatched: oneOf(true, false),
    },
    disputed,
  ),
  miss: shape(common, disputed),
};
const expectation: Check = (value, at, report) => {
  const outcome = isObject(value) ? value.outcome : undefined;
  if (typeof outcome === 'string' && Object.hasOwn(outcomes, outcome)) {
    outcomes[outcome](value, at, report);
  } else report(`${at} outcome must be "accept", "refuse" or "miss"`);
};

// The parser's own message quotes the file, so replace it.
function parse(source: string, name: string, report: Report): unknown {
  try {
    return JSON.parse(source);
  } catch {
    report(`${name} is not valid JSON`);
  }
}

// Every value in a reply with its path. Lists are walked too, so nothing in them is overlooked.
export function leaves(body: unknown, path: string[] = []): { path: string[]; value: unknown }[] {
  return typeof body === 'object' && body !== null
    ? Object.entries(body).flatMap(([key, value]) => leaves(value, [...path, key]))
    : [{ path, value: body }];
}
function has(body: unknown, path: string[]) {
  return leaves(body).some(found => isDeepStrictEqual(found.path, path));
}
function measures(schema: unknown, path: string[] = []): string[][] {
  return isObject(schema) && isObject(schema.properties)
    ? Object.entries(schema.properties).flatMap(([key, node]) => measures(node, [...path, key]))
    : [path];
}

// Makes one change to a copy. A change that touches more than one piece of evidence is refused, so
// two cases in a pair differ in one place by construction.
function vary(base: Case, { op, at, value }: Change): Case | string {
  const copy = structuredClone(base);
  let parent: unknown = copy;
  for (const key of at.slice(0, -1)) {
    if (!own(parent, key)) return 'change points at nothing';
    parent = parent[key];
  }
  const key = at.at(-1)!;
  if (op === 'insert') {
    const place = Number(key);
    if (!Array.isArray(parent) || !(place >= 0 && place <= parent.length)) {
      return 'change must insert into a list';
    }
    parent.splice(place, 0, value);
  } else if (op === 'remove') {
    if (!own(parent, key)) return 'change removes nothing';
    if (Array.isArray(parent)) parent.splice(Number(key), 1);
    else delete parent[key];
  } else {
    if (Array.isArray(parent) ? !own(parent, key) : !isObject(parent)) {
      return 'change points at nothing';
    }
    const target = parent as Json;
    const scalar = (v: unknown) => typeof v !== 'object' || v === null;
    if (own(target, key) && !(scalar(target[key]) && scalar(value))) {
      return 'change must replace one plain value, not a whole structure';
    }
    if (own(target, key) && target[key] === value) return 'change has no effect';
    target[key] = value;
  }
  return copy;
}

// Each read of one starting state, in order, with what every provider then publishes.
export function timeline(c: Case, start: string): { read: Read; live: Map<string, Published> }[] {
  const live = new Map<string, Published>();
  return [...c.starts.find(s => s.name === start)!.steps, ...c.steps].flatMap(step => {
    if (step.act === 'read') return [{ read: step, live: new Map(live) }];
    const next = c.publications.find(({ document: { info } }) =>
      info.title === step.provider && info.version === step.contractVersion
    );
    if (next) live.set(step.provider, next);
    return [];
  });
}
export function body(read: Read, live: Map<string, Published>) {
  return read.reply && Object.hasOwn(read.reply, 'body')
    ? read.reply.body
    : live.get(read.provider)?.reply;
}

function checkCase(c: Case, report: Report) {
  const repeated = (items: string[]) => new Set(items).size !== items.length;
  if (repeated(c.publications.map(p => JSON.stringify(p.document.info)))) {
    report('publishes one contract version twice');
  }
  if (repeated(c.starts.map(s => s.name))) report('repeats the name of a start');
  const steps = [...c.starts.flatMap(s => s.steps), ...c.steps];
  const reads = steps.filter(s => s.act === 'read');
  if (repeated(reads.map(r => r.id))) report('repeats the ID of a read');
  for (const s of steps) {
    if (
      s.act === 'publish'
      && !c.publications.some(({ document: { info } }) =>
        info.title === s.provider && info.version === s.contractVersion
      )
    ) {
      report(
        `step ${steps.indexOf(s) + 1} publishes a contract version that is not in publications`,
      );
    }
  }

  const distinct = (reply: unknown, at: string) => {
    if (repeated(leaves(reply).map(l => JSON.stringify(l.value)))) {
      report(`${at} repeats a value, so a value cannot identify its path`);
    }
  };
  c.publications.forEach(({ document, reply }, i) => {
    const at = `publication ${i + 1} reply`;
    distinct(reply, at);
    for (const { get } of Object.values(document.paths)) {
      if (
        measures(get.responses['200'].content['application/json'].schema)
          .some(path => !has(reply, path))
      ) report(`${at} lacks a field its document declares`);
    }
  });
  c.starts.forEach(({ name }, i) => {
    timeline(c, name).forEach(({ read, live }, j) => {
      const at = `start ${i + 1} read ${j + 1}`;
      if (!live.has(read.provider)) report(`${at} comes before its provider publishes`);
      distinct(read.reply?.body, `${at} reply`);
      if (read.catalog && (read.reply?.fault || read.reply?.contractVersion !== undefined)) {
        report(`${at} uses a catalog, so its reply may only replace the body`);
      }
      // Permission is a session's check, and a catalog read has no session.
      if (read.catalog && !read.allowedProviders.includes(read.provider)) {
        report(`${at} uses a catalog, so it must allow its provider`);
      }
      const wanted = Object.hasOwn(c.requirements, read.requirement)
        && c.requirements[read.requirement];
      if (!wanted) return report(`${at} names no requirement`);
      if (
        !isDeepStrictEqual(Object.keys(wanted.inputs).sort(), Object.keys(read.inputs).sort())
      ) report(`${at} must give a value for exactly the inputs its requirement names`);
    });
  });
}

const place = (e: { case: string; start: string; read: string }) =>
  JSON.stringify([e.case, e.start, e.read]);

function checkKeys(cases: Map<string, Case>, keys: Keys, report: Report) {
  const given = new Map<string, Expectation>();
  keys.expectations.forEach((e, i) => {
    if (given.has(place(e))) report(`expectation ${i + 1} repeats an earlier one`);
    given.set(place(e), e);
  });
  const matched = new Set<string>();
  for (const [id, c] of cases) {
    c.starts.forEach(({ name }, i) => {
      timeline(c, name).forEach(({ read, live }, j) => {
        const at = `${id} start ${i + 1} read ${j + 1}`;
        const key = place({ case: id, start: name, read: read.id });
        const e = given.get(key);
        matched.add(key);
        if (!e) return report(`${at} has no expectation`);
        const { inputs, outputs } = c.requirements[read.requirement];
        const names = outputs.map(o => o.name);
        if (e.outcome === 'accept') {
          if (!isDeepStrictEqual(Object.keys(e.outputs).sort(), [...new Set(names)].sort())) {
            report(`${at} must key exactly the outputs its requirement names`);
          }
          const reply = leaves(body(read, live));
          if (
            Object.values(e.outputs).some(({ path, value }) =>
              !reply.some(l => isDeepStrictEqual(l, { path, value }))
            )
          ) report(`${at} keys a value that the reply does not hold at that path`);
        } else if (e.outcome === 'refuse') {
          if (e.dispatched !== ['dispatch', 'refresh', 'decode'].includes(e.stage)) {
            report(`${at} has a stage that contradicts dispatched`);
          }
          const { target } = e;
          if (
            target && target.kind !== 'operation'
            && !(target.kind === 'input' ? Object.keys(inputs) : names).includes(target.name)
          ) report(`${at} targets a name its requirement does not have`);
        } else if (!read.catalog) report(`${at} can only miss if it uses a catalog`);
      });
    });
  }
  keys.expectations.forEach((e, i) => {
    if (!matched.has(place(e))) report(`expectation ${i + 1} matches no read`);
  });
  return given;
}

function checkCoverage(inputs: Inputs, keys: Map<string, Expectation>, report: Report) {
  const covered = new Set<string>();
  for (const v of inputs.cases) {
    if (!('variantOf' in v)) continue;
    const allowed = mechanisms[v.mechanism];
    if (allowed && !allowed.includes(kind(v.change.at))) {
      report(`${v.id} must vary ${allowed.join(' or ')} to test ${v.mechanism}`);
      continue;
    }
    const pair = [v.variantOf, v.id].map(id => keys.get(place({ case: id, ...v.tests })));
    if (pair.some(e => !e)) report(`${v.id} tests a read that is not keyed in both cases`);
    else if (pair.some(e => e!.disputed?.fields.includes('outcome'))) continue;
    else if (pair.filter(e => e!.outcome === 'accept').length !== 1) {
      report(`${v.id} and ${v.variantOf} must pair one acceptance with one refusal or miss`);
    } else covered.add(v.mechanism);
  }
  for (const name of Object.keys(mechanisms)) {
    if (!covered.has(name)) {
      report(`${name} has no undisputed pair of acceptance and refusal or miss`);
    }
  }
}

// The fields on which two results differ, in the order they matter.
export function differences(a: Result, b: Result): Field[] {
  if (a.outcome !== b.outcome) return ['outcome'];
  const parts = (r: Result): Partial<Record<Field, unknown>> => {
    if (r.outcome === 'miss') return {};
    if (r.outcome === 'refuse') {
      return { code: r.code, stage: r.stage, target: r.target, dispatched: r.dispatched };
    }
    const each = (part: 'path' | 'value') =>
      Object.fromEntries(Object.entries(r.outputs).map(([name, o]) => [name, o[part]]));
    return { request: r.request, path: each('path'), value: each('value') };
  };
  const [left, right] = [parts(a), parts(b)];
  return fields.filter(field => !isDeepStrictEqual(left[field], right[field]));
}

function compare(
  cases: Map<string, Case>,
  first: Map<string, Expectation>,
  second: Map<string, Expectation>,
  report: Report,
) {
  for (const [id, c] of cases) {
    c.starts.forEach(({ name }, i) => {
      timeline(c, name).forEach(({ read }, j) => {
        const key = place({ case: id, start: name, read: read.id });
        const [a, b] = [first.get(key), second.get(key)];
        if (!a || !b) return;
        const open = [a, b].map(e => new Set(e.disputed?.fields));
        const parts: string[] = open[0].has('outcome') && open[1].has('outcome')
          ? []
          : differences(a, b).filter(field => !open.every(o => o.has(field)));
        if (!isDeepStrictEqual(open[0], open[1])) parts.push('what is disputed');
        if (parts.length) {
          report(`${id} start ${i + 1} read ${j + 1}: the keys disagree on ${parts.join(', ')}`);
        }
      });
    });
  }
}

export type Checked = { problems: string[]; cases: Map<string, Case>; keys: Expectation[] };

export function check(sources: { inputs: string; keys: string; second?: string }): Checked {
  const problems: string[] = [];
  const report: Report = problem => problems.push(problem);
  const cases = new Map<string, Case>();
  const result: Checked = { problems, cases, keys: [] };

  const inputs = parse(sources.inputs, 'inputs', report) as Inputs;
  const files = [['keys', sources.keys], ['second keys', sources.second]] as const;
  const parsed = files.flatMap(([name, source]) =>
    source === undefined ? [] : [{ name, keys: parse(source, name, report) as Keys }]
  );
  if (problems.length) return result;

  // An ID appears in every message, so it may not describe its case.
  const opaque = /^[a-z]+-\d+$/;
  shape({
    domain: text,
    cases: list((value, at, report) => {
      const id = isObject(value) && typeof value.id === 'string' ? value.id : '';
      if (!opaque.test(id)) report(`${at} id must be a word and a number, such as weather-01`);
      const known = opaque.test(id) ? id : at;
      (isObject(value) && own(value, 'variantOf') ? variant : fullCase)(value, known, report);
    }, 1),
  })(inputs, 'inputs', report);
  for (const { name, keys } of parsed) {
    shape({ expectations: list(expectation, 1) })(keys, name, report);
  }
  if (problems.length) return result;

  const ids = inputs.cases.map(c => c.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) {
    report(`${id} is used twice`);
  }
  for (const c of inputs.cases) if (!('variantOf' in c)) cases.set(c.id, c);
  for (const v of inputs.cases) {
    if (!('variantOf' in v)) continue;
    const base = inputs.cases.find((c): c is Case => c.id === v.variantOf && !('variantOf' in c));
    if (!base) {
      report(`${v.id} must be a variant of a full case`);
      continue;
    }
    const varied = vary(base, v.change);
    if (typeof varied === 'string') report(`${v.id} ${varied}`);
    else {
      varied.id = v.id;
      const before = problems.length;
      fullCase(varied, `${v.id} after its change`, report);
      if (problems.length === before) cases.set(v.id, varied);
    }
  }
  for (const [id, c] of cases) checkCase(c, problem => report(`${id} ${problem}`));
  if (problems.length) return result;

  const [first, second] = parsed.map(({ name, keys }) =>
    checkKeys(cases, keys, problem => report(`${name}: ${problem}`))
  );
  checkCoverage(inputs, first, report);
  if (second) compare(cases, first, second, report);
  result.keys = [...first.values()];
  return result;
}

// What the keys were predicted from. A set is frozen with it.
export const packet = 'authoring-packet.md';

// The format `sha256sum --check` reads. The runner looks for the same lines.
export function manifestLine(path: string, content: Buffer) {
  return createHash('sha256').update(content).digest('hex') + '  ' + basename(path);
}

if (/[\\/]independent[\\/]check\.ts$/.test(process.argv[1] ?? '')) {
  const paths = process.argv.slice(2);
  if (paths.length < 2 || paths.length > 3) {
    console.error('usage: check.ts <inputs> <keys> [second keys]');
    process.exit(2);
  }
  // A manifest tells files apart by name, and one file given twice would always agree with itself.
  if (new Set(paths.map(path => basename(path))).size !== paths.length) {
    console.error('Give each file a different name.');
    process.exit(2);
  }
  const contents = paths.map(path => readFileSync(path));
  const [inputs, keys, second] = contents.map(String);
  let checked: Checked;
  try {
    checked = check({ inputs, keys, second });
  } catch (error) {
    // The message could quote a case. Its type is enough to report a fault in this file.
    console.error('The checker itself failed: ' + (error as Error).name);
    process.exit(2);
  }
  const { problems, cases } = checked;
  if (problems.length) {
    console.error(problems.join('\n') + `\n${problems.length} problems`);
    process.exit(1);
  }
  console.error(`${cases.size} cases are complete`);
  if (second === undefined) {
    console.error('Agreement was not checked. Give the second keys to get a manifest.');
  } else {
    const rules = resolve(process.argv[1], '..', packet);
    console.log(
      [...paths, rules].map((path, i) => manifestLine(path, contents[i] ?? readFileSync(path)))
        .join('\n'),
    );
  }
}
