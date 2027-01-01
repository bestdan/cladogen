import type { OpenApiDocument } from './contract';
import { decodeValue, type Row } from './decode';
import {
  forOneRead,
  type Operation,
  operationElements,
  removedOperations,
  replySource,
} from './document';
import { chooser, recorder, requireNames } from './engine';
import { type FailureCode, type FailureStage, type FailureTarget, ReadError } from './errors';
import {
  isSeries,
  type MixedCapability,
  type MixedRequirement,
  outputs,
  type Prior,
  type Requirement,
  requireValue,
  type SeriesOutput,
  type Wanted,
} from './evidence';
import { decodeSeries, selectSeries } from './series';

// What a host wants from an operation that it calls itself. It names the operation, because it has
// already chosen what to call, and Cladogen never sees the inputs.
export type HeldRequirement = Pick<Requirement, 'contexts' | 'outputs'> & { operationId: string };
export type HeldMixedRequirement =
  & Pick<MixedRequirement, 'contexts' | 'outputs'>
  & { operationId: string };
// Wider again, so that only a caller that may ask for a series has to expect rows.
export type HeldSeriesRequirement =
  & Omit<HeldMixedRequirement, 'outputs'>
  & { outputs: (Wanted | SeriesOutput)[] };

const target: FailureTarget = { kind: 'operation' };
function refuse(code: FailureCode, reason: string): never {
  throw new ReadError(code, 'validate', reason, { target });
}

export function findCalledOperation(operationId: string, doc: OpenApiDocument) {
  // A caller without type checking could otherwise match an operation that publishes no ID.
  if (typeof operationId !== 'string') refuse('invalid_request', 'operation ID is not text');
  const elements = operationElements('validate', doc);
  const [found, ...others] = elements.filter(o => o.operationId === operationId);
  if (others.length) refuse('invalid_publication', 'duplicate operation ID');
  if (removedOperations(doc).some(notice => notice.operationIds.includes(operationId))) {
    if (found) refuse('invalid_publication', 'removal notice for a live operation');
    refuse('removed', 'removed operation');
  }
  // Another operation with this ID could be there.
  if (elements.some(o => o.skipped === 'reference')) {
    refuse('invalid_publication', 'unresolved reference for operation');
  }
  if (!found) refuse('no_match', 'unresolved operation');
  const { identity } = found;
  if (identity && elements.some(o => o !== found && o.identity?.id === identity.id)) {
    refuse('invalid_publication', 'duplicate identity');
  }
  return found;
}

// Neither the method nor the parameters matter, because the host has dealt with them.
export function calledOperation(operationId: string, doc: OpenApiDocument) {
  const { route, body, identity } = findCalledOperation(operationId, doc);
  const operation: Operation = { doc, route, operationId, parameters: [], ...replySource(body) };
  return { operation, identity };
}

// The output checks of an ordinary read, for an operation that Cladogen does not call.
export function selectOutputs(wanted: HeldSeriesRequirement, doc: OpenApiDocument, prior: Prior) {
  doc = forOneRead(doc);
  return selectCalledOutputs(wanted, calledOperation(wanted.operationId, doc), prior);
}

export function selectCalledOutputs(
  wanted: HeldSeriesRequirement,
  { operation, identity }: ReturnType<typeof calledOperation>,
  prior: Prior,
) {
  const { identities, record } = recorder(prior);
  if (identity) {
    // An ordinary read ties an ID to the caller's label for the operation, and there is none here.
    // So this ID is learned apart, but a version learned either way counts.
    const [key, ordinary] = ['called', 'operation'].map(kind =>
      JSON.stringify([kind, identity.id])
    );
    if ([key, ordinary].some(k => prior.has(k) && prior.get(k)?.version !== identity.version)) {
      refuse('incompatible_definition', 'incompatible meaning version');
    }
    record(target, { key, identity, role: operation.operationId, labels: [] });
  }
  const c: MixedCapability = {
    operation: operation.operationId,
    contexts: wanted.contexts,
    inputs: {},
    mediaType: 'application/json',
    outputs: [],
  };
  // Every single value is found before any is settled, as in a proposal.
  const matched = wanted.outputs.map(output => {
    if (isSeries(output)) return { output };
    requireValue('validate', output);
    return { output, live: outputs('validate', c, operation, output, prior) };
  });
  requireNames(wanted.outputs);
  const choose = chooser(c, operation, record);
  const selections = matched.map(({ output, live }) => {
    const { name } = output;
    if (!live) return { name, series: selectSeries(c, operation, output, prior, choose) };
    // Take the first match. A tie is refused.
    const target: FailureTarget = { kind: 'output', name };
    return { name, target, ...choose(output, live, live[0].item.path, target) };
  });
  return {
    identities,
    selections,
    decode: (body: unknown, stage: FailureStage): Record<string, Row[string] | Row[]> =>
      Object.fromEntries(selections.map(selected => [
        selected.name,
        selected.series
          ? decodeSeries(body, selected.series, stage)
          : decodeValue(body, selected.selection, stage, selected.target),
      ])),
  };
}
