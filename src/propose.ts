import type { Alias } from './catalog';
import type { Binding, Publication, SeriesBinding } from './contract';
import { documentInfo, forOneRead, openOperation, type Operation } from './document';
import { chooser, recorder, validateCall } from './engine';
import { type FailureTarget, ReadError } from './errors';
import {
  type Capability,
  isSeries,
  type MixedCapability,
  operations,
  outputs,
  parameters,
  type Prior,
  type Requirement,
  requireValue,
} from './evidence';
import { locate, selectSeries } from './series';

// Its type names only requests for numbers, so that whatever was written to match it still does. It
// takes a request for text or a series too, and then answers as a `SeriesBinding`.
export function propose(c: Requirement, doc: Publication, prior: Prior): Binding {
  if (!c.allowedProviders.includes(documentInfo('propose', doc).title)) {
    throw new ReadError('permission_denied', 'propose', 'unauthorized provider');
  }
  doc = forOneRead(doc);
  const { operation, call } = proposeCall(c, doc, prior);
  try {
    return { ...call, outputs: proposeOutputs(c, doc, operation, prior) as Binding['outputs'] };
  } catch (error) {
    // The first candidate may be the wrong operation, and then its notice says nothing about this
    // read. Any fault that validation would find in the operation or inputs comes first.
    if (error instanceof ReadError && error.code === 'removed') validateCall(c, doc, prior, call);
    throw error;
  }
}
export function assemble(c: Capability, doc: Publication, prior: Prior, facts?: Alias[]): Binding {
  doc = forOneRead(doc);
  const { operation, call } = proposeCall(c, doc, prior, facts);
  const outputs = proposeOutputs(c, doc, operation, prior, facts) as Binding['outputs'];
  return { ...call, outputs };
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
    doc,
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
  doc: Publication,
  operation: Operation,
  prior: Prior,
  facts?: Alias[],
): SeriesBinding['outputs'] {
  const selections = c.outputs.map(wanted => {
    if (isSeries(wanted)) {
      // A tie can't wait for validation here, because the key is looked for only in the list with the
      // other columns. So this selects as validation does, and names that stage in a refusal.
      const choose = chooser(c, operation, recorder(prior).record);
      return locate(wanted, selectSeries(c, doc, operation, wanted, prior, choose));
    }
    requireValue('propose', wanted);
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
