---
created: 2026-12-25
status: accepted
convention: ../../README.md
---

# Signal a removal, and leave the response to the host

## Context

When an output is removed, a client can hide it, say that it is gone, use a fallback or close the feature. Only its author
knows which is right. Cladogen could require that choice in every request.

## Decision

Cladogen says what is gone, and does not ask a caller in advance what to do about it. The README lists the choices and
advises making one for each output.

## Consequences

- Good, because a caller states only what it wants to read.
- Good, because a host that treats every code alike still fails safely.
- Bad, because such a host shows a declared removal as a failure, and nothing warns its author.

## Revisit when

- Released clients often have no answer for `removed`.

## Confirmation

Nothing. This rests on the README.

## Alternatives

- **Require a choice for every output:** more work for every caller, for something that may never happen. Cladogen could check
  that a choice exists, but not that the host acts on it.
