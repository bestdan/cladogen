---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# A value added to a list refuses only the replies that hold it

## Context

An app shows rainfall and accepts `as_measured`. The publisher then lists `wind_corrected` as well, for a few mountain
stations. The app cannot handle that value, but most replies still say `as_measured`.

## Decision

Before the call, Cladogen needs only one value that both lists hold. After it, the value in the reply must be on both.
Otherwise the whole read is refused, so the amount is withheld too.

## Consequences

- Good, because an installed app keeps showing every station that it can still describe correctly.
- Bad, because the few stations stay refused until the app is updated, and the publisher cannot fix that.
- Bad, because a new value can narrow an old one unnoticed. If `rain` used to include drizzle and `drizzle` is added, a
  reply that says `rain` says something slightly different, and passes. The publisher contract forbids it.

## Revisit when

- Publishers often change what an old value means when they add one.
- Hosts need the other outputs of a read when only the text is refused.

## Confirmation

`tests/text.test.ts` adds a value to a running session and reads replies with and without it. `tests/reuse.test.ts` changes
the list between contract versions.

## Alternatives

- **Refuse as soon as the publisher lists a value the caller does not:** would catch more changes of meaning, but every
  added value would stop every installed app, for every station, until it was updated.
- **Return the unknown value and let the host decide:** a host that forgot to check would show the amount.
