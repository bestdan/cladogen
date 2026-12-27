---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Read a reference by its nearest title, and compare every title

## Context

From OpenAPI 3.1 on, other keywords
[can appear beside a `$ref`](https://json-schema.org/draft/2020-12/json-schema-core#section-8.2.3.1), and each application decides
[which of two titles to use](https://json-schema.org/draft/2020-12/json-schema-core#section-7.7.1.1). A definition can be titled
"Rainfall", and one of its uses "Rainfall today".

## Decision

A field can be read only by the title nearest to where it is used. A title that it replaces still counts as a possible match, so
asking for that one is refused.

An `x-scope`, unit or ID beside the `$ref` is added to the definition's. If the two differ, the field can't be read, and both IDs
are compared. A field also can't be read if anything beside its `$ref` could limit the value, such as `minimum`.

## Consequences

- Good, because a publisher can give one use of a definition its own label.
- Good, because no use is silently taken for another. If only `today` has its own title, "Rainfall" is refused, and doesn't become
  yesterday's.
- Bad, because giving one use its own title doesn't make the other readable by the old one.

## Revisit when

- Publishers often give one use of a definition its own title, and expect the old one to mean the rest.

## Confirmation

`tests/references.test.ts` covers each thing that can be beside a `$ref`. `scripts/planted-bugs.mjs` plants a mistake for each rule.

## Alternatives

- **Accept either title:** a caller that asks for "Observed rainfall" would get a use that is titled "Forecast rainfall".
- **Forget the title that is replaced:** a caller that asks for "Rainfall" would silently get yesterday's.
