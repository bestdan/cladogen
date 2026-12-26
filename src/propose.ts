import type { Alias } from './catalog';
import type { Binding, Publication } from './contract';
import { documentInfo, openOperation, type Operation } from './document';
import { validateCall } from './engine';
import { type FailureTarget, ReadError } from './errors';
import {
  type Capability,
  type MixedCapability,
  operations,
  outputs,
  parameters,
  type Prior,
  type Requirement,
  requireScope,
} from './evidence';

// Its type names only requests for numbers, so that whatever was written to match it still does. It
// takes a request for text too.
export function propose(c: Requirement, doc: Publication, prior: Prior) {
  if (!c.allowedProviders.includes(documentInfo('propose', doc).title)) {
    throw new ReadError('permission_denied', 'propose', 'unauthorized provider');
  }
  const { operation, call } = proposeCall(c, doc, prior);
  try {
    return { ...call, outputs: proposeOutputs(c, operation, prior) };
  } catch (error) {
    // The first candidate may be the wrong operation, and then its notice says nothing about this
    // read. Any fault that validation would find in the operation or inputs comes first.
    if (error instanceof ReadError && error.code === 'removed') validateCall(c, doc, prior, call);
    throw error;
  }
}
export function assemble(c: Capability, doc: Publication, prior: Prior, facts?: Alias[]): Binding {
  const { operation, call } = proposeCall(c, doc, prior, facts);
  return { ...call, outputs: proposeOutputs(c, operation, prior, facts) };
}

// This strategy takes the first candidate in publication order. Ambiguity
// is a validation error even when a strategy supplies a plausible choice.
// Catalog evidence must already leave one candidate.
function select<T>(items: T[], target: FailureTarget, facts?: Alias[]) {
  if (facts && items.length > 1) {
    throw new ReadError('ambiguous_match', 'propose', 'ambiguous ' + target.kind, { target });
  }
  return items[0];
}

function proposeCall(c: MixedCapability, doc: Publication, prior: Prior, facts?: Alias[]) {
  const { title, version } = documentInfo('propose', doc);
  const operation = openOperation(
    'propose',
    select(operations('propose', c, doc, prior, facts), { kind: 'operation' }, facts).item,
  );
  const inputs = Object.fromEntries(
    Object.keys(c.inputs).map(role => {
      const { name, in: location } =
        select(parameters('propose', c, operation, role, prior, facts), {
          kind: 'input',
          name: role,
        }, facts).item;
      return [role, { name, in: location }];
    }),
  );
  const { operationId } = operation;
  return { operation, call: { provider: title, contractVersion: version, operationId, inputs } };
}

function proposeOutputs(
  c: MixedCapability,
  operation: Operation,
  prior: Prior,
  facts?: Alias[],
): Binding['outputs'] {
  const selections = c.outputs.map(wanted => {
    requireScope('propose', wanted);
    const { path } = select(outputs('propose', c, operation, wanted, prior, facts), {
      kind: 'output',
      name: wanted.name,
    }, facts).item;
    return { name: wanted.name, scope: wanted.scope, path };
  });
  if (!selections.length) {
    throw new ReadError('invalid_request', 'propose', 'missing selection');
  }
  return [selections[0], ...selections.slice(1)];
}
