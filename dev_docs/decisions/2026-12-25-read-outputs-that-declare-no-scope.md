---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Read an output that declares no scope, for a caller that asks for none

## Context

Every requested output had to name a scope, such as `Observed`, and an output with no scope was refused. Many
publishers have no fixed condition to declare. Often the condition depends on what the caller sent. One contract
serves every request, so a fixed `x-scope` would be false for some of them.

A caller could get past the refusal by listing the name of the object around the output, or the whole operation
description, in `contexts`. That states a condition the publisher never declared, and it breaks when the wording changes.

## Decision

The publisher declares only conditions that never change. A condition the caller chooses is an input, not a scope, and the
caller checks that the publisher honored it. A caller sends `scope: null` to say that it is not asking for a fixed condition.

- `null` matches only an output that declares no scope: no `x-scope`, and no wording that the caller's `contexts`
  recognize. An output that declares one is refused, and so is one whose declarations disagree.
- An `x-scope` that is not text, such as a published null, is a declaration that no request can match.
- An undeclared output beside a declared one with the same label and unit is not a tie. Only the undeclared one matches `null`.
- A requested output whose scope is missing, or is neither text nor null, is refused as `invalid_request`.

## Consequences

- Good, because a publisher with no fixed condition can be read without the caller inventing one.
- Good, because a missing scope can no longer match an output whose scopes disagree.
- Bad, because a `null` read cannot notice a value whose meaning changes while its title and unit stay the same. A changed
  meaning version stops it, but only in a session that knows the ID.
- Bad, because a publisher that adds `x-scope` to an output refuses every caller that uses `null`, even if the value means
  the same.
- Bad, because a publisher that forgets one `x-scope` beside a declared output can have the wrong one read. A caller that
  uses `null` gets the output with the missing scope and no warning.
- Bad, because an `x-scope` on the object around the output is ignored. That used to end in a refusal, and a `null` read
  now returns the value.

## Revisit when

- Publishers often leave `x-scope` off one of two outputs that share a label and unit.
- Publishers put `x-scope` on an object or an operation, to cover every output inside it.

## Confirmation

`tests/scope.test.ts` covers each match and refusal. `tests/reuse.test.ts` adds an undeclared output to its random
publications and reads it with `scope: null`.

## Alternatives

- **Refuse an undeclared output beside a declared one:** safer if publishers forget an `x-scope`, but adding a declared
  output would then break every caller that uses `null`.
- **Treat a published null as no scope:** it could also be a mistake in the publisher's generator, and nothing says which.
- **Treat a missing scope as null:** a caller that forgets the scope would get a value instead of an error.
