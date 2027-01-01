---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Select only by history beside the nearest label

## Context

A shared rainfall definition can be used for today's rainfall with a more specific label beside its reference.

## Decision

Select by an earlier label only when it is listed beside the nearest label. Compare lists elsewhere in the reference chain or inside a schema combination for ties. Ignore lists beside an OpenAPI 3.0 reference.

## Consequences

The publisher can give one use its own label and history. An old list on a shared definition may still cause a refusal when another field uses that label.

## Revisit when

A publisher needs a safe way to express that the nearest label inherits the shared field's earlier labels.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior. The [merged design and prototype](https://github.com/bestdan/cladogen/pull/150/files) preserve the original evidence and its limits.

## Alternatives

Inheriting all earlier labels would let specific uses answer to the shared definition's earlier labels.
