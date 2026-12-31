---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Mark incomplete reply inventories

## Context

Some schemas give no finite list of named fields. Others describe more places than an app can usefully receive.

## Decision

Emit an `unknown` entry where enumeration reaches an unsupported place. Set `complete: false` if the inventory leaves anything out, including when the 10,000-place limit is reached with places still pending.

## Consequences

Apps can show the fields that are available and recognize a partial list. Selection still compares the whole reply.

## Revisit when

Measurements show the cutoff truncates replies apps need to enumerate or visits more places than they can afford. Also if an app needs the content of maps or combined schemas.

## Confirmation

The [inventory tests](../../tests/describe-reply.test.ts) exercise the decision.

The [public document measurement](../research/2026-12-30-reply-inventory-size.md) records how often the cutoff is reached.

## Alternatives

Refusing the entire inventory hides unrelated fields. Silently dropping places makes a partial inventory look complete.
