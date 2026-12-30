---
created: 2026-12-30
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/118
---

# Read asynchronously

`read` can't wait for the network, so a live app has to do a session's work itself. This design adds a second method, `readAsync`, which
takes a provider that can use `fetch`. Several reads can then wait at once. They share one download of the contract, and each reply is
checked against what the session knows when it arrives, not when the request was sent. `read` stays as it is, and no
[promise](../promises.md) changes.

## What is true today

- **`read` never waits.** TypeScript refuses a provider that returns promises. In plain JavaScript, a promise from `dispatch` is refused
  as `stale_reply`. A live host [does the steps itself](../usage.md#when-the-request-is-asynchronous), without the cache, the new download
  after a change or the separate history for each provider.
- **`read` assumes that nothing else happens while it runs.** It picks up the contract, the learned IDs and the cached bindings at
  the start, and writes to them at the end. That stops being true as soon as it can wait.
- **A reply from a newer contract is about to become readable.** [issue #25](https://github.com/bestdan/cladogen/issues/25), which is in
  review as [PR #121](https://github.com/bestdan/cladogen/pull/121), accepts it if the new contract leads to exactly the same
  request. This design needs that rule and extends it to anything that changed during the wait, so its first step starts after that lands.

A [prototype](../research/experiments/overlapping-reads/README.md) of this design has been tried. It worked with `fetch` against a local
HTTP server, and three tools searched it, or a model of it, for faults. No runtime code is part of this proposal.

## Proposal

### What a host writes

```ts
const weather: AsyncProvider = {
  async discover() {
    const response = await fetch(base + '/openapi.json', { signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) throw new Error('contract: ' + response.status);
    return await response.json();
  },
  async dispatch({ path, query }) {
    const url = base + path + '?' + new URLSearchParams(query);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) throw new Error('reply: ' + response.status);
    const contractVersion = response.headers.get('contract-version') ?? undefined;
    return { contractVersion, body: await response.json() };
  },
};

const client = session();
const { amount } = await client.readAsync('A', weather, requirement);
```

The header is this example's choice. A publisher can name the version [anywhere in the reply](../publisher-contract.md). Every
refusal arrives as a rejected promise, with the codes that `read` uses. An existing `Provider`, such as `offline`, works here
too, so a host can move over one read at a time.

### The rule for overlapping reads

> When a reply arrives, Cladogen reads it only if the contract and IDs that the session holds **at that moment** lead to exactly the request
> that was sent. Otherwise it refuses the read as `stale_reply`, and you can read again.

So each value is the one that the same read would have given if it had run alone, just then. "Arrives" means that the host's promise
settled. The same replies in the same order therefore give the same results.

| While a read waits for its reply                          | What happens to it                                                                              |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Nothing changes                                           | It returns its value                                                                            |
| Another read learns an ID                                 | It selects again. The value can come from another field, or the read is refused if nothing fits |
| The contract changes, and its reply names the new version | It returns its value if the request would be the same. Otherwise `stale_reply`                  |
| The session moves on, and its reply names the old version | `stale_reply`, with no new download, because the reply says nothing new                         |
| Another read fails, or never gets a reply                 | Nothing                                                                                         |
| The caller withdraws its permission                       | `stale_reply`. The next read is refused as `permission_denied`, and sends nothing               |

- **One download at a time for each provider.** A read that needs the contract joins the download that is running, and shares its
  result. A read that already has a usable contract doesn't wait for it. The download is the `discover` of the
  read that started it, so pass the same provider each time for one name.
- **A contract stays in force until another arrives.** Once a reply names another version, or none, no new read is sent with the
  old contract. Replies already on their way are still judged by it.
- **A read uses the requirement as it was when it was called.** The app can reuse and change its object while it waits. Only
  `allowedProviders` is looked at again, just before the request and when the reply arrives.
- **Only a decoded reply teaches.** It adds to what the session knows then, so two reads can't overwrite each other's evidence.

### When something goes wrong during the wait

| What happens                                       | Result                                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `dispatch` throws or rejects, or its time runs out | `provider_failed` for that read alone, with the host's error in `cause`                               |
| `discover` throws or rejects                       | `provider_failed` for every read that was waiting for it. The next read downloads again               |
| The host cancels a read                            | That read rejects at once with the signal's reason, like `fetch`. A reply that comes later is ignored |
| Every read that waits for a download is cancelled  | The download is dropped. If it ends later, its result is ignored, and the next read starts another    |
| A `dispatch` never settles                         | That read never ends. Others go on                                                                    |
| A `discover` never settles                         | Every read that needs it waits until it is cancelled. So a host **must** limit its time, as above     |

None of these teaches the session anything. Cladogen has no timer, because a timer belongs to the platform, and the host knows how long is
too long.

To cancel, the host passes a signal, such as one for a screen that closes:

```ts
await client.readAsync('A', weather, requirement, { signal: screen.signal });
```

### What gets worse

- **A correct value can be refused.** If the session moves to a new contract, a reply that is still on its way from the old version is
  refused, although it was right when it was sent. The host has to read again.
- **Reads can fail together.** One failed download fails every read that was waiting for it.
- **The host must limit the time of `discover`.** If it doesn't, one hung download can hold up a provider.
- **`counts.dispatches` no longer says whether one read sent a request,** because others add to it meanwhile. That matters only after an
  unexpected exception, because a `ReadError` has `dispatched`. A host that needs to know can note it in its own `dispatch`.
- **There are two methods to keep in step.** Sharing their steps limits this, but the documents must describe both.

### The promises

None has to change. These are the ones that waiting puts at risk. The words of `expected-version` are those
of [PR #121](https://github.com/bestdan/cladogen/pull/121).

| Promise                           | What keeps it                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `permitted-providers`             | Permission is checked at the call, before the request and when the reply arrives                                   |
| `same-measure`, `changed-meaning` | The outputs are selected again with what is known when the reply arrives                                           |
| `expected-version`                | A reply must name the version held then. The new wording, "at most once" and "now holds", covers a shared download |
| `learn-from-success`              | Only the last step, after the decode, writes to the history. A cancelled read never gets there                     |
| `separate-providers`              | The contract, the download and the history belong to one provider name                                             |
| `no-retry`                        | A read sends at most one request, and joins or starts at most one download before it and one after                 |
| `private-errors`                  | Reads that share a failure share its `cause`. `discover` is given no inputs to put there                           |

`get-only`, `follow-changes`, `no-guessing` and `whole-series` depend on the selection and the decode, which `readAsync` shares with `read`.

### Build steps

Each is one pull request, in this order. Each needs `just fmt`, `just check` and `just test-integrity`, and 1 to 3 also need
[the longer search](../verification.md#search-further).

1. **Split `read` into steps that both methods can use,** after [issue #25](https://github.com/bestdan/cladogen/issues/25) lands: choose a
   contract, select, and finish a reply. Keep the contract in force apart from whether a new read may use it. Nothing changes for a host.
   The existing tests must pass unchanged.
2. **Add `readAsync` with the shared download and the rule.**
   - Tests: `tests/overlap.test.ts` runs random orders of reads, contract changes and deliveries, and compares each result with a
     fresh proposal, as `tests/reuse.test.ts` does. It fails if it reaches too few overtaken, shared or followed reads. The world
     must also have a `dispatch` that fails and permission withdrawn during `discover`, which the prototype's had not. Examples cover each
     row of the tables above, apart from cancelling, and a `discover` that throws before it returns a promise.
   - Planted bugs: a late reply is read with the old contract, IDs learned during the wait are ignored, each read downloads for
     itself, and a failed download is never forgotten.
   - Documents: [usage](../usage.md#when-the-request-is-asynchronous), the README status, "What is not solved" in the
     [overview](../overview.md#what-is-not-solved), "The current library" in the [direction](../direction.md#the-target),
     [read failures](../read-failures.md) and the table in [verification](../verification.md#does-this-change-call-for-it).
3. **Add the cancel signal.** Tests: a cancel at each wait, a shared download that goes on for the others, and one that is dropped.
   Planted bugs: a cancelled read still teaches, and a dropped download still counts. Documents: usage and read failures.
4. **Use `readAsync` in the [example app](../../example/index.tsx).** This shows that nothing needs Node or a web type. Test: `pnpm bundle`,
   and one run by hand.
5. **Close out.** Write the decision records, delete this design and close [issue #118](https://github.com/bestdan/cladogen/issues/118).

The contract update for startup and background use, [issue #27](https://github.com/bestdan/cladogen/issues/27), comes after step 2. It is a
caller of the same download: a read that starts during the update joins it if it has no contract yet, and otherwise doesn't wait. The one
difference is that a failed update leaves the current contract usable, because no reply has shown that it is out of date.

## Decisions

### A second method, not one that does both

`readAsync` always returns a promise, and `read` never does. The alternative is one `read` whose result depends on the provider:

```ts
const { amount } = client.read('A', offline(current, execute), requirement); // A value.
const { amount } = await client.read('A', weather, requirement); // A promise.
client.read('A', weather, requirement).catch(show); // Misses a refusal that is thrown before the promise exists.
```

It has one name to learn. But a read can use the contract it holds and never call `discover`, so the kind of provider isn't
known when a read is refused early. A provider that waits only in `discover` would give a promise on the first read and a value on the
next. Replacing `read` with an asynchronous one would avoid both, but it breaks every synchronous host for no gain to them.

### Check a reply against what is known when it arrives

- **Queue the reads of a provider instead:** simple and safe, but ten figures on a screen would take ten round trips, and one hung
  request would hold up the rest. The host can also teach the session through `readReply` during the wait, so the check is needed anyway.
- **Let each read keep what it started with, and merge at the end:** a value could come from a field that the session already knows to be
  another measure. In the prototype's small world, taking the check away did exactly that.

### Refuse a late reply from a contract that was replaced

The alternative is to return its value and learn nothing from it. That withholds less, and the value was right for the old contract. But
the session may since have learned that the label now belongs to another measure. The app could also show an old figure beside a new
one with nothing to tell them apart. It is rare: a server must still answer from the old version after the session has seen the new one.

### Let reads share one download, and its failure

Separate downloads would fetch the same large document many times when a screen opens, and an older copy could arrive last and replace
a newer one. A read that finds the shared download failed doesn't try its own, because during an outage each read would then
wait for its own timeout in turn.

### Give each read a cancel signal

The alternative is to add nothing, and let the host cancel its own `fetch`. That works for `dispatch`. But a host would naturally give one
signal to both requests, and closing one screen would then fail another screen's read, which was waiting for the same download. Only the
session knows who else is waiting. The signal is described by its shape, so `src` needs no web or Node types. The read rejects
with the signal's own reason and not a `ReadError`, because the host already knows why.

### Require a random search of the real code, and run tla-ts by hand

[The comparison](../research/experiments/overlapping-reads/README.md) planted the same mistakes for three tools. A random search of the
prototype and tla-ts both caught all thirteen. Quint caught the five that its model holds, and can't see the code. So:

- **`tests/overlap.test.ts` is the required check.** It runs the real code in seconds and needs no new tool.
- **tla-ts is run by hand** in steps 2 and 3, and for later changes to the rule. It tries every order in a world of two reads. Its docs now
  show [how to do that with `async` code](https://tla-ts.com/docs/separate-models.md#async-functions), so the reason for preferring Quint is gone.
- **Quint isn't adopted.** It suits a rule that has no code yet. Here it would be a second statement of the rule to keep in step.

## Not decided here

- **A reply that several identical reads could share.** Two reads of one station still send two requests.
- **Waiting for a free slot,** or any limit on how many requests run at once. The host can do both in `dispatch`.
- **`read` and `readAsync` used together for one provider.** `read` can't join a download, so it makes its own, and the contract that
  arrives first is kept while a new read may still use it. The prototype gets one rare order wrong: `read` replaces the contract, then fails
  to download another, and the waiting read still sends a request. The searches didn't cover this. Step 2 adds it to its test.
- **What the method in [issue #27](https://github.com/bestdan/cladogen/issues/27) is called and returns.**

## Graduation

- Decision records: one for each heading under [Decisions](#decisions). The last one supersedes
  [adopt tla-ts by a rubric](../decisions/2026-12-23-adopt-tla-ts-by-rubric.md) only if the rubric itself changes. Otherwise that
  record gets a dated note.
- Conventions: [usage](../usage.md) for the rule, the failures and the cancel signal, [read failures](../read-failures.md) for the
  conditions, and [verification](../verification.md) for the new test and when to run tla-ts.
