---
created: 2026-12-30
status: accepted
convention: ../read-failures.md
---

# Refuse late replies from a replaced contract

## Context

An asynchronous request can still be pending when the session installs another contract. Its reply can name the version
used to send the request, even though the session now holds a different one.

## Decision

Refuse that reply as `stale_reply` without another download. It gives the session no evidence of a change beyond the
contract it now holds.

## Consequences

- A late reply cannot teach the session old meanings or mix a value read under a replaced version with values read under
  the current one.
- An otherwise valid old reply is lost. The host has to make another read if it still needs the value.

## Revisit when

- Providers regularly send replies from replaced versions and the refusal rate justifies a way for hosts to display explicitly versioned values.

## Confirmation

The [overlap tests](../../tests/overlap.test.ts) deliver the old reply after another read or an update installs a changed
contract and check that the reply is refused without another download.

## Alternatives

- **Return the old value without learning from it.** The host could show an old figure beside a new one with no way to tell
  them apart, and the old label might now identify another measure.
