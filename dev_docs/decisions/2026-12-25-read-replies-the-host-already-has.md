---
created: 2026-12-25
status: accepted
convention: ../read-failures.md
---

# Read a reply that the host already has, from the whole document and an operation ID

## Context

Cladogen sends only GET requests. A host whose operation is a POST makes the call itself, and still has to find the right
value when a field is renamed or moved. It could do that only by describing its operation as a GET with no inputs and
returning the reply from `dispatch`, so the contract it passed in was false.

Such a call can be slow or expensive. The contract can change while it runs, and other reads can teach the session new IDs.

## Decision

`session` has two more methods, which take the same provider name, OpenAPI document and wanted outputs. `checkOutputs` refuses
before the call what the contract cannot supply. `readReply` also takes the reply and returns the values. Neither sends
anything.

- **On the session,** so that IDs and labels learned from one reply protect the next, whoever made the call.
- **The whole document,** because an output's scope can come from the operation's description, and a notice about the
  operation can be anywhere in the document.
- **The operation is named by `operationId`,** because the host has already chosen what to call. Its method and inputs are
  not read. Its meaning version is, and a changed one is refused as in any read.
- **`readReply` selects again** instead of using what the check found. An ID learned in between can point to another field.
- **The contract version is compared first.** A mismatch is `stale_reply`, whatever else is wrong with that contract.
- **`dispatched` is false for every refusal,** because Cladogen sent nothing. The stage for a fault in the reply is `reply`.

## Consequences

- Good, because the contract passed in is the publisher's own.
- Good, because the host can read one reply many times: without a refused output, or with a newer document.
- Good, because later checks on the document need no new argument.
- Bad, because a host whose transport has no OpenAPI document must write a small one.
- Bad, because Cladogen cannot tell whether the host called the operation it names, or sent the right inputs.
- Bad, because a host could read `dispatched: false` as "nothing was called" and call again. The README warns about it.
- Bad, because an operation's meaning version learned from these replies does not protect Cladogen's own reads of the
  same operation. Those reads tie the ID to the caller's label, and there is none here. The other direction does work.
- Bad, because each reply is matched from the start. Nothing is cached.

## Revisit when

- A host needs a reply whose outputs are declared under a status other than `200`. An optional status could be added without breaking
  callers.
- Matching each reply again costs a host noticeable time.

## Confirmation

`tests/reply.test.ts` checks that each output refusal has the same code here as in an ordinary read of the same reply schema.
`tests/reuse.test.ts` mixes these replies into its random reads, so what either kind teaches is checked against the other.

## Alternatives

- **A separate function:** the host would have to keep and pass the learned IDs.
- **Only the reply's schema, with a provider name, operation ID and contract version:** it leaves out the operation's
  description and any notice in the document.
- **`checkOutputs` returns a handle that reads the reply:** it suggests that the selection is fixed at the check, and a new
  document or fewer outputs would need a new handle anyway.
- **Select the operation by its label, as a read does:** the label could match an operation that the host did not call.
- **`dispatched: true` once the host has a reply:** the field would then describe something that Cladogen did not do and cannot
  see.
