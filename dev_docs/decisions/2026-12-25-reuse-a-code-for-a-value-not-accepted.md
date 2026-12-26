---
created: 2026-12-25
status: accepted
convention: ../read-failures.md
---

# A value the caller does not accept is `incompatible_definition`, even after the reply

## Context

A reply can hold a value that the publisher lists and the caller does not. Until now `incompatible_definition` was only
given before the call. The publisher and its reply are not at fault, so `invalid_reply` would send the host to the wrong
party.

## Decision

The refusal is `incompatible_definition`, whose remedy already fits: the request and the definition do not match. The stage
tells it apart from a refusal before the call. It is `decode`, or `reply` if the host made the call. A value that the
publisher does not list, or that is not text, is `invalid_reply`. Neither error repeats the value.

## Consequences

- Good, because the list of codes does not grow, as
  [codes follow remedies](2026-12-22-one-failure-code-per-remedy.md).
- Bad, because a host that treated the code as "nothing was sent" has to look at `stage` or `dispatched`.

## Revisit when

- Hosts must act differently on the two cases without looking at the stage.

## Confirmation

`tests/text.test.ts` checks the code and stage for each way of reading, and that no part of the error holds the value.

## Alternatives

- **A new code:** needed only if the revisit condition is met.
