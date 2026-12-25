import type { Binding, Identity, Publication } from './contract';
import { documentInfo } from './document';
import { ReadError } from './errors';
import type { Capability, Requirement } from './evidence';
import { normalize } from './evidence';
import { assemble } from './propose';

export type Alias = Identity & {
  provider: string;
  contractVersion: string;
  operationId: string;
  alias: string;
} & ({ kind: 'operation' | 'input' } | { kind: 'output'; scope: string | null });

export type Answer = { binding: Binding; facts: Alias[] };
export type Catalog = (query: Capability) => Answer | null;

// Project each nested record explicitly. Structural typing alone would
// allow values and extra application properties through this boundary.
export function symbolic(c: Requirement): Capability {
  return {
    operation: c.operation,
    operationAliases: c.operationAliases,
    contexts: c.contexts,
    inputs: Object.fromEntries(
      Object.entries(c.inputs).map((
        [role, { label, aliases, type, format }],
      ) => [role, { label, aliases, type, format }]),
    ),
    mediaType: c.mediaType,
    outputs: c.outputs.map(({ name, label, aliases, scope, type, unit }) => ({
      name,
      label,
      aliases,
      scope,
      type,
      unit,
    })),
  };
}

export function catalog(doc: Publication, definitions: Alias[]): Catalog {
  return query => {
    try {
      const { title, version } = documentInfo('propose', doc);
      const requested = (label: string, aliases: string[] | undefined, alias: string) =>
        [label, ...aliases ?? []].some(word => normalize(word) === normalize(alias));
      const facts = definitions.filter(f => {
        if (f.provider !== title || f.contractVersion !== version) return false;
        if (f.kind === 'operation') {
          return requested(query.operation, query.operationAliases, f.alias);
        }
        if (f.kind === 'input') {
          return Object.values(query.inputs).some(i => requested(i.label, i.aliases, f.alias));
        }
        return f.kind === 'output'
          && query.outputs.some(o => o.scope === f.scope && requested(o.label, o.aliases, f.alias));
      });
      if (!facts.length) return null;
      const binding = assemble(query, doc, new Map(), facts);
      return { binding, facts };
    } catch (error) {
      if (error instanceof ReadError) return null;
      throw error;
    }
  };
}
