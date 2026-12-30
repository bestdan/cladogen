import { expect, it } from '@jest/globals';
import * as fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
import { requirement } from '../dev_docs/research/experiments/weather/client/requirement';
import {
  type Contract,
  evolve,
  type Name,
  wantedOperation,
} from '../dev_docs/research/experiments/weather/evolving';
import {
  type Prior,
  propose,
  type Publication,
  ReadError,
  type Request,
  type Requirement,
  type SeriesOutput,
  type SeriesRequirement,
  session,
  type UpdateSource,
  validate,
} from '../src';
import { ordinaryKey, originalKey, revisedKey } from './keys';

// Runs random sequences of publications and reads against one session, and compares each read
// with what its evidence supports: the publication last discovered, the caller, and the bindings
// behind earlier decoded reads. It never inspects the cache, so any cache must pass it.
// dev_docs/verification.md explains how to search further and replay a failure.

type Kind = 'Observed' | 'Forecast' | 'undeclared' | 'inches' | 'correction' | 'hours';
type Trouble =
  | 'none'
  | 'denied'
  | 'revoked'
  | 'mutated'
  | 'outage'
  | 'refused'
  | 'garbled'
  | 'empty'
  | 'fractional'
  | 'corrected'
  | 'crashed'
  // These four happen once the request is on its way. They matter only if the contract has changed.
  | 'declined'
  | 'republished'
  | 'withdrawn'
  | 'edited';
type Answer = 'document' | 'unchanged' | 'outage';
type HeldTrouble = 'none' | 'garbled' | 'empty' | 'fractional' | 'corrected' | 'drifted';
type Step =
  | { act: 'publish'; name: Name; contract: number }
  | { act: 'update'; name: Name; answer: Answer }
  | { act: 'held'; name: Name; shape: number; trouble: HeldTrouble }
  | { act: 'series'; name: Name; repeated: boolean }
  | { act: 'read'; name: Name; shape: number; station: string; trouble: Trouble };
type World = {
  contracts: Record<Name, Contract[]>;
  shapes: { outputs: Kind[]; alias: boolean }[];
  erratic: boolean;
  steps: Step[];
};

// A repeated choice is a weight. The weights favour histories in which reads keep succeeding,
// because a cache has nothing to reuse otherwise.
const pick = fc.constantFrom;
const contract = fc.record({
  moved: fc.boolean(),
  title: pick<Contract['title'][]>(
    'Precipitation amount',
    'Precipitation amount',
    'Gauge catch',
    'Reworded',
  ),
  ids: pick<Contract['ids'][]>('kept', 'kept', 'kept', 'replaced', 'replaced', 'none', 'swapped'),
  version: pick<Contract['version'][]>('1', '1', '1', '1', '1', '2'),
  extra: pick<Contract['extra'][]>(
    'none',
    'none',
    'forecast',
    'forecast',
    'undeclared',
    'twin',
    'twin',
    'twin',
    'inches',
    'clutter',
  ),
  form: pick<Contract['form'][]>('plain', 'plain', 'prose', 'integer', 'optional', 'either'),
  removal: pick<Pick<Contract, 'notice' | 'dropped'>[]>(
    ...Array(36).fill({ notice: 'none', dropped: false }),
    { notice: 'none', dropped: true },
    { notice: 'operation', dropped: true },
    { notice: 'operation', dropped: false },
    { notice: 'Observed', dropped: true },
    { notice: 'Observed', dropped: true },
    { notice: 'Observed', dropped: false },
    { notice: 'Forecast', dropped: false },
    { notice: 'undeclared', dropped: false },
    { notice: 'inches', dropped: false },
    { notice: 'correction', dropped: false },
    { notice: 'correction', dropped: false },
  ),
  inputs: pick<Contract['inputs'][]>(
    ...Array<Contract['inputs']>(8).fill('required'),
    'relaxed',
    'relaxed',
    'added',
    'added',
    'rival',
    'rival',
  ),
  correction: pick<Contract['correction'][]>(
    'none',
    'listed',
    'grown',
    'narrowed',
    'open',
    'another',
    ...Array<Contract['correction']>(6).fill('twin'),
  ),
  list: pick<Contract['list'][]>(
    ...Array<Contract['list']>(5).fill('none'),
    'amounts',
    'optional',
    'rows',
    'shared',
    'series',
  ),
  shared: pick<Contract['shared'][]>('none', 'all', 'all', 'beside'),
  release: pick<Contract['release'][]>(1, 2),
}).map(({ removal, ...c }): Contract => ({ ...c, ...removal }));
const healthy = contract.map((c): Contract => ({
  ...c,
  title: 'Precipitation amount',
  ids: 'kept',
  version: '1',
  extra: c.extra === 'forecast' || c.extra === 'undeclared' ? c.extra : 'none',
  notice: 'none',
  dropped: false,
  inputs: c.inputs === 'rival' ? 'required' : c.inputs,
  correction: c.correction === 'another' ? 'another' : 'grown',
  list: c.list === 'shared' ? 'none' : c.list,
}));
// Few contracts per provider, so that sequences return to them, and a good one to start from.
const contracts = fc.tuple(healthy, contract, contract);
const alias = pick(true, true, false);
const name = pick<Name[]>('A', 'A', 'A', 'B');
const read = fc.record({
  act: fc.constant('read' as const),
  name,
  shape: pick(0, 0, 1),
  station: pick('S17', 'S17', 'S17', 'S17', 'S18', 'S18', 'A/B', '..'),
  trouble: pick<Trouble[]>(
    ...Array<Trouble>(24).fill('none'),
    'denied',
    'revoked',
    'mutated',
    'outage',
    'outage',
    'outage',
    'refused',
    'garbled',
    'garbled',
    'garbled',
    'empty',
    'empty',
    'fractional',
    'fractional',
    ...Array<Trouble>(5).fill('corrected'),
    ...Array<Trouble>(5).fill('crashed'),
    'declined',
    'declined',
    'republished',
    'republished',
    ...Array<Trouble>(3).fill('withdrawn'),
    ...Array<Trouble>(3).fill('edited'),
  ),
});
// The host calls the live contract itself, and hands over the reply.
const held = fc.record({
  act: fc.constant('held' as const),
  name,
  shape: pick(0, 0, 1),
  trouble: pick<HeldTrouble[]>(
    ...Array<HeldTrouble>(8).fill('none'),
    'garbled',
    'empty',
    'fractional',
    'corrected',
    'corrected',
    'drifted',
  ),
});
// The same, but it asks for the rows of a list.
const series = fc.record({
  act: fc.constant('series' as const),
  name,
  repeated: pick(false, false, false, true),
});
const publish = fc.record({ act: fc.constant('publish' as const), name, contract: fc.nat(2) });
// The host updates the contract. `unchanged` is for a source that can confirm the version it is given.
const update = fc.record({
  act: fc.constant('update' as const),
  name,
  answer: pick<Answer[]>('document', 'document', 'unchanged', 'unchanged', 'outage'),
});
const reading = (shape: number, station = 'S17'): Step => (
  { act: 'read', name: 'A', shape, station, trouble: 'none' }
);
const worlds: fc.Arbitrary<World> = fc.record<World & { updating: boolean }>({
  // Most hosts never update, and an update can hide a mistake that only they would meet.
  updating: pick(true, false, false),
  contracts: fc.record({ A: contracts, B: contracts }),
  shapes: fc.tuple(
    fc.record({ outputs: fc.constant<Kind[]>(['Observed']), alias }),
    fc.record({
      outputs: pick<Kind[][]>(
        ['Observed', 'Forecast'],
        ['Observed', 'Forecast'],
        ['Forecast'],
        ['Observed', 'undeclared'],
        ['undeclared'],
        ['inches'],
        ['inches'],
        ['correction'],
        ['correction'],
        ['correction'],
        ['Observed', 'correction'],
        ['Observed', 'correction'],
        ['Observed', 'correction'],
        ['hours'],
        ['hours'],
        ['hours'],
        ['Observed', 'hours'],
        ['Observed', 'hours'],
      ),
      alias,
    }),
  ),
  erratic: pick(false, false, false, true),
  steps: fc.array(
    fc.oneof(
      { weight: 8, arbitrary: read },
      { weight: 2, arbitrary: publish },
      { weight: 4, arbitrary: held },
      { weight: 1, arbitrary: series },
      { weight: 2, arbitrary: update },
    ),
    { minLength: 1, maxLength: 35, size: 'max' },
  ),
}).map(({ updating, ...world }) => {
  if (!updating) world.steps = world.steps.filter(step => step.act !== 'update');
  const { outputs } = world.shapes[1];
  if (outputs.includes('correction')) {
    // Without this, too few replies that hold text arrive just after the contract changed.
    const steps = [0, 1, 2].flatMap(contract => [
      { act: 'publish' as const, name: 'A' as const, contract },
      reading(1),
    ]);
    return { ...world, steps: [...world.steps, ...steps] };
  }
  if (!outputs.includes('hours')) {
    if (!updating) return world;
    // Without this, too few updates come after a read that could not replace its contract.
    const steps = [1, 0].flatMap((contract): Step[] => [
      { act: 'update', name: 'A', answer: 'document' },
      reading(0),
      { act: 'publish', name: 'A', contract },
      { act: 'read', name: 'A', shape: 0, station: 'S17', trouble: 'outage' },
      { act: 'publish', name: 'A', contract: 1 - contract },
      { act: 'update', name: 'A', answer: contract ? 'document' : 'unchanged' },
      reading(0),
    ]);
    return { ...world, steps: [...world.steps, ...steps] };
  }
  // Without this, too few worlds that ask for a series read it again after it changes.
  const publishing = (c: Contract): Contract => ({
    ...c,
    list: c.list === 'none' ? 'series' : c.list,
    inputs: c.inputs === 'rival' ? 'required' : c.inputs,
    ...(c.notice === 'operation' || c.notice === 'Observed') && { notice: 'none', dropped: false },
  });
  const { A, B } = world.contracts;
  const steps = [0, 1, 2].flatMap(contract => [
    { act: 'publish' as const, name: 'A' as const, contract },
    // One read finds out that the contract changed. If it is refused, the next one follows the change.
    reading(1),
    reading(1),
  ]);
  return {
    ...world,
    contracts: { A: A.map(publishing), B: B.map(publishing) },
    steps: [...world.steps, ...steps],
  };
});

const [amounts] = requirement.outputs;
const hourly: SeriesOutput = {
  name: 'hours',
  key: 'hour',
  columns: [
    { name: 'hour', label: 'Hour', scope: null, type: 'number', unit: 'h' },
    { ...amounts, name: 'depth' },
  ],
};
type Output = SeriesRequirement['outputs'][0];
const isSeries = (output: Output): output is SeriesOutput => output.name === 'hours';
const singles = ({ outputs }: SeriesRequirement) =>
  outputs.filter((o): o is Exclude<Output, SeriesOutput> => !isSeries(o));

function ask({ outputs, alias }: World['shapes'][0], station: string): SeriesRequirement {
  return {
    ...requirement,
    inputs: { ...requirement.inputs, station: { ...requirement.inputs.station, value: station } },
    outputs: outputs.map(kind =>
      kind === 'hours'
        ? hourly
        : kind === 'correction'
        ? {
          name: kind,
          label: 'Precipitation correction',
          scope: 'Observed',
          type: 'string',
          values: ['as_measured', 'as_reported'],
        }
        : {
          ...amounts,
          ...(alias && { aliases: ['Gauge catch'] }),
          name: kind,
          scope: kind === 'undeclared' ? null : kind === 'Forecast' ? kind : 'Observed',
          unit: kind === 'inches' ? 'in' : 'mm',
        }
    ),
  };
}

type Outcome<T> = { value: T } | { code: string };
function attempt<T>(run: () => T): Outcome<T> {
  try {
    return { value: run() };
  } catch (error) {
    return { code: error instanceof ReadError ? error.code : 'unexpected' };
  }
}
// What a proposal made now leads to. A session's own bookkeeping plays no part in it.
function propound(c: SeriesRequirement, doc: Publication, history: Prior) {
  return attempt(() => validate(c, doc, history, propose(c as Requirement, doc, history)));
}

// Fill a reply with numbers never used before, so a value names the reply and field it came from.
// Text has few values, so it names only its field.
type Node = {
  $ref?: string;
  type?: unknown;
  enum?: string[];
  const?: string;
  properties?: Record<string, Node | null>;
  items?: Node;
  anyOf?: Node[];
} | null;
type Path = [string, ...string[]];
let serial = 0;
function reply(doc: Publication, trouble: Trouble | HeldTrouble) {
  const fields = new Map<unknown, Path>();
  const { schemas } = (doc as { components?: { schemas: Record<string, Node> } }).components ?? {};
  const follow = (node: Node): Node => node?.$ref ? schemas![node.$ref.split('/').pop()!] : node;
  const fill = (written: Node, path: string[]): unknown => {
    const node = follow(written);
    if (node?.properties) {
      return Object.fromEntries(
        Object.entries(node.properties).map(([key, child]) => [key, fill(child, [...path, key])]),
      );
    }
    const list = [node, ...node?.anyOf ?? []].map(follow).find(part => part?.items);
    if (list) return ['0', '1'].map(row => fill(list.items!, [...path, row]));
    const [text] = trouble === 'corrected'
      ? ['wind_corrected']
      : [node?.const ?? node?.enum].flat();
    const value = node?.type === 'string'
      ? text ?? 'prose'
      : ++serial + (trouble === 'fractional' ? 0.5 : 0);
    fields.set(value, path as Path);
    return trouble === 'empty' ? null : value;
  };
  const get = wantedOperation(doc);
  const body = fill(get.responses['200'].content['application/json'].schema, []);
  return { contractVersion: doc.info.version, body, fields };
}

// The refusal of a value that the contract does not declare, or that the caller does not accept.
function fault({ outputs }: SeriesRequirement, trouble: Trouble | HeldTrouble, live: Contract) {
  const { form, correction } = live;
  const number = trouble === 'empty'
    ? form !== 'optional' && form !== 'either'
    : trouble === 'fractional' && form === 'integer';
  const faults = outputs.flatMap(({ name }) => {
    // The hour is a whole number that is never null, whatever the form of the amounts.
    if (name === 'hours') {
      return trouble === 'empty' || trouble === 'fractional' ? ['invalid_reply'] : [];
    }
    if (name !== 'correction') return number ? ['invalid_reply'] : [];
    if (trouble === 'empty') return ['invalid_reply'];
    if (trouble !== 'corrected') return [];
    return [correction === 'grown' ? 'incompatible_definition' : 'invalid_reply'];
  });
  return faults.at(0);
}

// Where each contract really keeps things, as literals that owe nothing to the library.
const movedB = {
  request: {
    ...ordinaryKey.request,
    query: { after: '2030-05-10T08:00:00Z', upper: '2030-05-10T09:00:00Z' },
  },
  path: ordinaryKey.path,
};
// The IDs of the measure under `Observed`, and of its sibling in another scope or beside it.
const published: Record<Contract['ids'], [string | undefined, string]> = {
  kept: ['first', 'second'],
  replaced: ['second', 'first'],
  none: [undefined, 'second'],
  swapped: ['first', 'second'],
};
type Measure = { id?: string; path: string[]; title?: string };
function truth(provider: Name, live: Contract, station: string) {
  const { moved, ids, extra, dropped, correction, list } = live;
  const { request, path } =
    { A: [originalKey, revisedKey], B: [ordinaryKey, movedB] }[provider][Number(moved)];
  const [own, sibling] = published[ids];
  // An ID that a list also has is on two things, so it settles nothing.
  const shared = list === 'shared' && own !== undefined;
  const observed: Measure[] = dropped || shared ? [] : [{ id: own, path }];
  if (extra === 'twin') observed.push({ id: sibling, path: ['observed', 'twin'] });
  const text = (id: string, field: string): Measure => ({
    id: ids === 'none' ? undefined : id,
    path: ['observed', field],
    title: 'Precipitation correction',
  });
  // Text that lists no value the caller accepts is never right.
  const texts = ['listed', 'grown', 'twin'].includes(correction)
    ? [text('correction', moved ? 'method' : 'correction')]
    : [];
  if (correction === 'another' || correction === 'twin') texts.push(text('basis', 'basis'));
  return {
    request: {
      ...request,
      path: request.path.replace('S17', encodeURIComponent(station)),
      query: Object.fromEntries(
        Object.entries(request.query).map(([key, v]) => [key, v === 'S17' ? station : v]),
      ),
    },
    // The measures of each kind. Those of one kind share a label, scope and unit.
    measures: {
      Observed: observed,
      Forecast: [{ id: sibling, path: ['forecast', 'outlook'] }],
      undeclared: [{ id: sibling, path: ['observed', 'undeclared'] }],
      inches: [{ id: 'inches', path: ['observed', 'inches'] }],
      correction: texts,
    } as Record<string, Measure[]>,
  };
}

// The measures each output may return. An ID settles a tie only if an earlier read taught it under a
// label this caller accepts.
type Taught = { id: string; title: string }[];
function known(c: SeriesRequirement, measures: Record<string, Measure[]>, taught: Taught) {
  const outputs = singles(c);
  const accepted = outputs.flatMap(o => [o.label, ...o.aliases ?? []]);
  const right = outputs.map(o => {
    const fitting = measures[o.name];
    return fitting.length === 1
      ? fitting
      : fitting.filter(({ id }) => taught.some(t => t.id === id && accepted.includes(t.title)));
  });
  return { right, accepted };
}

// Whether a list in this contract is the series that the host asks for. `taught` is the meaning version
// that an earlier series taught, if any.
function holdsSeries({ list, notice, ids, title, version }: Contract, taught?: string) {
  if (list !== 'series') return false;
  if (notice === 'operation' || notice === 'Observed') return false;
  const known = taught !== undefined && ids !== 'none';
  return known ? version === taught : title === 'Precipitation amount';
}

// The field that every value of a series has to come from, whichever contract holds it.
function seriesPaths({ moved }: Contract) {
  const list = moved ? 'hourly' : 'hours';
  return ['0', '1'].map(row => ['hour', 'depth'].map(field => ['observed', list, row, field]));
}
function returnedPaths(rows: unknown, fields: Map<unknown, Path>) {
  return (rows as Record<string, unknown>[])
    .map(row => [fields.get(row.hour), fields.get(row.depth)]);
}
// What reads of single values teach, apart from what series teach.
const isSingle = ([key]: [string, unknown]) => !/^\["(column|key)"/.test(key);

// Whether a notice covers something the caller asks for. Its labels are always accepted, and the
// amounts of a series share one with the main output.
function noticed({ outputs }: SeriesRequirement, { notice }: Contract) {
  return notice === 'operation'
    || outputs.some(o => (isSeries(o) ? 'Observed' : o.name) === notice);
}

// The contract as if its operation took no inputs, because Cladogen is not told what the host sent.
function withoutInputs(doc: Publication): Publication {
  const [, ...others] = Object.values(doc.paths);
  const get = { ...wantedOperation(doc), parameters: [] };
  return { ...doc, paths: { '/held': { get }, '/others': others[0] } };
}

const states = [
  'an update confirmed the contract with no document',
  'an update brought a contract back into use',
  'an update failed and the contract stayed in use',
  'read with no download after an update changed the contract',
  'reused a binding after an update changed the contract',
  'read again with another input value',
  'reused a binding',
  'reused a binding after drift',
  'returned to an earlier contract version',
  'read a moved contract',
  'read one provider after learning another',
  'only history allowed the read',
  'only history refused the read',
  'one known ID settled a tie',
  'one known ID settled a tie between parameters',
  'filled an optional parameter',
  'left out an optional parameter',
  'reused a binding after a parameter became optional, required or was added',
  'refused a parameter that may be an input',
  'read an output that declares no scope',
  'read listed text',
  'read text after its list changed',
  'read one amount beside a list with its label',
  'read text beside a list with its label',
  'refused an amount whose ID is also in a list',
  'one known ID settled a tie between texts',
  'refused a listed value that the caller does not accept',
  'refused a held value that the caller does not accept',
  'refused text for its list or its label',
  'read a held reply',
  'only history allowed reading a held reply',
  'only a held reply allowed the read',
  'refused a held reply',
  'refused a held reply for a removal',
  'refused a held value that was not declared',
  'read a series',
  'refused a series',
  'refused a series that repeats an hour',
  'read a series that Cladogen asked for',
  'read a series beside one amount',
  'read a series that moved',
  'reused a binding for a series',
  'refused a series that Cladogen would have asked for',
  'refused a series that changed its meaning',
  'read one amount after a series taught another with its label',
  'refused a tie between known measures',
  'read a reply after drift',
  'read a reply after drift from another field',
  'read a series after drift',
  'read text after drift',
  'learned from a reply after drift',
  'drift withheld a reply for another request',
  'drift withheld a reply that the new contract refuses',
  'drift withheld a reply with no body',
  'drift withheld a reply from a contract that was replaced again',
  'drift withheld a reply after permission was withdrawn',
  'drift withheld a reply after its request was edited',
  'drift withheld a reply after a crash',
  'refresh failed after drift',
  'discovery failed before dispatch',
  'decode failed',
  'returned a declared null',
  'refused an undeclared null',
  'refused a fraction for an integer',
  'reused a binding for another published form',
  'reused a binding after a definition became shared',
  'read through a shared path, parameters and definitions',
  'read shared definitions with their labels beside the references',
  'permission withdrawn between reads',
  'revoked during a read',
  'mutated during a read',
  'crashed during a read',
  'refused as ambiguous_match',
  'refused as incompatible_definition',
  'refused as invalid_proposal',
  'refused as invalid_publication',
  'refused as removed',
  'a removal stopped a read that had succeeded',
  'read beside a notice for something else',
  'refused as unexpected',
] as const;
// The built-in proposer has its own cache key, so a wrapped one never exercises it.
// Nor can it fail in a way the library does not expect, whatever the publication holds.
const needsWrapper = [
  'refused as invalid_proposal',
  'refused as unexpected',
  'crashed during a read',
  'drift withheld a reply after a crash',
];
const proposers = {
  wrapped: states,
  default: [
    ...states.filter(state => !needsWrapper.includes(state)),
    'reused a binding for a new input value',
  ],
};
type Proposer = keyof typeof proposers;

async function run(
  { contracts, shapes, steps, ...world }: World,
  proposer: Proposer,
  reach: (state: string) => void,
) {
  const erratic = world.erratic && proposer === 'wrapped';
  type Provider = {
    live: Contract;
    held?: Publication;
    // The version that the session was last given, even if a failed download has stopped its use.
    latest?: string;
    // Whether an update has brought another contract since the last read.
    updated?: boolean;
    history: Prior;
    // The same for what series teach. It is kept apart, so that each read of a single value below
    // checks that no series changed what it returns.
    rows: Prior;
    // The evaluator's own record of the IDs that decoded reads returned, and their labels.
    taught: Taught;
    // The meaning version of the amounts in a series, once one has been read.
    series?: string;
    seriesMoved?: boolean;
    // The keys of the evidence that an ordinary read has confirmed.
    own: Set<string>;
    reads: (Pick<Contract, 'form' | 'inputs' | 'correction' | 'shared'> & {
      contractVersion: string;
      shape: number;
      station: string;
    })[];
  };
  const start = (live: Contract): Provider => ({
    live,
    history: new Map(),
    rows: new Map(),
    taught: [],
    own: new Set(),
    reads: [],
  });
  const providers = { A: start(contracts.A[0]), B: start(contracts.B[0]) };
  // Every contract that the session was given, by its version.
  const given = new Map<string, Contract>();
  let proposals = 0;
  let interrupt = () => {};
  let crash = () => {};
  const client = proposer === 'default' ? session() : session((c, doc, prior) => {
    proposals++;
    interrupt();
    crash();
    const binding = propose(c, doc, prior);
    if (!erratic || c.inputs.station.value !== 'S18') return binding;
    const { start, end } = binding.inputs;
    return { ...binding, inputs: { ...binding.inputs, start: end, end: start } };
  });

  // A default proposer cannot be watched. Its count only decides which states were reached.
  const proposed = () => proposer === 'default' ? client.counts.proposals : proposals;

  // Everything that a read of these outputs may rely on.
  const evidence = ({ history, rows }: Provider, { outputs }: SeriesRequirement): Prior =>
    outputs.some(isSeries) ? new Map([...history, ...rows]) : history;
  const learnSeries = (provider: Provider, identities: Prior) => {
    const { live, rows } = provider;
    provider.rows = new Map([...rows, ...[...identities].filter(entry => !isSingle(entry))]);
    if (live.ids !== 'none') provider.series = live.version;
  };

  for (const step of steps) {
    const provider = providers[step.name];
    if (step.act === 'publish') {
      provider.live = contracts[step.name][step.contract];
      continue;
    }
    if (step.act === 'update') {
      const { held, latest } = provider;
      const doc = evolve(step.name, provider.live);
      const { version } = doc.info;
      const confirmed = step.answer === 'unchanged' && latest === version;
      const { revalidations } = client.counts;
      const outcome = await client.update(step.name, {
        discover(known) {
          expect(known).toBe(latest);
          if (step.answer === 'outage') throw Error('outage');
          return confirmed ? 'unchanged' : doc;
        },
      }).catch((error: ReadError) => error.code);
      if (step.answer === 'outage') {
        expect(outcome).toBe('provider_failed');
        if (held) reach('an update failed and the contract stayed in use');
        continue;
      }
      const changed = version !== latest;
      const dropped = changed ? expect.any(Number) : 0;
      expect(outcome).toEqual({ changed, kept: expect.any(Number), dropped });
      if (!changed) expect(client.counts.revalidations).toBe(revalidations);
      if (confirmed) reach('an update confirmed the contract with no document');
      if (latest && !held) reach('an update brought a contract back into use');
      given.set(version, provider.live);
      provider.held = doc;
      provider.latest = version;
      if (changed) provider.updated = true;
      continue;
    }
    if (step.act === 'held') {
      const { taught, live } = provider;
      const doc = evolve(step.name, live);
      const { contractVersion, body, fields } = reply(doc, step.trouble);
      const asked = { ...ask(shapes[step.shape], 'S17'), inputs: {} };
      const history = evidence(provider, asked);
      const single = singles(asked);
      // The host still calls the operation it was written for, which may be gone.
      const intended = evolve(step.name, { ...live, notice: 'none' });
      const { operationId } = wantedOperation(intended);
      const outcome = attempt(() =>
        client.readReply(
          step.name,
          doc,
          { operationId, outputs: asked.outputs },
          {
            contractVersion: step.trouble === 'drifted' ? 'another' : contractVersion,
            body: step.trouble === 'garbled' ? {} : body,
          },
        )
      );
      if (step.trouble === 'drifted') {
        expect(outcome).toEqual({ code: 'stale_reply' });
        continue;
      }
      const bare = withoutInputs(doc);
      const fresh = propound(asked, bare, history);
      if ('code' in fresh) {
        const faults = asked.outputs.map(o => propound({ ...asked, outputs: [o] }, bare, history));
        expect([fresh, ...faults]).toContainEqual(outcome);
        reach('refused a held reply');
        if ('code' in outcome && outcome.code === 'removed') {
          expect(noticed(asked, live)).toBe(true);
          reach('refused a held reply for a removal');
        }
        continue;
      }
      const wrong = step.trouble === 'garbled' ? 'invalid_reply' : fault(asked, step.trouble, live);
      if (wrong) {
        expect(outcome).toEqual({ code: wrong });
        if (wrong === 'incompatible_definition') {
          reach('refused a held value that the caller does not accept');
        } else if (step.trouble !== 'garbled') reach('refused a held value that was not declared');
        continue;
      }
      if (!('value' in outcome)) throw Error('refused a good held reply as ' + outcome.code);
      expect(outcome.value).toEqual(fresh.value.decode(body));
      expect(noticed(asked, live)).toBe(false);
      const { right, accepted } = known(asked, truth(step.name, live, 'S17').measures, taught);
      if (step.trouble === 'empty') {
        expect(outcome.value).toEqual(Object.fromEntries(asked.outputs.map(o => [o.name, null])));
        expect(right.map(found => found.length)).toEqual(asked.outputs.map(() => 1));
      } else {
        expect(right.map(found => found.map(m => m.path)))
          .toEqual(single.map(o => [fields.get(outcome.value[o.name])]));
      }
      if (single.length < asked.outputs.length) {
        expect(holdsSeries(live, provider.series)).toBe(true);
        expect(returnedPaths(outcome.value.hours, fields)).toEqual(seriesPaths(live));
        learnSeries(provider, fresh.value.identities);
      }
      for (const [{ id, title = live.title }] of right) {
        if (id && accepted.includes(title)) taught.push({ id, title });
      }
      // It teaches what the outputs mean, and nothing about the operation that ordinary reads use.
      provider.history = new Map([
        ...provider.history,
        ...[...fresh.value.identities].filter(([key]) => key.startsWith('["output"')),
      ]);
      reach('read a held reply');
      if ('code' in propound(asked, bare, new Map())) {
        reach('only history allowed reading a held reply');
      }
      continue;
    }
    if (step.act === 'series') {
      const { live } = provider;
      const doc = evolve(step.name, live);
      const { contractVersion, body, fields } = reply(doc, 'none');
      const rows: Record<string, unknown>[] =
        (body as any).observed[live.moved ? 'hourly' : 'hours'];
      if (step.repeated && live.list === 'series') rows[1].hour = rows[0].hour;
      const intended = evolve(step.name, { ...live, notice: 'none' });
      const { operationId } = wantedOperation(intended);
      const asked = { ...ask({ outputs: ['hours'], alias: false }, 'S17'), inputs: {} };
      const { outputs } = asked;
      const outcome = attempt(() =>
        client.readReply(step.name, doc, { operationId, outputs }, { contractVersion, body })
      );
      if (!holdsSeries(live, provider.series)) {
        expect(outcome).not.toHaveProperty('value');
        expect(outcome).not.toEqual({ code: 'unexpected' });
        reach('refused a series');
        continue;
      }
      if (step.repeated) {
        expect(outcome).toEqual({ code: 'invalid_reply' });
        reach('refused a series that repeats an hour');
        continue;
      }
      if (!('value' in outcome)) throw Error('refused a good series as ' + outcome.code);
      expect(returnedPaths(outcome.value.hours, fields)).toEqual(seriesPaths(live));
      reach('read a series');
      const fresh = propound(asked, withoutInputs(doc), evidence(provider, asked));
      if (!('value' in fresh)) throw Error('a fresh proposal refused a good series');
      learnSeries(provider, fresh.value.identities);
      continue;
    }
    const { trouble, station, shape } = step;
    const { live, reads } = provider;
    const caller = ask(shapes[shape], station);
    if (trouble === 'denied') caller.allowedProviders = [step.name === 'A' ? 'B' : 'A'];
    const asked = structuredClone(caller);

    let discoveries = 0;
    let downloadedFirst = false;
    const sent: { request: Request; basis?: Publication; reply?: ReturnType<typeof reply> }[] = [];
    let interrupted = false;
    let crashedLate = false;
    interrupt = () => {
      if (sent.length || (trouble !== 'revoked' && trouble !== 'mutated')) return;
      interrupted = true;
      if (trouble === 'revoked') caller.allowedProviders = [];
      else caller.inputs.station.value = 'S99';
    };
    crash = () => {
      if (trouble !== 'crashed') return;
      if (sent.length) crashedLate = true;
      else interrupted = true;
      throw new TypeError('bug');
    };
    const before = proposed();
    const outcome = attempt(() =>
      client.read(step.name, {
        discover() {
          discoveries++;
          if (!sent.length) downloadedFirst = true;
          interrupt();
          provider.held = undefined;
          if (trouble === 'outage') throw Error('outage');
          // Nothing but the version is new, so only the version can show that this is another contract.
          if (trouble === 'republished' && sent.length) {
            provider.live = { ...live, release: live.release === 1 ? 2 : 1 };
          }
          const doc = evolve(step.name, provider.live);
          given.set(doc.info.version, provider.live);
          provider.latest = doc.info.version;
          return provider.held = doc;
        },
        // Unlike `offline`, this provider answers with data even when its contract version has moved on.
        dispatch(request) {
          const dispatched: (typeof sent)[0] = { request, basis: provider.held };
          sent.push(dispatched);
          if (trouble === 'refused') throw Error('refused');
          dispatched.reply = reply(evolve(step.name, live), trouble);
          const { contractVersion, body } = dispatched.reply;
          if (trouble === 'withdrawn') caller.allowedProviders = [];
          if (trouble === 'edited') caller.inputs.station.value = 'S99';
          // Only a provider that was asked for another contract version has a reason to decline.
          if (trouble === 'declined' && contractVersion !== request.expectedContractVersion) {
            return { contractVersion };
          }
          return { contractVersion, body: trouble === 'garbled' ? {} : body };
        },
      }, caller)
    );
    const consulted = proposed() > before;
    const reused = proposed() - before < asked.outputs.length;
    const refused = (code: string) => expect(outcome).toEqual({ code });

    if (trouble === 'denied') {
      refused('permission_denied');
      expect({ discoveries, sent }).toEqual({ discoveries: 0, sent: [] });
      if (reads.length) reach('permission withdrawn between reads');
      continue;
    }
    const { updated } = provider;
    provider.updated = false;
    if (updated) {
      expect(downloadedFirst).toBe(false);
      reach('read with no download after an update changed the contract');
    }
    // The contract that the session read, which may no longer be the live one.
    const contractOf = (doc: Publication) => given.get(doc.info.version)!;
    const [dispatched] = sent;
    expect(sent.length).toBeLessThan(2);
    const basis = dispatched ? dispatched.basis : provider.held;
    if (!basis) {
      refused('provider_failed');
      expect(sent).toEqual([]);
      reach('discovery failed before dispatch');
      continue;
    }

    const { taught } = provider;
    const history = evidence(provider, asked);
    const single = singles(asked);
    const wantsSeries = single.length < asked.outputs.length;
    const { request, measures } = truth(step.name, live, station);
    const { right, accepted } = known(asked, measures, taught);
    const fresh = propound(asked, basis, history);
    const cold = propound(asked, basis, new Map());
    expect([fresh, cold]).not.toContainEqual({ code: 'unexpected' });
    // A read can have several faults at once. Which is met first is not part of the contract.
    const faults = 'code' in fresh
      ? [fresh, ...asked.outputs.map(o => propound({ ...asked, outputs: [o] }, basis, history))]
      : [];
    if (faults.length && station === '..') faults.push({ code: 'invalid_request' });
    if (interrupted) {
      const codes = {
        revoked: 'permission_denied',
        mutated: 'invalid_request',
        crashed: 'unexpected',
      };
      faults.push({ code: codes[trouble as keyof typeof codes] });
    }
    if (dispatched) expect(faults).toEqual([]);
    if (!dispatched || !('value' in fresh)) {
      // Only a proposer consulted during this read can be blamed for its proposal.
      if (erratic && consulted && station === 'S18') faults.push({ code: 'invalid_proposal' });
      expect(faults).toContainEqual(outcome);
      if (interrupted) reach(trouble + ' during a read');
      if ('value' in cold && 'code' in fresh) reach('only history refused the read');
      const code = 'code' in outcome && outcome.code;
      // `right` describes the live contract, which the session may not have discovered yet.
      const current = basis.info.version === evolve(step.name, live).info.version;
      if (current && code === 'ambiguous_match' && right.some(known => known.length > 1)) {
        reach('refused a tie between known measures');
      }
      reach('refused as ' + code);
      if (wantsSeries && current && !interrupted) {
        reach('refused a series that Cladogen would have asked for');
        const { series } = provider;
        // Beside a single value, the refusal may be about that value.
        const alone = asked.outputs.length === 1;
        if (alone && code === 'incompatible_definition' && series && series !== live.version) {
          expect(holdsSeries(live, series)).toBe(false);
          reach('refused a series that changed its meaning');
        }
      }
      if (current && code === 'ambiguous_match' && live.inputs === 'rival' && !reads.length) {
        reach('refused a parameter that may be an input');
      }
      if (current && !interrupted && asked.outputs.at(-1)?.name === 'correction') {
        const faulty = ['narrowed', 'open', 'twin'].includes(live.correction);
        if (faulty) reach('refused text for its list or its label');
      }
      const unlisted = evolve(step.name, { ...live, list: 'none' });
      if (current && 'code' in fresh && 'value' in propound(asked, unlisted, history)) {
        // Only its ID can make a list refuse a read. It repeats the amount's, or is all that is left of it.
        const code = live.dropped ? 'incompatible_definition' : 'invalid_publication';
        expect([live.list, fresh.code]).toEqual(['shared', code]);
        reach('refused an amount whose ID is also in a list');
      }
      if (code === 'removed') {
        expect(noticed(asked, contractOf(basis))).toBe(true);
        if (reads.some(r => r.shape === shape)) {
          reach('a removal stopped a read that had succeeded');
        }
      }
      continue;
    }

    const expectedContractVersion = basis.info.version;
    expect(dispatched.request).toEqual({
      ...fresh.value.request,
      provider: step.name,
      expectedContractVersion,
    });
    if (!dispatched.reply) {
      refused('provider_failed');
      continue;
    }
    const { body, fields, contractVersion } = dispatched.reply;
    let checked = fresh.value;
    const drifted = contractVersion !== expectedContractVersion;
    expect(discoveries).toBeLessThan(drifted ? 3 : 2);
    if (drifted) {
      if (trouble === 'outage') {
        refused('provider_failed');
        reach('refresh failed after drift');
        continue;
      }
      // The reply may be read only as another read would read it, from the contract that it names.
      const current = evolve(step.name, live);
      const again = propound(asked, current, history);
      const withheld = {
        declined: 'with no body',
        republished: 'from a contract that was replaced again',
        withdrawn: 'after permission was withdrawn',
        edited: 'after its request was edited',
      }[trouble as string]
        ?? (crashedLate
          ? 'after a crash'
          : 'code' in again
          ? 'that the new contract refuses'
          : isDeepStrictEqual(again.value.request, fresh.value.request)
          ? undefined
          : 'for another request');
      if (withheld || !('value' in again)) {
        refused('stale_reply');
        reach('drift withheld a reply ' + withheld);
        continue;
      }
      checked = again.value;
    }
    if (trouble === 'garbled') {
      refused('invalid_reply');
      reach('decode failed');
      continue;
    }
    // The reply came from this contract version, so only its own declaration says what it may hold.
    const wrong = fault(asked, trouble, live);
    if (wrong) {
      refused(wrong);
      if (wrong === 'incompatible_definition') {
        reach('refused a listed value that the caller does not accept');
      } else if (trouble !== 'corrected') {
        reach(
          trouble === 'empty' ? 'refused an undeclared null' : 'refused a fraction for an integer',
        );
      }
      continue;
    }

    // Each value names its field, so equal values mean the session used the fresh proposal's binding.
    if (!('value' in outcome)) throw Error('refused a good reply as ' + outcome.code);
    expect(outcome.value).toEqual(checked.decode(body));
    expect(noticed(asked, live)).toBe(false);
    // Exactly these inputs, whatever else the contract offers.
    expect(dispatched.request).toEqual({
      ...request,
      provider: step.name,
      expectedContractVersion,
    });
    // Only an ID that an earlier read taught can tell an input from a parameter that shares its label.
    if (live.inputs === 'rival') expect(reads.length).toBeGreaterThan(0);
    // Exactly one measure may be right. Two known ones must have been refused.
    if (trouble === 'empty') {
      // A null cannot name the field it came from. Still, exactly one measure must be right.
      expect(outcome.value).toEqual(Object.fromEntries(asked.outputs.map(o => [o.name, null])));
      expect(right.map(known => known.length)).toEqual(asked.outputs.map(() => 1));
      reach('returned a declared null');
    } else {
      const returned = single.map(o => fields.get(outcome.value[o.name]));
      expect(right.map(known => known.map(m => m.path))).toEqual(returned.map(path => [path]));
    }
    if (drifted) {
      reach('read a reply after drift');
      if (wantsSeries) reach('read a series after drift');
      if (asked.outputs.some(o => o.name === 'correction')) reach('read text after drift');
      const former = attempt(() => fresh.value.decode(body));
      if (!isDeepStrictEqual(former, { value: outcome.value })) {
        reach('read a reply after drift from another field');
      }
      if ([...checked.identities.keys()].some(key => !history.has(key))) {
        reach('learned from a reply after drift');
      }
    }
    if (wantsSeries) {
      expect(holdsSeries(live, provider.series)).toBe(true);
      expect(returnedPaths(outcome.value.hours, fields)).toEqual(seriesPaths(live));
      learnSeries(provider, checked.identities);
      reach('read a series that Cladogen asked for');
      if (single.length) reach('read a series beside one amount');
      if (reused) reach('reused a binding for a series');
      if (provider.seriesMoved === !live.moved) reach('read a series that moved');
      provider.seriesMoved = live.moved;
    }
    for (const [{ id, title = live.title }] of right) {
      if (id && accepted.includes(title)) taught.push({ id, title });
    }
    provider.history = new Map([
      ...provider.history,
      ...[...checked.identities].filter(isSingle),
    ]);

    const last = reads.at(-1);
    if (reused) {
      reach('reused a binding');
      if (updated && last && !drifted) {
        reach('reused a binding after an update changed the contract');
      }
      if (last && last.contractVersion !== contractVersion) reach('reused a binding after drift');
      if (last && last.form !== live.form) reach('reused a binding for another published form');
      if (last?.shared === 'none' && live.shared !== 'none') {
        reach('reused a binding after a definition became shared');
      }
      if (reads.length && reads.every(r => r.station !== station)) {
        reach('reused a binding for a new input value');
      }
    }
    if (
      reads.some(r =>
        r.contractVersion === contractVersion && r.shape === shape && r.station !== station
      )
    ) {
      reach('read again with another input value');
    }
    if (
      last && last.contractVersion !== contractVersion
      && reads.some(r => r.contractVersion === contractVersion)
    ) {
      reach('returned to an earlier contract version');
    }
    if (live.moved) reach('read a moved contract');
    if (live.shared === 'all') reach('read through a shared path, parameters and definitions');
    if (live.shared === 'beside') {
      reach('read shared definitions with their labels beside the references');
    }
    if (live.notice !== 'none') reach('read beside a notice for something else');
    if (providers[step.name === 'A' ? 'B' : 'A'].reads.length) {
      reach('read one provider after learning another');
    }
    if ('code' in cold) reach('only history allowed the read');
    const own = new Map([...history].filter(([key]) => provider.own.has(key)));
    if ('code' in propound(asked, evolve(step.name, live), own)) {
      reach('only a held reply allowed the read');
    }
    for (const key of checked.identities.keys()) provider.own.add(key);
    if (live.extra === 'twin') reach('one known ID settled a tie');
    if (live.inputs === 'rival') reach('one known ID settled a tie between parameters');
    if (live.inputs === 'relaxed') reach('filled an optional parameter');
    if (live.inputs === 'added') reach('left out an optional parameter');
    if (reused && last && last.inputs !== live.inputs) {
      reach('reused a binding after a parameter became optional, required or was added');
    }
    if (single.some(o => o.scope === null)) reach('read an output that declares no scope');
    if (live.list !== 'none' && asked.outputs.some(o => o.name === 'Observed')) {
      reach('read one amount beside a list with its label');
      if (live.list === 'series' && provider.series) {
        reach('read one amount after a series taught another with its label');
      }
    }
    if (asked.outputs.some(o => o.name === 'correction')) {
      reach('read listed text');
      if (live.list === 'rows') reach('read text beside a list with its label');
      if (live.correction === 'twin') reach('one known ID settled a tie between texts');
      if (reads.some(r => r.shape === shape && r.correction !== live.correction)) {
        reach('read text after its list changed');
      }
    }
    const { form, inputs, correction, shared } = live;
    reads.push({ contractVersion, form, inputs, correction, shared, shape, station });
  }
}

// Two states that random search reaches too rarely to rely on.
const plain: Contract = {
  moved: false,
  title: 'Precipitation amount',
  ids: 'kept',
  version: '1',
  extra: 'none',
  form: 'plain',
  notice: 'none',
  dropped: false,
  inputs: 'required',
  correction: 'none',
  list: 'none',
  shared: 'none',
  release: 1,
};

it('warms a session without teaching it and preserves bindings on an unchanged update', async () => {
  const doc = evolve('A', plain);
  const body = reply(doc, 'none');
  const observed = ask({ outputs: ['Observed'], alias: false }, 'S17');
  const forecast = ask({ outputs: ['Forecast'], alias: false }, 'S17');
  const histories: Prior[] = [];
  const client = session((c, publication, prior) => {
    histories.push(prior);
    return propose(c, publication, prior);
  });
  const source = {
    discover: () => doc,
    dispatch: () => body,
  };
  expect(await client.update('A', source)).toEqual({ changed: true, kept: 0, dropped: 0 });
  expect(client.counts.dispatches).toBe(0);
  expect(client.read('A', source, observed)).toEqual(
    session().read('A', source, observed),
  );
  expect(histories).toEqual([new Map()]);
  expect(client.counts.discoveries).toBe(1);
  expect(attempt(() => client.read('A', source, forecast))).toEqual({
    code: 'incompatible_definition',
  });

  const conditional: UpdateSource = {
    discover(knownVersion) {
      expect(knownVersion).toBe(doc.info.version);
      return 'unchanged';
    },
  };
  const sameVersion = evolve('A', { ...plain, extra: 'forecast', moved: true });
  sameVersion.info.version = doc.info.version;
  const before = { ...client.counts };
  for (const source of [conditional, { discover: () => sameVersion }]) {
    expect(await client.update('A', source)).toEqual({ changed: false, kept: 1, dropped: 0 });
  }
  expect(client.counts.revalidations).toBe(before.revalidations);
  expect(client.counts.dispatches).toBe(before.dispatches);
  expect(client.counts.discoveries).toBe(before.discoveries + 1);
  expect(client.read('A', {
    ...source,
    dispatch: request => {
      expect(request.path).toBe('/stations/S17/rain');
      return body;
    },
  }, observed)).toHaveProperty('Observed');
  expect(client.counts.hits).toBe(before.hits + 1);
  const refusedAt = client.counts.discoveries;
  expect(attempt(() => client.read('A', source, forecast))).toEqual({
    code: 'incompatible_definition',
  });
  expect(client.counts.discoveries).toBe(refusedAt + 1);
  const fresh = session();
  await expect(fresh.update('A', { discover: () => 'unchanged' })).rejects.toMatchObject({
    code: 'provider_failed',
    stage: 'discover',
    cause: { code: 'invalid_publication', stage: 'discover' },
  });
  const { discoveries } = fresh.counts;
  expect(fresh.read('A', source, observed)).toHaveProperty('Observed');
  expect(fresh.counts.discoveries).toBe(discoveries + 1);
});

it('rechecks each binding when an update changes the contract and agrees with discovery during a read', async () => {
  const first = evolve('A', { ...plain, extra: 'forecast' });
  const next = evolve('A', { ...plain, release: 2 });
  const observed = ask({ outputs: ['Observed'], alias: false }, 'S17');
  const forecast = ask({ outputs: ['Forecast'], alias: false }, 'S17');
  const both = { ...observed, outputs: [...observed.outputs, ...forecast.outputs] };
  const absent = { ...observed, operation: 'Daily weather' };
  let doc = first;
  let response = reply(first, 'none');
  const requests: Request[] = [];
  const source = {
    discover: () => doc,
    dispatch(request: Request) {
      requests.push(request);
      return response;
    },
  };
  const client = session();
  const comparison = session();
  for (const reader of [client, comparison]) {
    reader.read('A', source, both);
    expect(attempt(() => reader.read('A', source, absent))).toEqual({ code: 'no_match' });
  }
  doc = next;
  response = reply(next, 'none');
  const before = { ...client.counts };
  expect(await client.update('A', source)).toEqual({ changed: true, kept: 1, dropped: 1 });
  expect(client.counts.revalidations).toBe(before.revalidations + 2);
  expect(client.counts.dispatches).toBe(before.dispatches);

  // The comparison learns of the new version from a reply and refreshes.
  const counts = { ...client.counts };
  for (const wanted of [observed, forecast, absent]) {
    requests.length = 0;
    const result = attempt(() => client.read('A', source, wanted));
    const sent = requests.splice(0);
    expect(result).toEqual(attempt(() => comparison.read('A', source, wanted)));
    expect(sent).toEqual(requests.map(request => ({
      ...request,
      expectedContractVersion: next.info.version,
    })));
  }
  expect(client.counts.hits).toBe(counts.hits + 1);
  expect(client.counts.proposals).toBeGreaterThan(counts.proposals);
  expect(client.counts.discoveries).toBe(counts.discoveries);
});

function world(first: Contract, second: Contract, kinds: Kind[], steps: Step[]): [World] {
  return [{
    contracts: { A: [first, second], B: [plain] },
    shapes: [{ outputs: ['Observed'], alias: false }, { outputs: kinds, alias: false }],
    erratic: false,
    steps,
  }];
}
const examples = [
  // Within one contract version, reading the inches makes the cached millimetre binding refusable.
  world(
    { ...plain, ids: 'none', extra: 'inches' },
    plain,
    ['inches'],
    [reading(0), reading(1), reading(0)],
  ),
  // Two measures already known by ID meet in one scope, so neither may be read, cached or not.
  world(
    { ...plain, extra: 'forecast' },
    { ...plain, extra: 'twin' },
    ['Observed', 'Forecast'],
    [
      reading(1),
      { act: 'publish', name: 'A', contract: 1 },
      reading(0),
      reading(0),
      reading(0, 'S18'),
      reading(0),
      reading(1),
      reading(1, 'S18'),
    ],
  ),
];

const seed = process.env.PROPERTY_SEED;
const runs = process.env.PROPERTY_RUNS;
const path = process.env.PROPERTY_PATH;
it.each(Object.keys(proposers) as Proposer[])(
  'reads what a fresh proposal from the same evidence would, whatever the cache holds (%s proposer)',
  async proposer => {
    const reached: Record<string, number> = {};
    await fc.assert(
      fc.asyncProperty(worlds, world =>
        run(world, proposer, state => {
          reached[state] = (reached[state] ?? 0) + 1;
        })),
      { seed: Number(seed ?? 1), numRuns: Number(runs ?? 800), path, examples },
    );
    if (runs) console.log(proposer, reached);
    // A state the search stops reaching is one the property no longer checks.
    if (!path) expect(proposers[proposer].filter(state => !(reached[state] >= 5))).toEqual([]);
  },
  3_600_000,
);
