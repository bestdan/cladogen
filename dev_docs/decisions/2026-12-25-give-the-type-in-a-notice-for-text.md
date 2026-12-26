---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# A removal notice for text gives its type in place of a unit

## Context

An output's [removal notice](2026-12-25-keep-removal-notices-where-the-part-was.md) has to state a unit, and one without
matches nothing. Text has no unit.

## Decision

A notice for text says `"type": "string"` and gives no unit. It matches only a caller that asks for text. A notice with a
unit matches only a caller that asks for a number, whatever type it gives. A notice with neither, or with another type and no
unit, matches nothing.

It does not give the old list. The label and scope already name the text, because two text fields that share both are
[a tie](2026-12-25-never-choose-text-by-its-list.md). For the same reason, any text that still has that label and scope
conflicts with the notice, and is refused as `invalid_publication`, even if it cannot be read.

## Consequences

- Good, because a forgotten unit is never taken for text.
- Good, because notices written for numbers mean what they did.
- Good, because each later kind of field can add its own word, such as `boolean`.
- Bad, because `type` means nothing in a notice that has a unit, which a publisher may not expect.

## Revisit when

- Cladogen reads another kind of field without a unit.

## Confirmation

`tests/text.test.ts` checks what each form of notice says to a caller of text and to a caller of a number.

## Alternatives

- **Leave the unit out and say nothing else:** a number's notice with a forgotten unit would look the same.
