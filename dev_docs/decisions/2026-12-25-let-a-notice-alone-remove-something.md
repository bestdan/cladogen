---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Let a publisher remove something as soon as its notice is in place

## Context

An installed client may have been built around the operation or output that a publisher wants to remove. The publisher could
wait until those clients are updated.

## Decision

The notice is enough. A publisher can drop the operation or output in the contract version that adds the notice. Adapting is
the client's job, and the notice gives it what it needs.

## Consequences

- Good, because a publisher does not have to know what every client needs.
- Bad, because a feature built on one output can close with no replacement ready.
- Bad, because a client that does not handle `removed` still fails.

## Revisit when

- Publishers and clients need a way to announce a removal in advance. OpenAPI's `deprecated` may be enough.

## Confirmation

Nothing. Cladogen sees one contract at a time.

## Alternatives

- **Wait for an update when a client cannot do without the value:** the publisher would have to know which clients those are.
- **Always wait for an update:** also delays removals that every client already handles.
