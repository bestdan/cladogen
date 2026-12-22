import type { Binding, Publication } from './contract';
import { validate } from './engine';
import type { Prior, Requirement } from './evidence';
import { propose } from './propose';

// Publications, requirements and bindings are plain JSON. Evidence also owns sets.
function copyJson<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}
function copyPrior(prior: Prior): Prior {
  return new Map(
    [...prior].map(([key, m]) => [key, { ...m, labels: [...m.labels], scopes: new Set(m.scopes) }]),
  );
}
function utf8Length(text: string) {
  let bytes = 0;
  for (const char of text) {
    const point = char.codePointAt(0)!;
    bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
  }
  return bytes;
}

export type Request = ReturnType<typeof validate>['request'] & {
  provider: string;
  expectedRevision: string;
};
export type Provider = {
  discover(): Publication;
  dispatch(request: Request): { revision?: string; body?: unknown };
};

export function offline(current: () => Publication, execute: (request: Request) => unknown) {
  let executions = 0;
  return {
    discover: current,
    get executions() {
      return executions;
    },
    dispatch(request: Request) {
      const { title, version: revision } = current().info;
      if (request.provider !== title) throw new Error('unauthorized provider');
      if (revision !== request.expectedRevision) return { revision };
      executions++;
      return { revision, body: execute(request) };
    },
  };
}

type Entry = { caller: Requirement; binding: Binding; meanings: Prior };
type State = {
  doc?: Publication;
  rejected: Set<string>;
  prior: Prior;
  entries: Map<string, Entry>;
};

// Provider state owns exactly one discovered revision. Each entry carries the
// versions of just the elements it used, so unrelated changes need no repair.
export function session(proposer = propose) {
  const providers = new Map<string, State>();
  const counts = {
    discoveries: 0,
    discoveryBytes: 0,
    lookups: 0,
    hits: 0,
    proposals: 0,
    revalidations: 0,
    evictions: 0,
    dispatches: 0,
  };

  function discover(name: string, source: Provider) {
    const doc = copyJson(source.discover());
    counts.discoveries++;
    counts.discoveryBytes += utf8Length(JSON.stringify(doc));
    if (doc.info.title !== name || !doc.info.version) throw new Error('invalid discovery');
    return doc;
  }

  function refresh(name: string, state: State, source: Provider) {
    const entries = state.entries;
    // A failed discovery must leave the old document unusable. Keep its
    // entries quarantined until a later discovery can revalidate them.
    state.doc = undefined;
    const doc = discover(name, source);
    state.doc = doc;
    state.rejected.clear();
    state.entries = new Map();
    for (const [key, entry] of entries) {
      counts.revalidations++;
      const binding = { ...entry.binding, revision: doc.info.version };
      try {
        const checked = validate(entry.caller, doc, state.prior, binding);
        state.entries.set(key, { ...entry, binding, meanings: checked.identities });
      } catch {
        counts.evictions++;
      }
    }
    return doc;
  }

  function read(name: string, source: Provider, caller: Requirement) {
    if (!caller.allowedProviders.includes(name)) throw new Error('unauthorized provider');
    const c = copyJson(caller);
    let state = providers.get(name);
    if (!state) {
      state = { rejected: new Set(), prior: new Map(), entries: new Map() };
      providers.set(name, state);
    }
    const lookup = JSON.stringify(c);
    // A rejected requirement may never reach dispatch to learn about drift.
    // Only a later attempt for this requirement forces another discovery.
    const doc = state.doc && !state.rejected.has(lookup) ? state.doc : refresh(name, state, source);
    const { prior, entries } = state;
    const parts: [string, Entry][] = [];
    let checked: ReturnType<typeof validate>;
    try {
      // Each output has its own dependency set. Validate the assembled binding
      // again before dispatch so independently proposed pieces cannot disagree.
      for (const wanted of c.outputs) {
        const single = { ...c, outputs: [wanted] };
        const key = JSON.stringify(single);
        counts.lookups++;
        let entry = entries.get(key);
        if (
          entry
          && [...entry.meanings].every(([id, m]) =>
            !prior.has(id) || prior.get(id)?.version === m.version
          )
        ) {
          counts.hits++;
        } else {
          counts.proposals++;
          const binding = proposer(
            copyJson(single),
            copyJson(doc),
            copyPrior(prior),
          );
          const checked = validate(single, doc, prior, binding);
          entry = {
            caller: single,
            binding: copyJson(binding),
            meanings: checked.identities,
          };
        }
        parts.push([key, entry]);
      }
      if (!parts.length) throw new Error('missing selection');
      const first = parts[0][1].binding;
      const binding: Binding = {
        ...first,
        outputs: [first.outputs[0], ...parts.slice(1).map(([, e]) => e.binding.outputs[0])],
      };
      if (!caller.allowedProviders.includes(name)) throw new Error('unauthorized provider');
      if (JSON.stringify(caller) !== JSON.stringify(c)) {
        throw new Error('caller changed during proposal');
      }
      checked = validate(caller, doc, prior, binding);
    } catch (error) {
      state.rejected.add(lookup);
      throw error;
    }
    counts.dispatches++;
    const reply = source.dispatch({
      ...checked.request,
      provider: name,
      expectedRevision: doc.info.version,
    });
    if (reply.revision !== doc.info.version) {
      refresh(name, state, source);
      throw new Error('stale revision');
    }
    const values = checked.decode(reply.body);
    for (const [id, meaning] of checked.identities) prior.set(id, meaning);
    for (const [key, entry] of parts) entries.set(key, entry);
    return values;
  }
  return { read, counts };
}
