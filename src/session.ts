import type { OpenApiDocument, Publication, SeriesBinding } from './contract';
import type { Row } from './decode';
import { documentInfo, forOneRead } from './document';
import { validate, type ValidatedSeries } from './engine';
import { ReadError } from './errors';
import type { MixedRequirement, Prior, Requirement, SeriesRequirement } from './evidence';
import { propose } from './propose';
import {
  type HeldMixedRequirement,
  type HeldRequirement,
  type HeldSeriesRequirement,
  selectOutputs,
} from './reply';

// Publications, requirements and bindings are plain JSON. Evidence also owns sets.
function copyJson<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}
function copyPrior(prior: Prior): Prior {
  return new Map(
    [...prior].map(([key, m]) => [key, { ...m, labels: [...m.labels], scopes: new Set(m.scopes) }]),
  );
}
// An entry serves many reads, so it keeps no read's values. The placeholder is safe in any
// parameter, so revalidating the entry depends only on its structure.
function withoutValues(c: SeriesRequirement): SeriesRequirement {
  return {
    ...c,
    inputs: Object.fromEntries(
      Object.entries(c.inputs).map(([role, input]) => [role, { ...input, value: 'any' }]),
    ),
  };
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
  expectedContractVersion: string;
};
export type Provider = {
  discover(): Publication;
  dispatch(request: Request): { contractVersion?: string; body?: unknown };
};

// A reply to a call that the host made, and the contract version it names.
export type HeldReply = { contractVersion?: string; body?: unknown };
export type AsyncProvider = {
  discover(): Publication | Promise<Publication>;
  dispatch(request: Request): HeldReply | Promise<HeldReply>;
};
export type UpdateSource = {
  discover(knownVersion?: string): Publication | 'unchanged' | Promise<Publication | 'unchanged'>;
};
export type UpdateResult = { changed: boolean; kept: number; dropped: number };

export type CancelSignal = {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
};
type ReadAsyncOptions = { signal?: CancelSignal };

function stopIfCancelled(signal?: CancelSignal) {
  if (signal?.aborted) throw signal.reason;
}

function until<T>(
  work: (done: () => void) => Promise<T>,
  signal?: CancelSignal,
  onCancel?: () => void,
) {
  return new Promise<T>((resolve, reject) => {
    let waiting = true;
    const done = () => {
      if (!waiting) return;
      waiting = false;
      signal?.removeEventListener('abort', cancel);
    };
    const cancel = () => {
      if (!waiting || !signal?.aborted) return;
      done();
      onCancel?.();
      reject(signal.reason);
    };
    signal?.addEventListener('abort', cancel);
    if (signal?.aborted) cancel();
    // Observe even the work that outlives its read, so its rejection is handled.
    void work(done).then(
      value => {
        done();
        resolve(value);
      },
      error => {
        done();
        reject(error);
      },
    );
  });
}

export function offline(current: () => Publication, execute: (request: Request) => unknown) {
  let executions = 0;
  return {
    discover: current,
    get executions() {
      return executions;
    },
    dispatch(request: Request) {
      const { title, version: contractVersion } = current().info;
      if (request.provider !== title) throw new Error('unexpected provider identity');
      if (contractVersion !== request.expectedContractVersion) return { contractVersion };
      executions++;
      return { contractVersion, body: execute(request) };
    },
  };
}

// A provider that declines a request made from another contract version sends no body, or null.
function hasBody({ body }: { body?: unknown }) {
  return body !== undefined && body !== null;
}

type Entry = { caller: SeriesRequirement; binding: SeriesBinding; meanings: Prior };
type Selection = { parts: [string, Entry][]; checked: ValidatedSeries };
// The result is absent if the session was left without a usable contract.
type Download = {
  result: Promise<UpdateResult | undefined>;
  waiting: number;
  updating: boolean;
  doubted?: boolean;
};
type State = {
  doc?: Publication; // The contract in force, retained if discovery fails.
  download?: Download;
  usable: boolean;
  rejected: Set<string>;
  prior: Prior;
  entries: Map<string, Entry>;
};
type DiscoveryStage = 'discover' | 'refresh';
const maxRejected = 1000;

// Provider state owns exactly one discovered contract version. Each entry carries the
// versions of just the elements it used, so unrelated changes need no repair. A proposer that answers
// only with single values can keep the type of `propose`.
export function session(
  proposer: (...asked: Parameters<typeof propose>) => SeriesBinding = propose,
) {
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

  function stateOf(name: string) {
    let state = providers.get(name);
    if (!state) {
      state = { usable: false, rejected: new Set(), prior: new Map(), entries: new Map() };
      providers.set(name, state);
    }
    return state;
  }

  function discover(name: string, source: Provider, stage: DiscoveryStage) {
    let doc: Publication;
    try {
      doc = copyJson(source.discover() ?? null);
    } catch (cause) {
      throw new ReadError('provider_failed', stage, 'discovery failed', { cause });
    }
    return checkDiscovery(name, doc, stage);
  }

  function checkDiscovery(name: string, doc: Publication, stage: DiscoveryStage) {
    counts.discoveries++;
    counts.discoveryBytes += utf8Length(JSON.stringify(doc));
    if (documentInfo(stage, doc).title !== name) {
      throw new ReadError('invalid_publication', stage, 'invalid publication identity');
    }
    return doc;
  }

  // An answer that a source gives after this may be about the time before it.
  function distrust(state: State) {
    state.usable = false;
    if (state.download) state.download.doubted = true;
  }

  function refresh(
    name: string,
    state: State,
    source: Provider,
    stage: DiscoveryStage,
  ) {
    const entries = state.entries;
    // A failed discovery must leave the old document unusable. Keep its
    // entries quarantined until a later discovery can revalidate them.
    distrust(state);
    return adopt(state, discover(name, source, stage), entries);
  }

  function unchanged({ usable, entries }: State): UpdateResult | undefined {
    return usable ? { changed: false, kept: entries.size, dropped: 0 } : undefined;
  }

  function startDownload(name: string, state: State, source: UpdateSource, updating: boolean) {
    const before = state.doc;
    const known = updating ? before?.info.version : undefined;
    // Register the download before calling the host, which can start another read.
    let start!: () => void;
    const incoming = new Promise<Publication | 'unchanged'>((resolve, reject) => {
      start = () => {
        try {
          resolve(known === undefined ? source.discover() : source.discover(known));
        } catch (cause) {
          reject(cause);
        }
      };
    });
    const wanted = () => state.download === shared;
    // The source may have answered before a reply named another version.
    const confirm = () => {
      if (!shared.doubted) state.usable = true;
    };
    async function receive() {
      try {
        let found: Publication;
        try {
          const doc = await incoming;
          if (!wanted()) return unchanged(state);
          if (known !== undefined && doc === 'unchanged') {
            if (state.doc === before) confirm();
            return unchanged(state);
          }
          found = copyJson(doc ?? null) as Publication;
        } catch (cause) {
          throw new ReadError('provider_failed', 'discover', 'discovery failed', { cause });
        }
        if (!wanted()) return unchanged(state);
        checkDiscovery(name, found, 'discover');
        // A synchronous read may have installed another contract while this one waited.
        if (state.doc !== before) return unchanged(state);
        if (shared.updating && found.info.version === before?.info.version) {
          confirm();
          return unchanged(state);
        }
        const previous = state.entries.size;
        adopt(state, found, state.entries, shared.updating);
        return { changed: true, kept: state.entries.size, dropped: previous - state.entries.size };
      } catch (error) {
        if (!wanted()) return unchanged(state);
        // No reply has shown that the contract is out of date, so a failed update leaves it as it is.
        if (!shared.updating && state.doc === before) state.usable = false;
        throw error;
      } finally {
        if (wanted()) delete state.download;
      }
    }
    const shared: Download = { result: receive(), waiting: 0, updating };
    return { shared, start };
  }

  async function download(
    name: string,
    state: State,
    source: UpdateSource,
    stage: DiscoveryStage | 'update',
    signal?: CancelSignal,
  ) {
    stopIfCancelled(signal);
    let shared = state.download;
    let start;
    if (!shared) {
      ({ shared, start } = startDownload(name, state, source, stage === 'update'));
      state.download = shared;
    }
    const joined = shared;
    if (stage === 'update') joined.updating = true;
    joined.waiting++;
    const result = until(() => joined.result, signal, () => {
      // Drop the last waiter during abort so even a read started by the same abort can move on.
      if (--joined.waiting === 0 && state.download === joined) delete state.download;
    });
    start?.();
    try {
      return await result;
    } catch (error) {
      stopIfCancelled(signal);
      // The same download can serve a new read and a read that already dispatched.
      if (stage === 'refresh' && error instanceof ReadError) {
        throw new ReadError(
          error.code,
          stage,
          error.message,
          error.code === 'provider_failed'
            ? { cause: error.cause }
            : {},
        );
      }
      throw error;
    }
  }

  async function update(name: string, source: UpdateSource): Promise<UpdateResult> {
    try {
      const state = stateOf(name);
      const result = await download(name, state, source, 'update');
      // A synchronous read may have found the contract out of date just after the download ended.
      if (!result || !state.usable) throw new Error('the update left no usable contract');
      return { ...result };
    } catch (cause) {
      if (cause instanceof ReadError && cause.code === 'provider_failed') throw cause;
      throw new ReadError('provider_failed', 'discover', 'discovery failed', { cause });
    }
  }

  // Puts a contract that has arrived in force, and keeps the entries that still hold under it.
  function adopt(state: State, found: Publication, entries: State['entries'], updating = false) {
    state.doc = found;
    state.usable = true;
    const doc = forOneRead(found);
    state.rejected.clear();
    state.entries = new Map();
    for (const [key, entry] of entries) {
      counts.revalidations++;
      const binding = { ...entry.binding, contractVersion: doc.info.version };
      try {
        const checked = validate(entry.caller, doc, state.prior, binding);
        state.entries.set(key, { ...entry, binding, meanings: checked.identities });
      } catch (error) {
        if (error instanceof ReadError) counts.evictions++;
        // An unexpected fault says nothing about this entry's meaning, and must
        // not block unrelated reads. If the contract version changed, the entry's old one
        // forces a new proposal. If not, validation before dispatch still applies.
        // Either way a read that needs the faulty part meets the fault itself.
        // An update drops the entry, because it reports as kept only those that passed.
        else if (!updating) state.entries.set(key, entry);
      }
    }
    return doc;
  }

  function contractForRead(state: State, lookup: string) {
    if (!state.doc || !state.usable) return undefined;
    // A rejected requirement may never reach dispatch to learn about drift.
    // Only a later attempt for this requirement, values included, forces another
    // discovery. So does a full set. Dropping old attempts instead could leave a
    // caller that cycles through many values refused forever.
    return state.rejected.size < maxRejected && !state.rejected.has(lookup)
      ? forOneRead(state.doc)
      : undefined;
  }

  function select(
    name: string,
    caller: SeriesRequirement,
    c: SeriesRequirement,
    doc: Publication,
    prior: Prior,
    entries: State['entries'],
    reuse = true,
  ): Selection {
    const shape = withoutValues(c);
    const parts: Selection['parts'] = [];
    let reused = false;
    // Each output has its own dependency set. Validate the assembled binding
    // again before dispatch so independently proposed pieces cannot disagree.
    for (const wanted of c.outputs) {
      const single = { ...c, outputs: [wanted] };
      const general = { ...shape, outputs: [wanted] };
      // The built-in proposer cannot see values, so one binding serves them all.
      // Any other proposer is given them and may refuse some, so ask it about each.
      const key = JSON.stringify(proposer === propose ? general : single);
      counts.lookups++;
      let entry = reuse ? entries.get(key) : undefined;
      if (
        entry && entry.binding.contractVersion === doc.info.version
        && [...entry.meanings].every(([id, m]) =>
          !prior.has(id) || prior.get(id)?.version === m.version
        )
      ) {
        counts.hits++;
        reused = true;
      } else {
        counts.proposals++;
        const binding = proposer(
          // A proposer is given requests for text and series too, if the host makes any.
          copyJson(single) as Requirement,
          // Another one could change what it is given. The built-in one does not.
          proposer === propose ? doc : copyJson(doc),
          copyPrior(prior),
        );
        const checked = validate(single, doc, prior, binding);
        entry = {
          caller: general,
          binding: copyJson(binding),
          meanings: checked.identities,
        };
      }
      parts.push([key, entry]);
    }
    if (!parts.length) {
      throw new ReadError('invalid_request', 'validate', 'missing selection');
    }
    const first = parts[0][1].binding;
    const binding: SeriesBinding = {
      ...first,
      outputs: [first.outputs[0], ...parts.slice(1).map(([, e]) => e.binding.outputs[0])],
    };
    if (!caller.allowedProviders.includes(name)) {
      throw new ReadError('permission_denied', 'validate', 'unauthorized provider');
    }
    if (JSON.stringify(caller) !== JSON.stringify(c)) {
      throw new ReadError('invalid_request', 'validate', 'caller changed during proposal');
    }
    try {
      return { parts, checked: validate(caller, doc, prior, binding) };
    } catch (error) {
      // Reading another output can teach an ID that displaces a reused selection.
      // A new proposal would follow that ID, so make one before refusing.
      if (reused && error instanceof ReadError && error.code === 'invalid_proposal') {
        return select(name, caller, c, doc, prior, entries, false);
      }
      throw error;
    }
  }

  function finishReply(
    reply: HeldReply,
    selected: Selection,
    prior: Prior,
    entries: State['entries'],
    signal?: CancelSignal,
  ) {
    const { parts, checked } = selected;
    const values = checked.decode(reply.body);
    if (signal) stopIfCancelled(signal);
    for (const [id, meaning] of checked.identities) prior.set(id, meaning);
    for (const [key, entry] of parts) entries.set(key, entry);
    return values;
  }

  function matchingReply(
    named: string | undefined,
    doc: Publication,
    sent: string,
    selectAgain: () => Selection,
  ) {
    if (doc.info.version !== named) return undefined;
    // Another read can meet the cause of a failed selection itself.
    let current: Selection;
    try {
      current = selectAgain();
    } catch {
      return undefined;
    }
    if (JSON.stringify(current.checked.request) !== sent) return undefined;
    return current;
  }

  function read(
    name: string,
    source: Provider,
    caller: Requirement,
  ): Record<string, number | null>;
  function read(
    name: string,
    source: Provider,
    caller: MixedRequirement,
  ): Record<string, number | string | null>;
  function read(
    name: string,
    source: Provider,
    caller: SeriesRequirement,
  ): Record<string, number | string | null | Row[]>;
  // Again, because `ReturnType` takes the last one, and hosts wrote types from it before series.
  function read(
    name: string,
    source: Provider,
    caller: MixedRequirement,
  ): Record<string, number | string | null>;
  function read(name: string, source: Provider, caller: SeriesRequirement) {
    if (!caller.allowedProviders.includes(name)) {
      throw new ReadError('permission_denied', 'request', 'unauthorized provider');
    }
    const c = copyJson(caller);
    const state = stateOf(name);
    const lookup = JSON.stringify(c);
    let doc = contractForRead(state, lookup) ?? refresh(name, state, source, 'discover');
    const { prior } = state;
    let { entries } = state;
    let selected: Selection;
    try {
      selected = select(name, caller, c, doc, prior, entries);
    } catch (error) {
      // An unexpected fault counts too. A malformed publication would otherwise
      // be reused forever, because this requirement never reaches dispatch.
      state.rejected.add(lookup);
      throw error;
    }
    // Taken now, because the provider is given the same query object and could change it.
    const sent = JSON.stringify(selected.checked.request);
    counts.dispatches++;
    let reply: ReturnType<Provider['dispatch']>;
    try {
      reply = source.dispatch({
        ...selected.checked.request,
        provider: name,
        expectedContractVersion: doc.info.version,
      });
    } catch (cause) {
      throw new ReadError('provider_failed', 'dispatch', 'dispatch failed', { cause });
    }
    const named = reply?.contractVersion;
    if (named !== doc.info.version) {
      doc = refresh(name, state, source, 'refresh');
      entries = state.entries;
      // The reply already holds what another read would ask for, if the contract that it names asks
      // for it in the same way.
      const current = named === doc.info.version && hasBody(reply)
        ? matchingReply(named, doc, sent, () => select(name, caller, c, doc, prior, entries))
        : undefined;
      if (!current) {
        throw new ReadError('stale_reply', 'dispatch', 'stale contract version');
      }
      selected = current;
    }
    return finishReply(reply, selected, prior, entries);
  }

  function readAsync(
    name: string,
    source: AsyncProvider,
    caller: Requirement,
    options?: ReadAsyncOptions,
  ): Promise<Record<string, number | null>>;
  function readAsync(
    name: string,
    source: AsyncProvider,
    caller: MixedRequirement,
    options?: ReadAsyncOptions,
  ): Promise<Record<string, number | string | null>>;
  function readAsync(
    name: string,
    source: AsyncProvider,
    caller: SeriesRequirement,
    options?: ReadAsyncOptions,
  ): Promise<Record<string, number | string | null | Row[]>>;
  async function readAsync(
    name: string,
    source: AsyncProvider,
    caller: SeriesRequirement,
    { signal }: ReadAsyncOptions = {},
  ) {
    stopIfCancelled(signal);
    const permitted = () => caller.allowedProviders.includes(name);
    if (!permitted()) throw new ReadError('permission_denied', 'request', 'unauthorized provider');
    const c = copyJson(caller);
    const state = stateOf(name);
    const lookup = JSON.stringify(c);
    let doc = contractForRead(state, lookup);
    if (!doc) {
      await download(name, state, source, 'discover', signal);
      stopIfCancelled(signal);
      if (!state.usable || !state.doc) {
        throw new ReadError('stale_reply', 'validate', 'contract is no longer usable');
      }
      doc = forOneRead(state.doc);
    }
    const { prior } = state;
    let selected: Selection;
    try {
      selected = select(name, c, c, doc, prior, state.entries);
    } catch (error) {
      stopIfCancelled(signal);
      state.rejected.add(lookup);
      throw error;
    }
    if (!permitted()) {
      throw new ReadError('permission_denied', 'validate', 'unauthorized provider');
    }
    stopIfCancelled(signal);
    const sent = JSON.stringify(selected.checked.request);
    const version = doc.info.version;
    counts.dispatches++;
    return signal ? until(receive, signal) : receive();

    // Judge the reply in its delivery continuation, before the cancellation wrapper settles.
    async function receive(done?: () => void) {
      try {
        let reply: HeldReply;
        try {
          reply = await source.dispatch({
            ...selected.checked.request,
            provider: name,
            expectedContractVersion: version,
          });
        } catch (cause) {
          throw new ReadError('provider_failed', 'dispatch', 'request failed', { cause });
        }
        stopIfCancelled(signal);

        const stale = () =>
          new ReadError('stale_reply', 'dispatch', 'reply no longer fits the read');
        const named = reply?.contractVersion;
        // A reply from the contract that was used to send it says nothing new.
        if (named !== version && named !== state.doc!.info.version) {
          distrust(state);
          if (!permitted()) throw stale();
          done?.(); // The download listens while this read waits for it.
          await download(name, state, source, 'refresh', signal);
        }
        const current = forOneRead(state.doc!);
        if (named !== version && (!reply || !hasBody(reply))) throw stale();
        const matched = matchingReply(
          named,
          current,
          sent,
          () => select(name, c, c, current, prior, state.entries),
        );
        stopIfCancelled(signal);
        if (!matched || !permitted()) throw stale();
        return finishReply(reply, matched, prior, state.entries, signal);
      } catch (error) {
        // Nothing listens once a refresh ends, so a cancel just after it is found here.
        stopIfCancelled(signal);
        throw error;
      } finally {
        // A later abort cannot change a result that has already taught the session.
        done?.();
      }
    }
  }

  function requireProvider(name: string, doc: OpenApiDocument) {
    if (documentInfo('validate', doc).title !== name) {
      throw new ReadError('invalid_publication', 'validate', 'invalid publication identity');
    }
  }

  // For a host that makes the call itself. Refuses what `readReply` would refuse with this contract,
  // so that the host can find out before it calls. It teaches nothing.
  function checkOutputs(name: string, doc: OpenApiDocument, wanted: HeldSeriesRequirement) {
    requireProvider(name, doc);
    selectOutputs(wanted, doc, stateOf(name).prior);
  }

  // Read a reply that the host already has. It selects again, because another read may have taught
  // an ID since the check. The same reply can be read any number of times.
  function readReply(
    name: string,
    doc: OpenApiDocument,
    wanted: HeldRequirement,
    reply: HeldReply,
  ): Record<string, number | null>;
  function readReply(
    name: string,
    doc: OpenApiDocument,
    wanted: HeldMixedRequirement,
    reply: HeldReply,
  ): Record<string, number | string | null>;
  function readReply(
    name: string,
    doc: OpenApiDocument,
    wanted: HeldSeriesRequirement,
    reply: HeldReply,
  ): Record<string, number | string | null | Row[]>;
  // Again, for the same reason as in `read`.
  function readReply(
    name: string,
    doc: OpenApiDocument,
    wanted: HeldMixedRequirement,
    reply: HeldReply,
  ): Record<string, number | string | null>;
  function readReply(
    name: string,
    doc: OpenApiDocument,
    wanted: HeldSeriesRequirement,
    reply: HeldReply,
  ) {
    // Compared first, because the wrong contract's other faults say nothing about this reply.
    if (reply?.contractVersion !== documentInfo('validate', doc).version) {
      throw new ReadError('stale_reply', 'reply', 'reply names another contract version, or none');
    }
    requireProvider(name, doc);
    const { prior } = stateOf(name);
    const { identities, decode } = selectOutputs(wanted, doc, prior);
    const values = decode(reply.body, 'reply');
    for (const [key, meaning] of identities) prior.set(key, meaning);
    return values;
  }
  return { read, readAsync, update, checkOutputs, readReply, counts };
}
