import type { Alias } from './catalog';
import type { Publication } from './contract';
import {
  type Element,
  type Field,
  isSamePath,
  isTexts,
  type Operation,
  operationElements,
  type ParameterElement,
  removedOperations,
  replyOf,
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
// Text, with every value that the caller can handle. Only `string` is read, but as with a number the
// type is wider, so that a request need not be declared as constant.
type TextOutput = Label & {
  name: string;
  scope: string | null;
  type: string;
  values: string[];
  unit?: undefined;
};
export type Wanted = Requirement['outputs'][number] | TextOutput;
// Every row of one list. `key` names the column that tells the rows apart, or is null if nothing does.
export type SeriesOutput = { name: string; key: string | null; columns: Wanted[] };
// Wider than `Requirement`, so that a caller of numbers alone is never given text.
export type MixedRequirement = Omit<Requirement, 'outputs'> & { outputs: Wanted[] };
// Wider again, so that only a caller that may ask for a series has to expect rows.
export type SeriesRequirement = Omit<Requirement, 'outputs'> & {
  outputs: (Wanted | SeriesOutput)[];
};
export type MixedCapability = Omit<Capability, 'outputs'> & Pick<SeriesRequirement, 'outputs'>;
export type Prior = Map<
  string,
  { role: string; version: string; labels: string[]; scopes: Set<string | null> }
>;

export function normalize(label: string) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}
function accepts({ label, aliases }: Label, published: string[]) {
  const labels = [label, ...aliases ?? []].map(normalize);
  return published.some(name => labels.includes(normalize(name)));
}

function isRepeated<T extends Element>(item: T, items: T[], inScope: (item: T) => boolean) {
  const { identity } = item;
  return identity !== undefined
    && items.some(other => other !== item && inScope(other) && other.identity?.id === identity.id);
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
  // Whether a removal notice explains why nothing matches.
  removed: boolean,
  inScope: (item: T) => boolean = () => true,
  facts: Alias[] = [],
  operationId: (item: T) => string | undefined = () => undefined,
  scope?: string | null,
  // What this teaches is used only for elements of the same kind.
  learned: string = target.kind,
  hasOtherHistory?: (item: T, other: T, name: string) => boolean,
) {
  const { kind } = target;
  const labels = [wanted.label, ...wanted.aliases ?? []].map(normalize);
  const matches = items.flatMap(item => {
    const { identity } = item;
    const current = item.label === undefined ? undefined : normalize(item.label);
    const named = current !== undefined && labels.includes(current);
    const earlier = item.earlier?.map(normalize).filter(name => labels.includes(name));
    const historical = !!earlier?.length;
    const otherEarlier = item.otherEarlier?.some(name => labels.includes(normalize(name))) ?? false;
    // The caller may mean it by a label that a nearer one replaces, but it cannot be read that way.
    const overridden = !named && !historical && (otherEarlier
      || (item.replaced?.some(name => labels.includes(normalize(name))) ?? false));
    const key = identity && JSON.stringify([learned, identity.id]);
    const known = key ? prior.get(key) : undefined;
    const supported = identity?.id && identity.version
      && facts.some(f =>
        f.kind === kind && f.operationId === operationId(item)
        && f.id === identity.id && f.version === identity.version
        && (f.kind !== 'output' || f.scope === scope && inScope(item))
        && normalize(f.alias) && labels.includes(normalize(f.alias))
      );
    const taken = known !== undefined && known.role !== role;
    if (taken) {
      if (inScope(item) && (supported || named || historical)) {
        // The caller claims this wording for two roles. Otherwise the
        // publication has attached a known ID to another meaning.
        const claimedTwice = (named && known.labels.includes(current))
          || earlier?.some(name => known.labels.includes(name));
        throw new ReadError(
          claimedTwice ? 'invalid_request' : 'invalid_publication',
          stage,
          'conflicting ' + kind + ' identity',
          { target },
        );
      }
      if (!overridden) return [];
    }
    // A moved ID still constrains its former scope before any label fallback.
    if (
      known && !taken && known.version !== identity?.version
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
    const trusted = !taken && known?.labels.some(previous => labels.includes(previous));
    if (!trusted && !supported && !named && !historical && !overridden) return [];
    const evidence = new Set(known?.labels);
    // An ID can disambiguate this read, but ambiguous prose alone cannot
    // confer a new authorization for future reads.
    const learn = (name: string) => {
      if (
        !trusted
        || !items.some(other =>
          other !== item && (hasOtherHistory?.(item, other, name) || inScope(other)
              && (other.label !== undefined && normalize(other.label) === name
                || [other.replaced, other.earlier, other.otherEarlier].some(words =>
                  words?.some(word => normalize(word) === name)
                )))
        )
      ) evidence.add(name);
    };
    if (named) learn(current);
    new Set(earlier).forEach(name => learn(name));
    return [{
      item,
      unreadable: item.skipped !== undefined || (overridden && !trusted && !supported),
      // Compare every element, whatever its label. Learning an ID that two of them
      // share would let a later contract version return the other one.
      repeated: isRepeated(item, items, inScope),
      basis: trusted ? 'id' : named ? 'label' : historical ? 'earlier' : 'catalog',
      matchesEarlier: historical || otherEarlier,
      key,
      identity,
      role,
      labels: [...evidence],
    }];
  });
  if (!matches.length) {
    if (removed) throw gone(stage, target);
    throw new ReadError('no_match', stage, 'unresolved ' + kind, { target });
  }
  const stable = matches.filter(m => inScope(m.item) && m.basis === 'id');
  return stable.length ? stable : matches;
}

function isReference({ skipped }: Element) {
  return skipped === 'reference';
}
function gone(stage: FailureStage, target: FailureTarget) {
  return new ReadError('removed', stage, 'removed ' + target.kind, { target });
}
function unresolved(stage: FailureStage, target: FailureTarget) {
  return new ReadError('invalid_publication', stage, 'unresolved reference for ' + target.kind, {
    target,
  });
}

// An element that cannot be read still competes with one that can. It comes last, so a
// proposal takes it only when validation is about to refuse the tie anyway.
function readable<T extends { item: Element; unreadable: boolean }>(
  stage: FailureStage,
  target: FailureTarget,
  found: T[],
  removed: boolean,
  reason: string,
  fits: (match: T) => boolean = () => true,
) {
  const eligible = found.filter(m => !m.unreadable && fits(m));
  if (eligible.length) return [...eligible, ...found.filter(m => m.unreadable)];
  if (removed) throw gone(stage, target);
  throw new ReadError('incompatible_definition', stage, reason, { target });
}

function refuseHistoricalTie(
  stage: FailureStage,
  target: FailureTarget,
  matches: { matchesEarlier: boolean; repeated: boolean }[],
) {
  if (matches.length < 2 || !matches.some(match => match.matchesEarlier)) return;
  if (matches.some(match => match.repeated)) {
    throw new ReadError('invalid_publication', stage, 'duplicate identity', { target });
  }
  throw new ReadError('ambiguous_match', stage, 'ambiguous ' + target.kind, { target });
}

export function operations(
  stage: FailureStage,
  c: MixedCapability,
  doc: Publication,
  prior: Prior,
  facts: Alias[] = [],
) {
  const target: FailureTarget = { kind: 'operation' };
  const wanted: Label = { label: c.operation, aliases: c.operationAliases };
  const elements = operationElements(stage, doc);
  const removed = removedOperations(doc).some(({ labels }) => accepts(wanted, labels));
  // As for an output, another match could be there, and a notice comes first.
  if (!removed && elements.some(isReference)) throw unresolved(stage, target);
  const found = candidates(
    stage,
    target,
    prior,
    normalize(c.operation),
    wanted,
    elements,
    removed,
    undefined,
    facts,
    item => item.operationId,
  );
  const live = readable(stage, target, found, removed, 'operation cannot be read');
  // Only the publisher knows whether the operation came back or another one took its label.
  if (removed) {
    throw new ReadError('invalid_publication', stage, 'removal notice for a live operation', {
      target,
    });
  }
  // Settle a tie involving history before a proposal can inspect any one operation's reply.
  refuseHistoricalTie(stage, target, live);
  return live;
}

// A unique declaration constrains the role even when its wire format is
// incompatible. Filtering by format first would hide a contradiction.
function declaredRole(c: MixedCapability, { label, earlier }: ParameterElement) {
  if (label === undefined) return undefined;
  const published = [label, ...earlier ?? []].map(normalize);
  const matches = Object.entries(c.inputs).filter(([, input]) =>
    [input.label, ...input.aliases ?? []].some(label => published.includes(normalize(label)))
  );
  return matches.length === 1 ? matches[0][0] : undefined;
}

// Every parameter that an input may name, even one that cannot carry its value.
export function namedParameters(
  stage: FailureStage,
  c: MixedCapability,
  operation: Operation,
  role: string,
  prior: Prior,
  facts: Alias[] = [],
) {
  const input = c.inputs[role];
  return candidates(
    stage,
    { kind: 'input', name: role },
    prior,
    JSON.stringify([role, normalize(input.label)]),
    input,
    operation.parameters,
    false,
    undefined,
    facts,
    () => operation.operationId,
  );
}

export function parameters(
  stage: FailureStage,
  c: MixedCapability,
  operation: Operation,
  role: string,
  prior: Prior,
  facts: Alias[] = [],
) {
  const input = c.inputs[role];
  const target: FailureTarget = { kind: 'input', name: role };
  const named = namedParameters(stage, c, operation, role, prior, facts);
  const eligible = named.filter(({ item: p, unreadable }) =>
    !unreadable && (!facts.length || (declaredRole(c, p) ?? role) === role)
    && p.type === input.type && p.format === input.format
  );
  if (!eligible.length) {
    if (named.some(({ item }) => isReference(item))) throw unresolved(stage, target);
    throw new ReadError('incompatible_definition', stage, 'incompatible input', { target });
  }
  // Every parameter competes for a listed label, even one used by another input.
  refuseHistoricalTie(stage, target, named);
  return eligible;
}

// Ordinary operation descriptions and immediate parent names have meaning
// only in the caller's vocabulary. All recognized declarations must agree.
type Declaration = Pick<Field, 'scopes' | 'holder'>;
function declaredScopes(
  c: MixedCapability,
  operation: Operation,
  { scopes: own, holder }: Declaration,
) {
  const scopes = new Set(own);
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
function context(c: MixedCapability, operation: Operation, field: Declaration) {
  return statedScope(declaredScopes(c, operation, field));
}

export function statedScope(scopes: Set<unknown>) {
  const [scope, ...others] = scopes;
  if (scope === undefined) return null;
  return typeof scope === 'string' && !others.length ? scope : undefined;
}

// A caller without type checking can pass text, which `in` would not accept.
export function isSeries(wanted: Wanted | SeriesOutput): wanted is SeriesOutput {
  return Object.hasOwn(wanted, 'columns');
}

// What a caller without type checking can get wrong. A missing scope would match an output whose
// scopes disagree, because `context` gives both as undefined. A column holds one value for each row,
// so it cannot be a series.
export function requireValue(
  stage: FailureStage,
  wanted: Wanted,
  target: FailureTarget = { kind: 'output', name: wanted.name },
) {
  if (isSeries(wanted)) {
    throw new ReadError('invalid_request', stage, 'a column cannot be a series', { target });
  }
  const { scope } = wanted;
  if (scope === null || typeof scope === 'string') return;
  throw new ReadError('invalid_request', stage, 'scope is neither text nor null', { target });
}

// The values a caller accepts, if it asks for text.
export function acceptedValues(wanted: Wanted) {
  return 'values' in wanted ? wanted.values : undefined;
}
function representable(wanted: Wanted) {
  const { type, unit } = wanted;
  const values = acceptedValues(wanted);
  if (type === 'number') return values === undefined;
  return type === 'string' && unit === undefined && isTexts(values) && values.length > 0;
}

// A notice with a unit is for a number, whatever type it gives. One without is for text.
export function outputRemoved(c: MixedCapability, operation: Operation, wanted: Wanted) {
  const unitless = acceptedValues(wanted) !== undefined;
  return operation.removed.some(({ labels, unit, scope, parent }) =>
    (unit === undefined ? unitless : unit === wanted.unit) && accepts(wanted, labels)
    && context(c, operation, { scopes: scope === undefined ? [] : [scope], holder: parent })
      === wanted.scope
  );
}

// Where a column is looked for. A key is looked for only in the list that holds the other columns.
type Rows = { target: FailureTarget; list?: string[] };

export function outputs(
  stage: FailureStage,
  c: MixedCapability,
  operation: Operation,
  wanted: Wanted,
  prior: Prior,
  facts: Alias[] = [],
  rows?: Rows,
) {
  const target: FailureTarget = rows?.target ?? { kind: 'output', name: wanted.name };
  if (c.mediaType !== 'application/json' || !representable(wanted)) {
    throw new ReadError('invalid_request', stage, 'unsupported representation', { target });
  }
  const { fields, inList } = replyOf(stage, target, operation);
  const list = rows?.list;
  const searched = list ? inList(list) : fields;
  // Only one list is searched for a key, but its ID must be unique in the whole reply.
  const compared = list
    ? [...searched, ...fields.filter(field => !field.list || !isSamePath(field.list, list))]
    : fields;
  // The first field is the reply itself. A reference around it hides every output, live ones too.
  const removed = !isReference(fields[0]) && outputRemoved(c, operation, wanted);
  // Another match could be behind a reference that cannot be followed. A notice says what became of
  // the output, so it comes first.
  if (!removed && fields.some(isReference)) throw unresolved(stage, target);
  const inScope = (field: Field) => context(c, operation, field) === wanted.scope;
  const combinedInScope = (field: Field, combined: NonNullable<Field['combined']>) =>
    context(c, operation, { scopes: combined.scopes, holder: field.holder }) === wanted.scope;
  const lists = rows ? 1 : 0;
  // Every description of each value. Schemas in a combination or a condition describe the same value.
  const described = new Map<object, Field[]>();
  for (const field of searched) {
    const known = described.get(field.value);
    if (known) known.push(field);
    else described.set(field.value, [field]);
  }
  const historyOf = (value: object) =>
    new Set(described.get(value)!.flatMap(({ earlier, otherEarlier, branchEarlier, combined }) => [
      ...earlier ?? [],
      ...otherEarlier ?? [],
      ...branchEarlier ?? [],
      ...combined?.earlier ?? [],
    ]));
  const hasHistory = (value: object) => accepts(wanted, [...historyOf(value)]);
  // What a split description says, if any part of it states the scope. With an earlier label on either
  // side, this is enough to compete. The types and units of the parts could hide a value that fits.
  const words = new Map<object, { history: Set<string>; titles: Set<string> } | undefined>();
  const splitWords = (value: object) => {
    if (words.has(value)) return words.get(value);
    const parts = described.get(value)!;
    const split = value !== fields[0].value && parts[0].lists === lists
      && (parts.length > 1 || parts[0].combined !== undefined)
      && parts.some(part =>
        inScope(part) || part.scopes.includes(wanted.scope)
        || part.combined?.scopes.includes(wanted.scope)
      );
    const found = split
      ? {
        history: historyOf(value),
        titles: new Set(parts.flatMap(({ label, combined }) => [
          ...label === undefined ? [] : [label],
          ...combined?.titles ?? [],
        ])),
      }
      : undefined;
    words.set(value, found);
    return found;
  };
  const splitRival = (chosen: Field) => {
    const historical = hasHistory(chosen.value);
    return searched.find(({ value }) => {
      const said = value === chosen.value ? undefined : splitWords(value);
      return said && accepts(wanted, [...said.history, ...historical ? said.titles : []]);
    });
  };
  // As for a field written in full, one that cannot be read competes whatever its unit or type. It
  // does not make a removed output live.
  const combinedMatches = (tie = false) =>
    searched.filter(field => {
      const { combined } = field;
      if (!field.path.length || field.lists !== lists || isReference(field) || !combined) {
        return false;
      }
      return accepts(wanted, [...combined.labels, ...combined.earlier ?? []])
        && combinedInScope(field, combined)
        && ((tie && field.unfit)
          || (acceptedValues(wanted)
            ? combined.textual
            : combined.numeric && combined.units.has(wanted.unit)));
    });
  // A part of a number can fit a notice although the whole cannot be read.
  const unfit = new Set(searched.filter(field => field.unfit).map(field => field.value));
  const stillLive = (field: Field) => !!acceptedValues(wanted) || !unfit.has(field.value);
  if (removed && combinedMatches().some(stillLive)) {
    throw new ReadError('invalid_publication', stage, 'removal notice for a live output', {
      target,
    });
  }
  // Compare IDs against the whole reply, without using a nested ID to select or learn a field.
  const withCombinedIds = compared.filter(field =>
    field.combined?.ids.size && combinedInScope(field, field.combined)
  );
  const repeatsCombinedId = (item: Field) => {
    const own = item.combined;
    const scopesMatch = own !== undefined && own.ids.size > 0 && combinedInScope(item, own);
    return withCombinedIds.some(other =>
      item.value !== other.value && (
        item.identity && other.combined!.ids.has(item.identity.id)
        || scopesMatch && [...own.ids].some(id => other.combined!.ids.has(id))
      )
    ) || (scopesMatch
      && compared.some(other =>
        item.value !== other.value && other.identity && own.ids.has(other.identity.id)
        && inScope(other)
      ));
  };
  const named = candidates(
    stage,
    target,
    prior,
    normalize(wanted.label),
    wanted,
    searched,
    removed,
    inScope,
    facts,
    () => operation.operationId,
    wanted.scope,
    // Single values, columns and keys learn apart, so that none can change what another returns. A key
    // matches in one list, which must not settle a tie between that list and another.
    !rows ? 'output' : list ? 'key' : 'column',
    (item, other, name) => {
      const said = item.value === other.value ? undefined : splitWords(other.value);
      const says = (labels: Set<string>) => [...labels].some(label => normalize(label) === name);
      return !!said
        // A contract without a list still learns beside a title that spans a combination.
        && (says(said.history) || says(said.titles) && hasHistory(item.value));
    },
  );
  const scoped = named.filter(({ item }) => context(c, operation, item) === wanted.scope);
  if (!scoped.length) {
    if (removed) throw gone(stage, target);
    throw new ReadError('incompatible_definition', stage, 'incompatible scope', { target });
  }
  // Only fields in the same number of lists compete: none for a single value, and one for a column.
  // This comes after the IDs of the whole reply are compared.
  const eligible = scoped.filter(({ item }) => item.lists === (rows ? 1 : 0))
    .map(match => ({
      ...match,
      repeated: isRepeated(match.item, compared, inScope) || repeatsCombinedId(match.item),
    }));
  // If there is none, what was found cannot be read, but it still decides the refusal.
  const rivals = eligible.length ? eligible : scoped.map(match => ({ ...match, unreadable: true }));
  const reason = 'incompatible representation';
  // A split description can be a rival only after an ordinary match has made the read possible.
  const withCombinedRival = (found: typeof eligible): typeof eligible => {
    const [choice, ...others] = found;
    if (others.length || choice.basis === 'id' || choice.repeated) return found;
    const rival = splitRival(choice.item)
      ?? combinedMatches(true).find(field => field.value !== choice.item.value);
    return rival ? [...found, { ...choice, item: rival, unreadable: true }] : found;
  };
  const values = acceptedValues(wanted);
  if (!values) {
    return withCombinedRival(readable(
      stage,
      target,
      rivals,
      removed,
      reason,
      ({ item }) => item.type !== undefined && wanted.unit !== null && item.units.has(wanted.unit),
    ));
  }
  // Text that is still there contradicts its notice, even if it cannot be read. Validation refuses it.
  const live = (rows ? eligible : scoped)
    .filter(({ item }) => item.textual && !isReference(item));
  if (removed && live.length) return live;
  // All text competes, whatever it lists. A list changes more often than a unit, so choosing by it
  // could switch to another field without warning.
  const found = withCombinedRival(
    readable(stage, target, rivals, removed, reason, ({ item }) => item.textual),
  );
  const [{ item: { values: listed } }, ...others] = found;
  if (!others.length && !listed?.some(value => values.includes(value))) {
    throw new ReadError(
      'incompatible_definition',
      stage,
      listed ? 'no accepted value is listed' : reason,
      { target },
    );
  }
  return found;
}
