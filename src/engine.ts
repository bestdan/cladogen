import type { Alias } from './catalog';
import type { Binding, Publication, SeriesBinding, SeriesLocation } from './contract';
import { decodeValue, type Row, type Selection, type Value } from './decode';
import {
  documentInfo,
  forOneRead,
  isSamePath,
  openOperation,
  type Operation,
  operationElements,
  type ParameterElement,
} from './document';
import {
  type FailureCode,
  type FailureStage,
  type FailureTarget,
  type OutputTarget,
  ReadError,
} from './errors';
import {
  acceptedValues,
  isSeries,
  type MixedCapability,
  type MixedRequirement,
  namedParameters,
  operations,
  outputRemoved,
  outputs,
  parameters,
  type Prior,
  type Requirement,
  requireValue,
  type SeriesRequirement,
  type Wanted,
} from './evidence';
import { decodeSeries, locate, selectSeries } from './series';

type Request = { method: 'GET'; path: string; query: Record<string, string> };

function refuse(code: FailureCode, reason: string, target?: FailureTarget): never {
  throw new ReadError(code, 'validate', reason, { target });
}

function exact(value: object, keys: string[], reason: string, target?: FailureTarget) {
  if (
    !value || typeof value !== 'object' || Object.keys(value).length !== keys.length
    || keys.some(k => !Object.hasOwn(value, k))
  ) refuse('invalid_proposal', reason, target);
}

// A proposed reference must be the only eligible candidate. A known ID has already
// displaced any label matches, so nothing is left to settle a tie found here.
function authorize<T extends { repeated: boolean }>(
  choices: T[],
  pointsTo: (candidate: T) => boolean,
  target: FailureTarget,
) {
  const [selected, ...others] = choices.filter(pointsTo);
  if (!selected) refuse('invalid_proposal', 'ineligible ' + target.kind, target);
  if (others.length) refuse('invalid_publication', 'duplicate ' + target.kind, target);
  if (selected.repeated) refuse('invalid_publication', 'duplicate identity', target);
  if (choices.length !== 1) {
    refuse('ambiguous_match', 'ambiguous ' + target.kind, target);
  }
  return selected;
}

// Collect what one read would teach, and refuse evidence that contradicts itself.
export function recorder(prior: Prior) {
  const identities: Prior = new Map();
  const placements = new Set<string>();
  function record(
    target: FailureTarget,
    { key, identity, role, labels }: {
      key?: string;
      identity?: { version: string };
      role: string;
      labels: string[];
    },
    scope?: string | null,
  ) {
    if (key && identity) {
      const placement = JSON.stringify([key, scope]);
      if (placements.has(placement)) refuse('invalid_publication', 'duplicate identity', target);
      placements.add(placement);
      const previous = identities.get(key);
      if (previous) {
        if (previous.role !== role) {
          // Shared wording means the caller claims one meaning under two labels.
          const claimedTwice = labels.some(label => previous.labels.includes(label));
          refuse(
            claimedTwice ? 'invalid_request' : 'invalid_publication',
            'conflicting output identity',
            target,
          );
        }
        if (previous.version !== identity.version) {
          refuse('invalid_publication', 'conflicting meaning versions', target);
        }
        labels = [...new Set([...previous.labels, ...labels])];
      }
      // Build a fresh history so failed validation or decoding cannot teach a scope.
      const scopes = new Set(previous?.scopes ?? prior.get(key)?.scopes);
      if (scope !== undefined) scopes.add(scope);
      identities.set(key, { role, version: identity.version, labels, scopes });
    }
  }
  return { identities, record };
}

type Decoder<T> = (body: unknown, stage?: FailureStage) => Record<string, T>;
// How an output matched, or each column of a series.
type Basis = string | Record<string, string>;
export type Validated<T = Value, B extends Basis = string> =
  & Pick<ReturnType<typeof validateCall>, 'request' | 'identities' | 'usedCatalog'>
  & {
    proof: ReturnType<typeof validateCall>['proof'] & { outputs: Record<string, B> };
    decode: Decoder<T>;
  };
export type ValidatedSeries = Validated<Value | Row[], Basis>;

// Check the supplied locations against the publication. Proposals have no authority
// over the route, input values, or which roles and results are required.
export function validate(
  c: Requirement,
  doc: Publication,
  prior: Prior,
  b: Binding,
  facts?: Alias[],
): Validated<number | null>;
export function validate(
  c: MixedRequirement,
  doc: Publication,
  prior: Prior,
  b: Binding,
): Validated;
export function validate(
  c: SeriesRequirement,
  doc: Publication,
  prior: Prior,
  b: SeriesBinding,
): ValidatedSeries;
// Again, because `ReturnType` takes the last one, and hosts wrote types from it before series.
export function validate(
  c: MixedRequirement,
  doc: Publication,
  prior: Prior,
  b: Binding,
): Validated;
export function validate(
  c: SeriesRequirement,
  doc: Publication,
  prior: Prior,
  b: SeriesBinding,
  facts: Alias[] = [],
): ValidatedSeries {
  const { title, version } = documentInfo('validate', doc);
  if (!c.allowedProviders.includes(title)) refuse('permission_denied', 'unauthorized provider');
  doc = forOneRead(doc);
  exact(
    b,
    ['provider', 'contractVersion', 'operationId', 'inputs', 'outputs'],
    'malformed binding',
  );
  if (b.provider !== title || facts.some(f => f.provider !== title)) {
    refuse('invalid_proposal', 'binding or catalog facts name another provider');
  }
  if (b.contractVersion !== version || facts.some(f => f.contractVersion !== version)) {
    refuse('stale_binding', 'binding or catalog facts name another contract version');
  }
  const { operation, request, identities, record, usedCatalog, proof } = validateCall(
    c,
    doc,
    prior,
    b,
    facts,
  );
  const { proofs, decode } = validateOutputs(c, operation, prior, b.outputs, record, facts);
  return {
    request,
    identities,
    usedCatalog: usedCatalog || proofs.some(([, basis]) => basis === 'catalog'),
    proof: { ...proof, outputs: Object.fromEntries(proofs) },
    decode,
  };
}

// Check the operation and every input, and build the request. An output can be reported as removed
// only once this passes.
export function validateCall(
  c: SeriesRequirement,
  doc: Publication,
  prior: Prior,
  b: Pick<Binding, 'operationId' | 'inputs'>,
  facts: Alias[] = [],
) {
  const op = authorize(
    operations('validate', c, doc, prior, facts),
    ({ item }) => item.operationId === b.operationId,
    { kind: 'operation' },
  );
  if (
    operationElements('validate', doc).filter(o => o.operationId === b.operationId).length !== 1
  ) {
    refuse('invalid_publication', 'duplicate operation ID', { kind: 'operation' });
  }
  const operation = openOperation('validate', op.item, doc);

  const { identities, record } = recorder(prior);
  record({ kind: 'operation' }, op);
  const roles = Object.keys(c.inputs);
  exact(b.inputs, roles, 'malformed inputs');
  const used = new Set<ParameterElement>();
  const query = new Map<string, string>();
  let path = operation.route;
  const proofs = roles.map(role => {
    const target: FailureTarget = { kind: 'input', name: role };
    const location = b.inputs[role];
    exact(location, ['name', 'in'], 'malformed input', target);
    const choice = authorize(
      parameters('validate', c, operation, role, prior, facts),
      ({ item }) => item.name === location.name && item.in === location.in,
      target,
    );
    const p = choice.item;
    const value = c.inputs[role].value;
    if (typeof value !== 'string') refuse('invalid_request', 'input is not a string', target);
    // Only overlapping caller labels make one parameter eligible for two roles.
    if (used.has(p)) refuse('invalid_request', 'two inputs select one parameter', target);
    used.add(p);
    record(target, choice);
    if (p.in === 'query') {
      if (query.has(p.name)) refuse('invalid_publication', 'duplicate query parameter', target);
      query.set(p.name, value);
    } else {
      if (p.in !== 'path' || !path.includes('{' + p.name + '}')) {
        refuse('invalid_publication', 'parameter is not in the route', target);
      }
      if (!value || value === '.' || value === '..') {
        refuse('invalid_request', 'unsafe path input', target);
      }
      path = path.replace('{' + p.name + '}', encodeURIComponent(value));
    }
    return [role, choice.basis];
  });
  const omitted = operation.parameters.filter(p => !used.has(p));
  // The request would fill it too, because a request names a parameter only by its wire name.
  if (omitted.some(p => p.in === 'query' && query.has(p.name))) {
    refuse('invalid_publication', 'duplicate query parameter', { kind: 'operation' });
  }
  if (operation.requiresBody) {
    refuse('incompatible_definition', 'operation requires a request body', { kind: 'operation' });
  }
  if (omitted.some(p => p.required)) {
    refuse('incompatible_definition', 'operation requires another input', { kind: 'operation' });
  }
  if (omitted.length) {
    // The caller may have meant the one left out, even if it could not carry the value.
    for (const role of roles) {
      const named = namedParameters('validate', c, operation, role, prior, facts);
      if (named.some(({ item }) => omitted.includes(item))) {
        refuse('ambiguous_match', 'ambiguous input', { kind: 'input', name: role });
      }
    }
  }
  if (/[{}]/.test(path)) refuse('invalid_publication', 'undeclared route parameter');

  const request: Request = { method: 'GET', path, query: Object.fromEntries(query) };
  return {
    operation,
    request,
    identities,
    record,
    usedCatalog: op.basis === 'catalog' || proofs.some(([, basis]) => basis === 'catalog'),
    proof: { operation: op.basis, inputs: Object.fromEntries(proofs) },
  };
}

type Candidate = ReturnType<typeof outputs>[number];

export function requireNames(outputs: { name: string }[]) {
  if (!outputs.length || new Set(outputs.map(w => w.name)).size !== outputs.length) {
    refuse('invalid_request', 'missing or repeated output names');
  }
}

// Settles each output or column of one read on its only match, whether Cladogen or the host makes the
// call, and records what that teaches.
export function chooser(
  c: MixedCapability,
  operation: Operation,
  record: ReturnType<typeof recorder>['record'],
) {
  const measured = new Set<string>();
  return (w: Wanted, live: Candidate[], path: string[], target: FailureTarget) => {
    // Only the publisher knows whether the output came back or another one took its label.
    if (outputRemoved(c, operation, w)) {
      refuse('invalid_publication', 'removal notice for a live output', target);
    }
    const choice = authorize(live, ({ item }) => isSamePath(item.path, path), target);
    // An authorized path is the publication's own, so the publisher owns this name.
    if (path.some(k => !k || ['__proto__', 'constructor', 'prototype'].includes(k))) {
      refuse('invalid_publication', 'unsafe output path', target);
    }
    const place = JSON.stringify(path);
    if (choice.key && measured.has(place)) {
      refuse('invalid_request', 'measurement requested twice', target);
    }
    measured.add(place);
    record(target, choice, w.scope);
    const { list, type, nullable, nullableParents, values } = choice.item;
    const selection: Selection = {
      name: w.name,
      path,
      type,
      nullable,
      nullableParents,
      // Copies, because either list can change before a reply arrives.
      values: values?.slice(),
      accepted: acceptedValues(w)?.slice(),
      basis: choice.basis,
    };
    return { selection, list };
  };
}

// What a proposal says about one output or column, which it must name once.
function proposedFor<T extends { name: string }>(
  proposed: T[],
  name: string,
  keys: string[],
  target: FailureTarget,
) {
  const [selected, ...repeated] = proposed.filter(o => o?.name === name);
  if (repeated.length) refuse('invalid_proposal', 'malformed output', target);
  exact(selected, keys, 'malformed output', target);
  return selected;
}
function requireList(value: unknown[], length: number, target: FailureTarget) {
  if (!Array.isArray(value)) refuse('invalid_proposal', 'malformed output', target);
  exact(value, Array.from({ length }, (_, i) => String(i)), 'malformed output', target);
}

// Compares a proposal with the only place that the series can be. A wrong one can never return
// another list, because that place is found without it.
function requireLocation(
  proposed: SeriesLocation,
  { list, columns }: SeriesLocation,
  at: OutputTarget,
) {
  const requirePath = (path: string[], expected: string[], target: OutputTarget) => {
    if (!Array.isArray(path) || !isSamePath(path, expected)) {
      refuse('invalid_proposal', 'ineligible output', target);
    }
    requireList(path, expected.length, target);
  };
  requirePath(proposed.list, list, at);
  requireList(proposed.columns, columns.length, at);
  for (const { name, scope, path } of columns) {
    const target = { ...at, column: name };
    const column = proposedFor(proposed.columns, name, ['name', 'scope', 'path'], target);
    if (column.scope !== scope) refuse('invalid_proposal', 'malformed output', target);
    requirePath(column.path, path, target);
  }
}

// Check the supplied output paths.
export function validateOutputs(
  c: MixedCapability,
  operation: Operation,
  prior: Prior,
  proposed: SeriesBinding['outputs'][number][],
  record: ReturnType<typeof recorder>['record'],
  facts: Alias[] = [],
) {
  requireNames(c.outputs);
  if (!Array.isArray(proposed) || proposed.length !== c.outputs.length) {
    refuse('invalid_proposal', 'malformed outputs');
  }
  exact(proposed, c.outputs.map((_, i) => String(i)), 'malformed outputs');
  const choose = chooser(c, operation, record);
  const selections = c.outputs.map(w => {
    const { name } = w;
    const target: OutputTarget = { kind: 'output', name };
    if (isSeries(w)) {
      const series = selectSeries(c, operation, w, prior, choose);
      const keys = ['name', 'list', 'columns'];
      requireLocation(
        proposedFor(proposed as SeriesLocation[], name, keys, target),
        locate(w, series),
        target,
      );
      const matched = series.columns.map(({ selection }) => [selection.name, selection.basis]);
      return {
        name,
        basis: Object.fromEntries(matched) as Record<string, string>,
        decode: (body: unknown, stage: FailureStage) => decodeSeries(body, series, stage),
      };
    }
    // First, because a proposal cannot name a scope that the caller left out.
    requireValue('validate', w);
    const keys = ['name', 'scope', 'path'];
    const { scope, path } = proposedFor(proposed as Binding['outputs'], name, keys, target);
    if (!Array.isArray(path) || scope !== w.scope) {
      refuse('invalid_proposal', 'malformed output', target);
    }
    exact(path, Array.from(path.keys(), String), 'malformed output', target);
    const live = outputs('validate', c, operation, w, prior, facts);
    const { selection } = choose(w, live, path, target);
    return {
      name,
      basis: selection.basis,
      decode: (body: unknown, stage: FailureStage) => decodeValue(body, selection, stage, target),
    };
  });
  return {
    proofs: selections.map(({ name, basis }): [string, Basis] => [name, basis]),
    decode: (body: unknown, stage: FailureStage = 'decode'): Record<string, Value | Row[]> =>
      Object.fromEntries(selections.map(({ name, decode }) => [name, decode(body, stage)])),
  };
}
