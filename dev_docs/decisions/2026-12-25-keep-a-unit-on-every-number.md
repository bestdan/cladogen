---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Every number states a unit, even a count

## Context

Text is now read without a unit. Some numbers have none in the ordinary sense, such as how many stations reported. A number
whose unit was forgotten looks the same as one that has none. The types forbid asking for a unit of `null`, but untyped code
that did was given a number published with `"x-unit": null`.

## Decision

A publisher states a word, such as `"x-unit": "count"`, and the caller asks for that word. A requested unit of `null`
matches nothing, and is refused as `incompatible_definition`. Text needs no such mark, because its type already says that it
has no unit.

## Consequences

- Good, because a forgotten unit is always refused.
- Good, because `fraction` and `percent` keep 0.35 and 35 apart, which "no unit" would not.
- Bad, because a publisher has to add a word that can look redundant.

## Revisit when

- Publishers that cooperate often have numbers for which no word fits.

## Confirmation

`tests/text.test.ts` refuses a requested unit of `null`, whether the publisher states `null` or nothing.

## Alternatives

- **A published `"x-unit": null`, matched by a caller that asks for null:** as much work to write as `count`, and says less.
