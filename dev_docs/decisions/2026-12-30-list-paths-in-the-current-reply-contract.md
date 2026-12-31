---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# List paths in the current reply contract

## Context

An app needs to know which fields share a row and where to find a value for which it makes its own checks.

## Decision

Give each entry its `path` within the reply or row and an ordered list of enclosing list paths. An app saves its request when it wants to remember a choice across versions.

## Consequences

Paths let the app navigate the current version. A change in the contract can move the field or put a different value at a saved path.

## Revisit when

A contract offers a different address that the app can recover without losing the row structure.

## Confirmation

The [inventory tests](../../tests/describe-reply.test.ts) exercise the decision.

## Alternatives

Giving only request facts would leave the place of an unreadable field or its row unknown.
