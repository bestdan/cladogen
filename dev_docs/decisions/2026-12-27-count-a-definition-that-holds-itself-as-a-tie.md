---
created: 2026-12-27
status: accepted
convention: ../publisher-contract.md
---

# Count a definition that holds itself as a tie

## Context

A `Station` can have a `parent`, which is also a `Station`. Written out, "Rainfall" is then in the reply many times. In four large
public APIs, 313 of the 2,093 number fields in plain objects repeat only because a definition holds itself. Of those, 250 repeat
through a single object, such as a `parent`. The maintainer agreed this rule on 2026-12-26.

## Decision

A definition that holds itself through a single object ties with itself, and the read is refused as `ambiguous_match`. The caller
can say which one it means with a scope. One that repeats only through a list doesn't tie, because
[a list never blocks a single value](2026-12-26-do-not-let-a-list-block-a-single-value.md).

## Consequences

- Good, because the parent's rainfall is never returned for the station's.
- Bad, because adding a `parent` to a `Station` that apps already read stops those that named no scope.

## Revisit when

- Callers often want the outermost one, and can't name it with a scope. Reading it later would break no app. Refusing it later would.

## Confirmation

`tests/references.test.ts` covers a station that holds one, and a station and a row that list others. `scripts/planted-bugs.mjs`
plants the mistake of using the outermost one.

## Alternatives

- **Use the outermost one:** it reads those 313 fields. But if the publisher wrote one level of `parent` out in full, the same read
  would become a tie.
