import type { Alias } from './catalog';
import type { Binding, Publication } from './contract';
import {
  type Capability,
  only,
  operations,
  outputs,
  parameters,
  type Prior,
  type Requirement,
} from './evidence';

// This strategy takes the first candidate in publication order. Ambiguity
// is a validation error even when a strategy supplies a plausible choice.
function first<T>(items: T[], reason: string) {
  if (!items.length) throw new Error(reason);
  return items[0];
}

export function propose(c: Requirement, doc: Publication, prior: Prior) {
  if (!c.allowedProviders.includes(doc.info.title)) throw new Error('unauthorized provider');
  return assemble(c, doc, prior);
}
export function assemble(c: Capability, doc: Publication, prior: Prior, facts?: Alias[]): Binding {
  const select = facts ? only : first;
  const [, { get }] = select(operations(c, doc, prior, facts), 'unauthorized operation').item;
  const inputs = Object.fromEntries(
    Object.keys(c.inputs).map(role => {
      const { name, in: location } =
        select(parameters(c, get, role, prior, facts), 'unresolved input').item;
      return [role, { name, in: location }];
    }),
  );
  const selections = c.outputs.map(wanted => {
    const { path } =
      select(outputs(c, get, wanted, prior, facts), 'incompatible or ambiguous representation')
        .item;
    return { name: wanted.name, scope: wanted.scope, path };
  });
  if (!selections.length) throw new Error('missing selection');
  return {
    provider: doc.info.title,
    revision: doc.info.version,
    operationId: get.operationId,
    inputs,
    outputs: [selections[0], ...selections.slice(1)],
  };
}
