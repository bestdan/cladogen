---
created: 2026-12-22
status: accepted
convention: ../read-failures.md
---

# A tie between known measures is refused

## Context

A session learns the IDs of what it reads, and a known ID takes precedence over a matching label.
Two known IDs can fit one request. An ID can move into another's scope, or a provider can replace an
ID and later publish both. A read then accepted one of them without reporting the tie: a cached
binding kept the measure it had, and a fresh proposal took the first one listed. Two stations could
return different measures at one revision. The
[research record](../research/2026-12-22-read-path-verification/README.md#finding-1-two-known-measures-can-both-qualify)
has the sequence. The binding cache is about to stop keying on input values, which would change
which measure such a read returns.

## Decision

A read is refused as `ambiguous_match` whenever more than one candidate is eligible, whether they
match by ID or by label. The rule covers operations, inputs and outputs. One known ID still settles
a tie against candidates the session does not know.

## Consequences

- Good, because a cached binding and a fresh proposal can no longer choose different measures, so
  the cache can change what it reuses without changing what a read returns.
- Good, because it matches the [project direction](../direction.md): a unique justified mapping, or
  a refusal before dispatch.
- Bad, because some reads that succeeded are now refused until the provider or the caller
  distinguishes the measures. A provider that publishes an old and a new ID side by side causes this
  for every session that has read both.
- Bad, because the outcome depends on history. A session that knows only one of the two IDs still
  reads it.

## Revisit when

- Providers commonly publish an old and a new ID side by side, and these refusals block reads that
  are safe.
- A publication can state that one ID replaces another. That would be evidence to settle the tie.

## Confirmation

`tests/session.test.ts` covers ties between known operations, inputs and outputs, and the case where
only one ID is known. `tests/reuse.test.ts` requires every accepted read to use the fresh proposal's
binding, and checks the field against its own record of the IDs already read.

## Alternatives

- **Keep the first listed or the cached measure:** the result depends on publication order and on
  what the session read before, and nothing reports it.
- **Choose by a fixed ordering, such as the lowest ID:** makes reads agree with each other, but the
  order says nothing about which measure the caller meant.
