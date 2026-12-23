---
created: 2026-12-22
status: accepted
convention: ../read-failures.md
---

# Unexpected exceptions leave the read path unwrapped

Superseded for malformed contracts by
[compare what is not read](2026-12-23-compare-what-is-not-read.md). A malformed contract now gets a code. The rest still
holds for defects in the library and in a custom proposer.

## Context

A read can fail because of a defect in the library, in a custom proposer or in a malformed
contract. None of these has a remedy the host can apply. A host may still want to know whether a
request was attempted.

## Decision

Any exception the library does not recognize propagates as the same object, with no code. Only
two cases are wrapped, both as `provider_failed`: an exception thrown by the provider's own `discover`
or `dispatch`, and a publication that is not JSON.

## Consequences

- Good, because a bug cannot be handled as an ordinary refusal or mistaken for a missing match.
- Good, because the original stack and type reach whoever debugs it.
- Bad, because the exception has no stage or `dispatched` field. A host compares
  `counts.dispatches` before and after the read instead.
- Bad, because a malformed contract usually surfaces this way, although its publisher could fix it.

## Revisit when

- The library starts validating a publication's structure. Those faults would then be
  `invalid_publication`.
- A host cannot use `counts.dispatches` to learn whether a request was attempted.

## Confirmation

`tests/errors.test.ts` checks that unexpected exceptions arrive as the same object.

## Alternatives

- **A generic `internal` code:** invites hosts to handle a bug.
