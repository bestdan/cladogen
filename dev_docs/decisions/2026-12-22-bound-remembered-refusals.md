---
created: 2026-12-22
status: accepted
convention: ../read-failures.md
---

# A session remembers at most 1,000 refused reads

## Context

A read refused before dispatch cannot learn that the contract changed. A session therefore remembers
it, and rediscovers when the same read is tried again. The memory holds the whole requirement, values
included, and only a discovery clears it. While a contract refuses everything, a client that asks
about a new station or hour each time adds an entry per read and never triggers that discovery. It
also never notices a repaired contract.

## Decision

Keep the values in what is remembered. Once 1,000 distinct refusals have accumulated since the last
discovery, the next read rediscovers whatever it asks for, which clears them.

## Consequences

- Good, because an unsafe station does not make valid stations rediscover, or the reverse.
- Good, because the memory is bounded, and a client that never repeats a read still notices a repair.
- Good, because which reads rediscover is unchanged until the limit is reached.
- Bad, because the read that pays for that discovery may be one that would have succeeded, and it fails
  if the discovery does. This happens at most once per 1,000 refusals.

## Revisit when

- Requirements grow large enough for 1,000 of them to matter. The test fixtures' are under 1 KB each.
- A provider's discovery is so costly that one per 1,000 refused reads matters.

## Confirmation

`tests/session.test.ts` covers both the unsafe station and the limit.

## Alternatives

- **Ignore values:** the second station read under a broken contract would rediscover, and so would
  every one after it.
- **Forget the oldest refusal, or all of them, at the limit:** a client cycling through more than 1,000
  values would never repeat a remembered one, so it could be refused by an outdated contract forever.
