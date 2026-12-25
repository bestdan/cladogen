import type { OpenApiDocument } from './contract';
import { type Operation, operationElements, removedOperations, replySource } from './document';
import { recorder, validateOutputs } from './engine';
import { type FailureCode, type FailureTarget, ReadError } from './errors';
import {
  type MixedCapability,
  type MixedRequirement,
  outputs,
  type Prior,
  type Requirement,
  requireScope,
} from './evidence';

// What a host wants from an operation that it calls itself. It names the operation, because it has
// already chosen what to call, and Cladogen never sees the inputs.
export type HeldRequirement = Pick<Requirement, 'contexts' | 'outputs'> & { operationId: string };
export type HeldMixedRequirement =
  & Pick<MixedRequirement, 'contexts' | 'outputs'>
  & { operationId: string };

const target: FailureTarget = { kind: 'operation' };
function refuse(code: FailureCode, reason: string): never {
  throw new ReadError(code, 'validate', reason, { target });
}

// Neither the method nor the parameters matter, because the host has dealt with them.
function calledOperation(operationId: string, doc: OpenApiDocument) {
  // A caller without type checking could otherwise match an operation that publishes no ID.
  if (typeof operationId !== 'string') refuse('invalid_request', 'operation ID is not text');
  const elements = operationElements('validate', doc);
  const [found, ...others] = elements.filter(o => o.operationId === operationId);
  if (others.length) refuse('invalid_publication', 'duplicate operation ID');
  if (removedOperations(doc).some(notice => notice.operationIds.includes(operationId))) {
    if (found && found.skipped !== 'reference') {
      refuse('invalid_publication', 'removal notice for a live operation');
    }
    refuse('removed', 'removed operation');
  }
  if (found ? found.skipped === 'reference' : elements.some(o => o.skipped === 'reference')) {
    refuse('invalid_publication', 'unresolved reference for operation');
  }
  if (!found) refuse('no_match', 'unresolved operation');
  const { route, body, identity } = found;
  if (identity && elements.some(o => o !== found && o.identity?.id === identity.id)) {
    refuse('invalid_publication', 'duplicate identity');
  }
  const operation: Operation = { route, operationId, parameters: [], ...replySource(body) };
  return { operation, identity };
}

// The output checks of an ordinary read, for an operation that Cladogen does not call.
export function selectOutputs(wanted: HeldMixedRequirement, doc: OpenApiDocument, prior: Prior) {
  const { operation, identity } = calledOperation(wanted.operationId, doc);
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
    outputs: wanted.outputs,
  };
  // As in a proposal, take the first candidate. Validation refuses a tie.
  const proposed = c.outputs.map(output => {
    requireScope('validate', output);
    const [{ item }] = outputs('validate', c, operation, output, prior);
    return { name: output.name, scope: output.scope, path: item.path };
  });
  return { identities, ...validateOutputs(c, operation, prior, proposed, record) };
}
