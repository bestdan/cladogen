---
created: 2027-01-01
status: accepted
convention: ../usage.md#list-what-a-calculation-needs
---

# Mark each input entry that leaves something out

## Context

An app can supply a known garden as a whole. Other parts of the request might be incomplete in the
inventory, for example because a schema links fields or the walk stops at its limit.

## Decision

Set `partial` on the entry at which information is omitted. Make `complete` false whenever any entry
is partial. Keep all parameter and body roots before opening their contents so a cutoff cannot make a
required root disappear.

## Consequences

A host can send a whole value when it knows that value's form. It can also see whether another place
could hide a required field. The host has to consider partial ancestors of the fields it sends.

## Revisit when

A host needs to distinguish reasons for a partial entry to decide whether it can send it safely.

## Alternatives

Giving only `complete`, as for a reply, would make every calculation that takes one large object look unsafe
to call, even if the app supplies that object whole.

## Confirmation

The [input tests](../../tests/describe-inputs.test.ts) use addresses made by the contract generator
to check coverage. Cutoff tests exercise omitted roots' contents and omitted grandchildren.
