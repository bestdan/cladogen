import type { Alias } from './catalog';
import type { Publication } from './contract';
import {
  type Element,
  type Field,
  type Operation,
  operationElements,
  type ParameterElement,
  replyFields,
} from './document';
import { type FailureStage, type FailureTarget, ReadError } from './errors';

type Label = { label: string; aliases?: string[] };
export type Requirement = {
  allowedProviders: string[];
  operation: string;
  contexts?: Record<string, string[]>;
  operationAliases?: string[];
  inputs: Record<string, Label & { type: string; format?: string; value: string }>;
  mediaType: string;
  // A scope of null asks for an output that declares no fixed condition.
  outputs: (Label & { name: string; scope: string | null; type: string; unit: string })[];
};
export type Capability = Omit<Requirement, 'allowedProviders' | 'inputs'> & {
  inputs: Record<string, Omit<Requirement['inputs'][string], 'value'>>;
};
export type Prior = Map<
  string,
  { role: string; version: string; labels: string[]; scopes: Set<string | null> }
>;

export function normalize(label: string) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

// A known ID belongs to one role within its provider and element kind.
// A compatible ID takes precedence over coincidental label matches.
function candidates<T extends Element>(
  stage: FailureStage,
  target: FailureTarget,
  prior: Prior,
  role: string,
  wanted: Label,
  items: T[],
  inScope: (item: T) => boolean = () => true,
  facts: Alias[] = [],
  operationId: (item: T) => string | undefined = () => undefined,
  scope?: string | null,
) {
  const { kind } = target;
  const labels = [wanted.label, ...wanted.aliases ?? []].map(normalize);
  const matches = items.flatMap(item => {
    const { identity } = item;
    // An element with no wording matches none. Its ID still counts.
    const current = item.label === undefined ? undefined : normalize(item.label);
    const named = current !== undefined && labels.includes(current);
    const key = identity && JSON.stringify([kind, identity.id]);
    const known = key ? prior.get(key) : undefined;
    const supported = identity?.id && identity.version
      && facts.some(f =>
        f.kind === kind && f.operationId === operationId(item)
        && f.id === identity.id && f.version === identity.version
        && (f.kind !== 'output' || f.scope === scope && inScope(item))
        && normalize(f.alias) && labels.includes(normalize(f.alias))
      );
    if (known && known.role !== role) {
      if (inScope(item) && (supported || named)) {
        // The caller claims this wording for two roles. Otherwise the
        // publication has attached a known ID to another meaning.
        const claimedTwice = named && known.labels.includes(current);
        throw new ReadError(
          claimedTwice ? 'invalid_request' : 'invalid_publication',
          stage,
          'conflicting ' + kind + ' identity',
          { target },
        );
      }
      return [];
    }
    // A moved ID still constrains its former scope before any label fallback.
    if (
      known && known.version !== identity?.version
      && (inScope(item) || (scope !== undefined && known.scopes.has(scope)))
    ) {
      throw new ReadError(
        'incompatible_definition',
        stage,
        'incompatible meaning version',
        { target },
      );
    }
    // Keep conflict history even when a caller withdraws the only alias
    // that authorized this ID. Independent label evidence can still qualify.
    const trusted = known?.labels.some(previous => labels.includes(previous));
    if (!trusted && !supported && !named) return [];
    const evidence = new Set(known?.labels);
    // An ID can disambiguate this read, but ambiguous prose alone cannot
    // confer a new authorization for future reads.
    if (
      named
      && (!trusted
        || !items.some(other =>
          other !== item && inScope(other) && other.label !== undefined
          && normalize(other.label) === current
        ))
    ) evidence.add(current);
    return [{
      item,
      // Compare every element, whatever its label. Learning an ID that two of them
      // share would let a later revision return the other one.
      repeated: identity !== undefined
        && items.some(other =>
          other !== item && inScope(other) && other.identity?.id === identity.id
        ),
      basis: trusted ? 'id' : named ? 'label' : 'catalog',
      key,
      identity,
      role,
      labels: [...evidence],
    }];
  });
  if (!matches.length) {
    // What the caller wants may be behind the reference, and no caller evidence can reach it.
    if (items.some(isReference)) throw unresolved(stage, target);
    throw new ReadError('no_match', stage, 'unresolved ' + kind, { target });
  }
  const stable = matches.filter(m => inScope(m.item) && m.basis === 'id');
  return stable.length ? stable : matches;
}

function isReference({ skipped }: Element) {
  return skipped === 'reference';
}
function unresolved(stage: FailureStage, target: FailureTarget) {
  return new ReadError('invalid_publication', stage, 'unresolved reference for ' + target.kind, {
    target,
  });
}

// An element that cannot be read still competes with one that can. It comes last, so a
// proposal takes it only when validation is about to refuse the tie anyway.
function readable<T extends { item: Element }>(
  stage: FailureStage,
  target: FailureTarget,
  found: T[],
  reason: string,
  fits: (match: T) => boolean = () => true,
) {
  const eligible = found.filter(m => !m.item.skipped && fits(m));
  if (eligible.length) return [...eligible, ...found.filter(m => m.item.skipped)];
  if (found.some(m => isReference(m.item))) throw unresolved(stage, target);
  throw new ReadError('incompatible_definition', stage, reason, { target });
}

export function operations(
  stage: FailureStage,
  c: Capability,
  doc: Publication,
  prior: Prior,
  facts: Alias[] = [],
) {
  const target: FailureTarget = { kind: 'operation' };
  const found = candidates(
    stage,
    target,
    prior,
    normalize(c.operation),
    { label: c.operation, aliases: c.operationAliases },
    operationElements(stage, doc),
    undefined,
    facts,
    item => item.operationId,
  );
  return readable(stage, target, found, 'operation cannot be read');
}

// A unique declaration constrains the role even when its wire format is
// incompatible. Filtering by format first would hide a contradiction.
function declaredRole(c: Capability, { label: published }: ParameterElement) {
  if (published === undefined) return undefined;
  const matches = Object.entries(c.inputs).filter(([, input]) =>
    [input.label, ...input.aliases ?? []].some(label => normalize(label) === normalize(published))
  );
  return matches.length === 1 ? matches[0][0] : undefined;
}

export function parameters(
  stage: FailureStage,
  c: Capability,
  operation: Operation,
  role: string,
  prior: Prior,
  facts: Alias[] = [],
) {
  const input = c.inputs[role];
  const target: FailureTarget = { kind: 'input', name: role };
  const eligible = candidates(
    stage,
    target,
    prior,
    JSON.stringify([role, normalize(input.label)]),
    input,
    operation.parameters,
    undefined,
    facts,
    () => operation.operationId,
  )
    .filter(({ item: p }) =>
      !p.skipped && (!facts.length || (declaredRole(c, p) ?? role) === role) && p.required
      && p.type === input.type && p.format === input.format
    );
  if (!eligible.length) {
    throw new ReadError('incompatible_definition', stage, 'incompatible input', { target });
  }
  return eligible;
}

// Ordinary operation descriptions and immediate parent names have meaning
// only in the caller's vocabulary. All recognized declarations must agree.
function declaredScopes(c: Capability, operation: Operation, { scope, holder }: Field) {
  const scopes = new Set<unknown>();
  if (scope !== undefined) scopes.add(scope);
  const publicLabels = [operation.description, holder];
  for (const [scope, aliases] of Object.entries(c.contexts ?? {})) {
    if (
      publicLabels.some(label =>
        label && [scope, ...aliases].some(
          alias => normalize(label) === normalize(alias),
        )
      )
    ) scopes.add(scope);
  }
  return scopes;
}

// Null if nothing declares a scope. Undefined if no request can match what is declared, because
// the declarations disagree or `x-scope` is not text.
function context(c: Capability, operation: Operation, field: Field) {
  const [scope, ...others] = declaredScopes(c, operation, field);
  if (scope === undefined) return null;
  return typeof scope === 'string' && !others.length ? scope : undefined;
}

// A caller without type checking can leave the scope out. That would match an output whose scopes
// disagree, because `context` gives both as undefined.
export function requireScope(
  stage: FailureStage,
  { name, scope }: Requirement['outputs'][number],
) {
  if (scope === null || typeof scope === 'string') return;
  throw new ReadError('invalid_request', stage, 'scope is neither text nor null', {
    target: { kind: 'output', name },
  });
}

function namedOutputs(
  stage: FailureStage,
  target: FailureTarget,
  c: Capability,
  operation: Operation,
  wanted: Requirement['outputs'][number],
  prior: Prior,
  facts: Alias[] = [],
) {
  if (c.mediaType !== 'application/json' || wanted.type !== 'number') {
    throw new ReadError('invalid_request', stage, 'unsupported representation', { target });
  }
  return candidates(
    stage,
    target,
    prior,
    normalize(wanted.label),
    wanted,
    replyFields(stage, target, operation),
    field => context(c, operation, field) === wanted.scope,
    facts,
    () => operation.operationId,
    wanted.scope,
  );
}

export function outputs(
  stage: FailureStage,
  c: Capability,
  operation: Operation,
  wanted: Requirement['outputs'][number],
  prior: Prior,
  facts: Alias[] = [],
) {
  const target: FailureTarget = { kind: 'output', name: wanted.name };
  const named = namedOutputs(stage, target, c, operation, wanted, prior, facts);
  const scoped = named.filter(({ item }) => context(c, operation, item) === wanted.scope);
  if (!scoped.length) {
    if (named.some(({ item }) => isReference(item))) throw unresolved(stage, target);
    throw new ReadError('incompatible_definition', stage, 'incompatible scope', { target });
  }
  return readable(
    stage,
    target,
    scoped,
    'incompatible representation',
    ({ item }) => item.type === wanted.type && item.description === 'Unit: ' + wanted.unit,
  );
}
