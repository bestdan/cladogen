import type { Alias } from './catalog';
import type { Binding, Publication } from './contract';
import { documentInfo, openOperation } from './document';
import { type FailureTarget, ReadError } from './errors';
import {
  type Capability,
  operations,
  outputs,
  parameters,
  type Prior,
  type Requirement,
  requireScope,
} from './evidence';

export function propose(c: Requirement, doc: Publication, prior: Prior) {
  if (!c.allowedProviders.includes(documentInfo('propose', doc).title)) {
    throw new ReadError('permission_denied', 'propose', 'unauthorized provider');
  }
  return assemble(c, doc, prior);
}
export function assemble(c: Capability, doc: Publication, prior: Prior, facts?: Alias[]): Binding {
  const { title, version } = documentInfo('propose', doc);
  // This strategy takes the first candidate in publication order. Ambiguity
  // is a validation error even when a strategy supplies a plausible choice.
  // Catalog evidence must already leave one candidate.
  function select<T>(items: T[], target: FailureTarget) {
    if (facts && items.length > 1) {
      throw new ReadError('ambiguous_match', 'propose', 'ambiguous ' + target.kind, { target });
    }
    return items[0];
  }
  const operation = openOperation(
    'propose',
    select(operations('propose', c, doc, prior, facts), { kind: 'operation' }).item,
  );
  const inputs = Object.fromEntries(
    Object.keys(c.inputs).map(role => {
      const { name, in: location } =
        select(parameters('propose', c, operation, role, prior, facts), {
          kind: 'input',
          name: role,
        }).item;
      return [role, { name, in: location }];
    }),
  );
  const selections = c.outputs.map(wanted => {
    requireScope('propose', wanted);
    const { path } = select(outputs('propose', c, operation, wanted, prior, facts), {
      kind: 'output',
      name: wanted.name,
    }).item;
    return { name: wanted.name, scope: wanted.scope, path };
  });
  if (!selections.length) {
    throw new ReadError('invalid_request', 'propose', 'missing selection');
  }
  return {
    provider: title,
    revision: version,
    operationId: operation.operationId,
    inputs,
    outputs: [selections[0], ...selections.slice(1)],
  };
}
