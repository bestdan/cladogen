---
created: 2026-12-27
status: accepted
supersedes: 2026-12-26-refuse-a-series-that-a-reference-could-hide.md
convention: ../publisher-contract.md
---

# Follow a reference to a path, and refuse every read if one cannot be followed

## Context

A publisher can write a whole path once and point to it with `$ref`. Cladogen skipped such a path for a single value, so a second
operation with the same label could hide there and the caller got the wrong value. It refused every series, even if the path had
nothing to do with it.

If a field is both beside a path's `$ref` and in what it leads to, OpenAPI says that
[the behaviour is undefined](https://spec.openapis.org/oas/v3.1.1.html#path-item-object). It defines no `$ref` in place of an
operation.

## Decision

Cladogen follows a path's `$ref` to a definition in the same document, and answers
[as if it were written out in place](2026-12-27-answer-as-if-definitions-were-written-out.md). Only words, such as `summary`, and `x-`
keys may be beside it.

If any path in the document can't be followed, every read of that document is refused as `invalid_publication`, for a single value and
for a series, whoever makes the call. A `$ref` in place of an operation counts as one. The exception is an operation that a removal
notice describes. If nothing else fits, its caller still gets [`removed`](2026-12-25-report-a-removal-with-its-own-code.md).

Only a key that starts with `/` is a path. Cladogen ignores any other key under `paths`, whatever it holds, because
[OpenAPI allows `x-` keys there](https://spec.openapis.org/oas/v3.1.1.html#paths-object) for a publisher's own notes.

## Consequences

- Good, because a second operation behind a path is no longer missed.
- Good, because a series and a single value now follow one rule.
- Good, because a publisher can move a path without stopping the apps that read it.
- Bad, because one broken path stops every read of the document, even of an operation that has nothing to do with it. The publisher or
  the host fixes it by putting the path in the document.
- Bad, because an operation that a publisher puts under an `x-` key is not compared, so a label or ID that it shares goes unreported.
- Two paths that lead to the same definition are two operations with one `operationId`, so a read of either is refused.

## Revisit when

- Publishers often split paths over several files, and hosts can't combine them.
- Cladogen reads operations from a key that is not a path.
- A version of OpenAPI defines a `$ref` in place of an operation.

## Confirmation

`tests/shared-paths.test.ts` reads each kind of path, and `scripts/planted-bugs.mjs` plants a mistake for each part of the rule.

## Alternatives

- **Treat every key under `paths` as a path:** a note that points to another file would stop every read, though nobody can call it.
- **Skip a path that can't be followed:** that is the hidden operation again.
- **Refuse only if no other operation matches:** the caller would still get a value when a second match is hidden.
- **Follow a `$ref` in place of an operation:** it gives meaning to something that OpenAPI doesn't define. It can be followed later
  without breaking a read.
