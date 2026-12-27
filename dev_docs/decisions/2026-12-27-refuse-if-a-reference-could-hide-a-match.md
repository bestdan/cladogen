---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Refuse a read if a reference that cannot be followed could hide a match

> [!NOTE]
> 2026-12-27: [Parameters](2026-12-27-read-a-shared-parameter-by-its-nearest-description.md) and
> [paths](2026-12-27-refuse-if-a-path-cannot-be-followed.md) are now followed too, and have rules of their own.

## Context

Some references can't be followed: one to another file or website, to nothing, or round in a circle. Others depend on more than the
layout of the document: `$dynamicRef`, `$recursiveRef`, a name that `$anchor` sets, and a `$ref` below or through a schema with an
`$id`. Cladogen makes no network calls. Skipping one can hide a second field with the wanted label, and the caller then gets the
wrong value.

## Decision

If such a reference is anywhere in the compared part of the reply, every read of that reply is refused as `invalid_publication`,
for a single value and for a list. The one exception is an output that a removal notice describes. If nothing else fits, its caller
still gets [`removed`](2026-12-25-report-a-removal-with-its-own-code.md). For a list, the columns that have a notice are looked for
before the others and in every list, so nothing that is wrong with another column changes the answer.

This replaces the rules for a `$ref` in a reply in [comparing what is not read](2026-12-23-compare-what-is-not-read.md) and in
[refusing a series](2026-12-26-refuse-a-series-that-a-reference-could-hide.md). A `$ref` in a parameter, or in place of a path or an
operation, is still handled as those two say.

## Consequences

- Good, because a value never comes from a reply that Cladogen could not compare in full.
- Bad, because one broken reference stops every read of its reply, even if it has nothing to do with the wanted output. The
  publisher or the host fixes it by putting the definition in the document.

## Revisit when

- Publishers often use one of these kinds. Several files, `$anchor`, `$dynamicRef` and `$id` can each be followed later without
  breaking a read.

## Confirmation

`tests/references.test.ts` covers each kind of reference, each place in a reply, and removal notices. `scripts/planted-bugs.mjs`
plants a mistake for each rule.

## Alternatives

- **Skip it, as before:** that is the hidden duplicate again.
- **Add a code of its own:** the publisher fixes it in the same way as any other broken reference.
