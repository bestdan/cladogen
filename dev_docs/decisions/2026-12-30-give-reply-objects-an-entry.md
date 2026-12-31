---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Give reply objects their own entries

## Context

A publisher can annotate a group of fields or point to it from another field. A row is also a group.

## Decision

Give every opened object its own entry, including the root and the object for a list row.

## Consequences

The inventory keeps group-level annotations and gives even an unannotated group an address. An app that offers scalar reads skips group entries.

## Revisit when

Grouping can be conveyed another way without losing annotations or addresses.

## Confirmation

The [inventory tests](../../tests/describe-reply.test.ts) exercise the decision.

## Alternatives

Omitting objects loses their annotations. Listing only annotated objects loses addresses for unannotated groups.
