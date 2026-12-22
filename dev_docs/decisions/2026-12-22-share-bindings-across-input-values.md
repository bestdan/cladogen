---
created: 2026-12-22
status: accepted
convention: ../../README.md
---

# One cached binding serves every input value

## Context

A session cached each binding under the whole requirement, input values included. Every new station
or hour missed the cache, made a new proposal and left an entry behind for good. The
[overhead record](../research/2026-12-22-unchanged-read-overhead/README.md) traced all growth in its
`station` and `interval` scenarios to that. The cost that grew with use was memory and drift: a refresh
revalidates every entry inside the read that found the change.

A binding names locations and holds no value. The built-in `propose` hands the requirement to a
function whose type has no values. A custom proposer receives the whole requirement. It may refuse
some stations, and `session` cannot tell whether it does.

## Decision

With the built-in proposer, a cache key is the requirement for one output with its input values
replaced by a placeholder. The entry keeps that same value-free requirement for revalidation. With
any other proposer, the key also contains the values. `session` compares the function itself, so
`session(propose)` counts as built in and a wrapper around `propose` does not.

Every read still validates the assembled binding against its live caller and builds the request from
that caller's values. If a reused binding is no longer eligible, because another read taught an ID
that displaces it, the session makes a new proposal before it refuses.

## Consequences

- Good, because the distinct requirements a host writes bound the entries, not the data it reads.
- Good, because an entry no longer holds the values of the read that created it.
- Good, because a custom proposer that refuses a station is still asked about that station, whatever
  was read before.
- Bad, because a proposer wrapped only to count or log is treated as value-sensitive. It stays
  correct, and pays for a proposal and an entry per value as before. `counts` already reports
  proposals without a wrapper.
- Bad, because a test that wraps the proposer does not exercise the shared path.
  [Verification](../verification.md) runs both for that reason.
- Bad, because a read with two faults may name a different one once a binding is shared. An unsafe
  station read under an incompatible contract is refused either way, as `invalid_request` or as
  `incompatible_definition`, depending on whether an earlier read left a binding.
- Bad, because entries still have no size bound. Permission lists, labels, aliases, contexts, scopes,
  units and output names are all in the key, so a host that generates those per read grows the cache.

## Revisit when

- A host needs a custom proposer and reads many values with it. An explicit declaration that the
  proposer ignores values would then earn its place in the API.
- The built-in proposer starts to read a value, or a binding starts to hold one.
- Hosts are found to generate labels or output names per read. That would call for eviction.

## Confirmation

`tests/reuse.test.ts` compares every read with a fresh proposal, for both kinds of proposer.
`tests/session.test.ts` covers the requests sent for different values, a proposer that refuses one
station, and the displaced binding. `tests/overhead.test.ts` counts the entries held. Nothing tests
that an entry holds no values. Today they could not change its revalidation, because an entry survives
only if each input keeps its location, and the read that created it passed the same check there.

## Alternatives

- **Drop values from the key for every proposer:** a proposer that refuses a station would be
  bypassed once another station had been read.
- **Withhold values from every proposer:** bounds every session, but breaks proposers that use
  them and changes the public type.
- **Watch whether the proposer reads a value:** a wrapper that logs the requirement reads them all, and
  a proposer can reach the caller's values without going through its argument.
