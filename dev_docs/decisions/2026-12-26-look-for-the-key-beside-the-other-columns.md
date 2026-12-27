---
created: 2026-12-26
status: accepted
convention: ../publisher-contract.md
---

# Look for the key only in the list with the other columns

## Context

Six lists that are each by month will usually all call the month "Month". By the rule for the other columns, the key would match
in all six and be refused as `ambiguous_match`.

## Decision

Cladogen first finds the columns that are not the key. Then it looks for the key in their list only. Two matches in that list are
still a tie. An ID must still be unique in the whole reply, even on a key.

With `key: null` there is no key to look for, so every column must match in one list only, including "Month".

## Consequences

- Good, because a publisher can use one word for the key of every list.
- Good, because a key can't choose the list. If the other columns move, the key follows them.
- Bad, because an app that asks for "Month" with `key: null` is refused if another list has a "Month" too.
- Bad, because [a removal notice](2026-12-25-keep-removal-notices-where-the-part-was.md) covers the whole reply. A notice for the
  "Month" of a list that is gone is refused as `invalid_publication` while another list still has one.

## Revisit when

- Publishers need notices for a list whose key has the same label as the key of another list.

## Confirmation

`tests/series.test.ts` covers lists that share a key's label, two keys in one list, and IDs. `scripts/planted-bugs.mjs` plants a
mistake for each rule.

## Alternatives

- **Require the key's label to be unique in the reply:** the publisher would have to write "Month (median)" for each list, only for
  Cladogen.
- **Choose the list in which all the columns fit best:** suppose two lists have a "Rainfall", and only one has the "Snowfall" that
  the app also asks for. If "Snowfall" moved to the other list, the app would silently get the other rainfall too.
