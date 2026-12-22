import type { Alias } from './catalog';
import type { Binding, Publication } from './contract';
import { only, operations, outputs, parameters, type Prior, type Requirement } from './evidence';

type Request = { method: 'GET'; path: string; query: Record<string, string> };

function exact(value: object, keys: string[], reason: string) {
  if (Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) {
    throw new Error(reason);
  }
}

// A proposed reference must itself be eligible. Labels can authorize a
// reference only when the constraints leave one possible target.
function authorize<T extends { basis: string; key?: string }>(
  choices: T[],
  pointsTo: (candidate: T) => boolean,
  reason: string,
) {
  const selected = only(choices.filter(pointsTo), reason);
  if (selected.basis !== 'id' && choices.length !== 1) throw new Error('ambiguous ' + reason);
  if (selected.key && choices.some(other => other !== selected && other.key === selected.key)) {
    throw new Error('duplicate identity');
  }
  return selected;
}

// Check the supplied locations against the publication. Proposals have no authority
// over the route, input values, or which roles and results are required.
export function validate(
  c: Requirement,
  doc: Publication,
  prior: Prior,
  b: Binding,
  facts: Alias[] = [],
) {
  if (!c.allowedProviders.includes(doc.info.title)) throw new Error('unauthorized provider');
  if (facts.some(f => f.provider !== doc.info.title || f.revision !== doc.info.version)) {
    throw new Error('invalid catalog publication');
  }
  exact(b, ['provider', 'revision', 'operationId', 'inputs', 'outputs'], 'invalid binding');
  if (b.provider !== doc.info.title) throw new Error('unauthorized provider');
  const op = authorize(
    operations(c, doc, prior, facts),
    ({ item }) => item[1].get.operationId === b.operationId,
    'unauthorized operation',
  );
  const [route, { get }] = op.item;
  if (
    !doc.info.version || b.revision !== doc.info.version
    || Object.values(doc.paths).filter(p => p.get.operationId === b.operationId).length !== 1
  ) throw new Error('unauthorized operation');

  const identities: Prior = new Map();
  const placements = new Set<string>();
  function record(
    { key, identity, role, labels }: {
      key?: string;
      identity?: { version: string };
      role: string;
      labels: string[];
    },
    scope?: string,
  ) {
    if (key && identity) {
      const placement = JSON.stringify([key, scope]);
      if (placements.has(placement)) throw new Error('duplicate identity');
      placements.add(placement);
      const previous = identities.get(key);
      if (previous) {
        if (previous.role !== role) throw new Error('conflicting output identity');
        if (previous.version !== identity.version) throw new Error('incompatible meaning version');
        labels = [...new Set([...previous.labels, ...labels])];
      }
      // Build a fresh history so failed validation or decoding cannot teach a scope.
      const scopes = new Set(previous?.scopes ?? prior.get(key)?.scopes);
      if (scope !== undefined) scopes.add(scope);
      identities.set(key, { role, version: identity.version, labels, scopes });
    }
  }
  record(op);
  const roles = Object.keys(c.inputs);
  exact(b.inputs, roles, 'invalid inputs');
  const used = new Set();
  const query = new Map<string, string>();
  let path = route;
  const proofs = roles.map(role => {
    const location = b.inputs[role];
    exact(location, ['name', 'in'], 'invalid inputs');
    const choice = authorize(
      parameters(c, get, role, prior, facts),
      ({ item }) => item.name === location.name && item.in === location.in,
      'invalid inputs',
    );
    const p = choice.item;
    const value = c.inputs[role].value;
    if (typeof value !== 'string' || used.has(p)) throw new Error('invalid inputs');
    used.add(p);
    record(choice);
    if (p.in === 'query' && !query.has(p.name)) query.set(p.name, value);
    else if (
      p.in === 'path' && path.includes('{' + p.name + '}') && value && value !== '.'
      && value !== '..'
    ) {
      path = path.replace('{' + p.name + '}', encodeURIComponent(value));
    } else throw new Error('invalid inputs');
    return [role, choice.basis];
  });
  if (used.size !== get.parameters.length || /[{}]/.test(path)) {
    throw new Error('incomplete input mapping');
  }

  if (
    !Array.isArray(b.outputs) || !c.outputs.length || b.outputs.length !== c.outputs.length
    || new Set(c.outputs.map(w => w.name)).size !== c.outputs.length
  ) throw new Error('invalid output');
  exact(b.outputs, c.outputs.map((_, i) => String(i)), 'invalid output');
  const selections = c.outputs.map(w => {
    const selected = only(b.outputs.filter(o => o.name === w.name), 'invalid output');
    exact(selected, ['name', 'scope', 'path'], 'invalid output');
    const path = selected.path;
    if (
      !Array.isArray(path) || selected.scope !== w.scope
      || path.some(k => !k || ['__proto__', 'constructor', 'prototype'].includes(k))
    ) throw new Error('invalid output');
    exact(path, Array.from(path.keys(), String), 'invalid output');
    const choice = authorize(
      outputs(c, get, w, prior, facts),
      ({ item }) => item.path.length === path.length && item.path.every((k, i) => k === path[i]),
      'invalid output',
    );
    record(choice, w.scope);
    return { name: w.name, path: choice.item.path, basis: choice.basis };
  });
  const request: Request = { method: 'GET', path, query: Object.fromEntries(query) };
  return {
    request,
    identities,
    usedCatalog: op.basis === 'catalog' || proofs.some(([, basis]) => basis === 'catalog')
      || selections.some(s => s.basis === 'catalog'),
    proof: {
      operation: op.basis,
      inputs: Object.fromEntries(proofs),
      outputs: Object.fromEntries(selections.map(({ name, basis }) => [name, basis])),
    },
    decode(body: unknown): Record<string, number | null> {
      return Object.fromEntries(selections.map(({ name, path }) => {
        let value = body;
        for (const k of path) {
          if (
            !value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, k)
          ) throw new Error('missing output');
          value = (value as Record<string, unknown>)[k];
        }
        if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
          throw new Error('invalid scalar');
        }
        return [name, value];
      }));
    },
  };
}
