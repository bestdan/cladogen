import type { Alias } from './catalog';
import type { Binding, Identity, Publication } from './contract';
import { type FailureStage, type FailureTarget, ReadError } from './errors';

type Label = { label: string; aliases?: string[] };
export type Requirement = {
  allowedProviders: string[];
  operation: string;
  contexts?: Record<string, string[]>;
  operationAliases?: string[];
  inputs: Record<string, Label & { type: string; format?: string; value: string }>;
  mediaType: string;
  outputs: (Label & { name: string; scope: string; type: string; unit: string })[];
};
export type Capability = Omit<Requirement, 'allowedProviders' | 'inputs'> & {
  inputs: Record<string, Omit<Requirement['inputs'][string], 'value'>>;
};
export type Prior = Map<
  string,
  { role: string; version: string; labels: string[]; scopes: Set<string> }
>;
type Operation = Publication['paths'][`/${string}`]['get'];
type Schema = Operation['responses']['200']['content']['application/json']['schema'];
type Field = {
  path: Binding['outputs'][0]['path'];
  leaf: Exclude<Schema['properties'][string], Schema>;
};

export function fields(schema: Schema): Field[] {
  return Object.entries(schema.properties).flatMap(([name, node]): Field[] =>
    node.type === 'object'
      ? fields(node).map(({ path, leaf }): Field => ({ path: [name, ...path], leaf }))
      : [{ path: [name], leaf: node }]
  );
}

export function normalize(label: string) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

// A known ID belongs to one role within its provider and element kind.
// A compatible ID takes precedence over coincidental label matches.
function candidates<T>(
  stage: FailureStage,
  target: FailureTarget,
  prior: Prior,
  role: string,
  wanted: Label,
  items: T[],
  describe: (item: T) => [Identity | undefined, string],
  inScope: (item: T) => boolean = () => true,
  facts: Alias[] = [],
  operationId: (item: T) => string = () => '',
  scope?: string,
) {
  const { kind } = target;
  const labels = [wanted.label, ...wanted.aliases ?? []].map(normalize);
  const matches = items.flatMap(item => {
    const [identity, label] = describe(item);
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
      if (inScope(item) && (supported || labels.includes(normalize(label)))) {
        const current = normalize(label);
        // The caller claims this wording for two roles. Otherwise the
        // publication has attached a known ID to another meaning.
        const claimedTwice = labels.includes(current) && known.labels.includes(current);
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
    const current = normalize(label);
    if (!trusted && !supported && !labels.includes(current)) return [];
    const evidence = new Set(known?.labels);
    // An ID can disambiguate this read, but ambiguous prose alone cannot
    // confer a new authorization for future reads.
    if (
      labels.includes(current)
      && (!trusted
        || !items.some(other =>
          other !== item && inScope(other) && normalize(describe(other)[1]) === current
        ))
    ) evidence.add(current);
    return [{
      item,
      // Compare every element, whatever its label. Learning an ID that two of them
      // share would let a later revision return the other one.
      repeated: identity !== undefined
        && items.some(other =>
          other !== item && inScope(other) && describe(other)[0]?.id === identity.id
        ),
      basis: trusted ? 'id' : labels.includes(current) ? 'label' : 'catalog',
      key,
      identity,
      role,
      labels: [...evidence],
    }];
  });
  if (!matches.length) throw new ReadError('no_match', stage, 'unresolved ' + kind, { target });
  const stable = matches.filter(m => inScope(m.item) && m.basis === 'id');
  return stable.length ? stable : matches;
}

export function operations(
  stage: FailureStage,
  c: Capability,
  doc: Publication,
  prior: Prior,
  facts: Alias[] = [],
) {
  return candidates(
    stage,
    { kind: 'operation' },
    prior,
    normalize(c.operation),
    { label: c.operation, aliases: c.operationAliases },
    Object.entries(doc.paths),
    ([, { get }]) => [get['x-identity'], get.summary],
    undefined,
    facts,
    ([, { get }]) => get.operationId,
  );
}

// A unique declaration constrains the role even when its wire format is
// incompatible. Filtering by format first would hide a contradiction.
export function declaredRole(c: Capability, description: string) {
  const matches = Object.entries(c.inputs).filter(([, input]) =>
    [input.label, ...input.aliases ?? []].some(label => normalize(label) === normalize(description))
  );
  return matches.length === 1 ? matches[0][0] : undefined;
}

export function parameters(
  stage: FailureStage,
  c: Capability,
  get: Operation,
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
    get.parameters,
    p => [p['x-identity'], p.description],
    undefined,
    facts,
    () => get.operationId,
  )
    .filter(({ item: p }) =>
      (!facts.length || (declaredRole(c, p.description) ?? role) === role) && p.required
      && p.schema.type === input.type && p.schema.format === input.format
    );
  if (!eligible.length) {
    throw new ReadError('incompatible_definition', stage, 'incompatible input', { target });
  }
  return eligible;
}

// Ordinary operation descriptions and immediate parent names have meaning
// only in the caller's vocabulary. All recognized declarations must agree.
export function declaredScopes(c: Capability, get: Operation, { path, leaf }: Field) {
  const scopes = new Set<string>();
  if (leaf['x-scope'] !== undefined) scopes.add(leaf['x-scope']);
  const publicLabels = [get.description, path.at(-2)];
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

export function context(c: Capability, get: Operation, field: Field) {
  const scopes = declaredScopes(c, get, field);
  return scopes.size === 1 ? [...scopes][0] : undefined;
}

function namedOutputs(
  stage: FailureStage,
  target: FailureTarget,
  c: Capability,
  get: Operation,
  wanted: Requirement['outputs'][number],
  prior: Prior,
  facts: Alias[] = [],
) {
  if (c.mediaType !== 'application/json' || wanted.type !== 'number') {
    throw new ReadError('invalid_request', stage, 'unsupported representation', { target });
  }
  const schema = get.responses['200'].content['application/json']?.schema;
  if (!schema) {
    throw new ReadError('incompatible_definition', stage, 'unsupported representation', {
      target,
    });
  }
  return candidates(
    stage,
    target,
    prior,
    normalize(wanted.label),
    wanted,
    fields(schema),
    ({ leaf }) => [leaf['x-identity'], leaf.title],
    field => context(c, get, field) === wanted.scope,
    facts,
    () => get.operationId,
    wanted.scope,
  );
}

export function outputs(
  stage: FailureStage,
  c: Capability,
  get: Operation,
  wanted: Requirement['outputs'][number],
  prior: Prior,
  facts: Alias[] = [],
) {
  const target: FailureTarget = { kind: 'output', name: wanted.name };
  const named = namedOutputs(stage, target, c, get, wanted, prior, facts);
  const scoped = named.filter(({ item }) => context(c, get, item) === wanted.scope);
  if (!scoped.length) {
    throw new ReadError('incompatible_definition', stage, 'incompatible scope', { target });
  }
  const eligible = scoped.filter(({ item }) =>
    item.leaf.type === wanted.type && item.leaf.description === 'Unit: ' + wanted.unit
  );
  if (!eligible.length) {
    throw new ReadError('incompatible_definition', stage, 'incompatible representation', {
      target,
    });
  }
  return eligible;
}
