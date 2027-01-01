---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Give earlier labels their own key

## Context

The alias catalog is separate from the contract, needs IDs and version-specific facts, and serves a different read path.

## Decision

Publish the list under the OpenAPI extension `x-earlier-labels`.

## Consequences

The list travels with the document a session already uses. Text and series can use it too.

## Revisit when

Experience shows how to consolidate the catalog and contract history while preserving their existing uses.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior.

## Alternatives

Using the alias catalog would leave ordinary session reads, text and series without rename support.
