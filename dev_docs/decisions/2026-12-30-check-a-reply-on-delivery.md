---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Check an asynchronous reply against the session at delivery

## Context

Another read can teach the session an ID or install a contract while a request is on its way. A host can also teach an ID
through `readReply` or withdraw permission. The field chosen when a request was sent can then be the wrong one.

## Decision

Use the requirement as it was at the call and check current permission before sending and before reading the reply. Select
again using the held contract and learned IDs when checking the reply, after any needed discovery. Decode only if the reply
names the held version and the selection gives exactly the request sent. Learn only after decoding succeeds.

## Consequences

- Independent requests can overlap. A reply can use a field that moved or an ID that the session learned during the wait.
- One read can pay for selection twice. A change in the session can cost a refusal even though the original selection was valid.

## Revisit when

- Measuring repeated selection shows a cost worth removing, and a way to detect every relevant change can preserve the result.

## Confirmation

[Overlap examples](../../tests/overlap.test.ts) cover new IDs, permission changes and changed contracts. The overlap property
compares requests and results with fresh proposals in generated orders of deliveries.

## Alternatives

- **Queue one provider's reads.** Each request waits behind the preceding request, including a hung one, and a host can
  still teach the session through `readReply`.
- **Keep the starting selection and merge evidence at the end.** That can return a value from a field the session has
  since learned belongs to another measure. The [prototype search](../research/experiments/overlapping-reads/README.md)
  caught a planted fault of this kind.
