---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Words beside a reference to an object do not affect its fields

## Context

A publisher can write `today: { $ref: Day, x-scope: Forecast }`. If `Day` is written out in place, a scope or title on that object
already [says nothing about its fields](../publisher-contract.md#always-required).

## Decision

A `title`, `x-scope`, unit or ID beside a `$ref` to an object that lists its fields doesn't affect the fields inside, in any version
of OpenAPI. The same goes for a list and its rows. The IDs are still compared.

## Consequences

- Good, because the answer doesn't depend on whether the publisher moved `Day` into a shared definition.
- Bad, because a caller that asks for no scope gets a value whose object is marked as a forecast. That is
  [already agreed](2026-12-25-read-outputs-that-declare-no-scope.md) for an object that is written out.

## Revisit when

- A scope on an object starts to cover its fields.

## Confirmation

`tests/references.test.ts` reads an object and a list with every such word beside the `$ref`. `scripts/planted-bugs.mjs` plants the
mistake of refusing them.

## Alternatives

- **Refuse in OpenAPI 3.0, as for a single value:** moving a definition would then change what can be read.
