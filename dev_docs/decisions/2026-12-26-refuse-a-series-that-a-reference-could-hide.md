---
created: 2026-12-26
status: superseded
superseded_by: 2026-12-27-refuse-if-a-path-cannot-be-followed.md
convention: ../publisher-contract.md
---

# Refuse a series if a reference could hide another match

> [!NOTE]
> 2026-12-27: A `$ref` in a reply is [followed](2026-12-27-answer-as-if-definitions-were-written-out.md). One that can't be now refuses
> [single values too](2026-12-27-refuse-if-a-reference-could-hide-a-match.md). The rule below for a path or an operation still
> stands.

## Context

Cladogen doesn't follow a `$ref`, so it can't see a second list behind one. That list can have the same labels, and the app would
then get the wrong series. [Lists are built before `$ref`](2026-12-25-read-kinds-of-field-in-stages.md), so the gap is open for now.
A single value has the same gap.

## Decision

A series is refused as `invalid_publication` if a `$ref`, `$dynamicRef` or `$recursiveRef` is anywhere in the compared part of the
reply's schema, or if a path or an operation is a `$ref`. The host can fill them in first. Reads of a single value stay as they are.

## Consequences

- Good, because a series never comes from a reply in which Cladogen could not compare everything.
- Bad, because most public API documents use `$ref` in their replies. A host must fill them in before it can read a list.
- Bad, because a `$ref` that has nothing to do with the list refuses it too.

## Revisit when

- Cladogen follows `$ref`. That build replaces this rule with its own.

## Confirmation

`tests/series.test.ts` covers each kind of reference in another list, a `$ref` in a condition or in place of a path or an
operation, and that a single value beside one is still read. `scripts/planted-bugs.mjs` plants a mistake for each.

## Alternatives

- **Follow `$ref` first:** it would open more contracts, but this rule already closes the gap.
- **Skip the rule, because a single value has the same gap:** tightening that one would stop reads that work. A series has no
  readers yet, so being strict costs nobody.
