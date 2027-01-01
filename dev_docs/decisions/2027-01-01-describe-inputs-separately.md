---
created: 2027-01-01
status: accepted
supersedes: 2026-12-30-list-operation-inputs-separately.md
convention: ../usage.md#list-what-a-calculation-needs
---

# List inputs in their own call

## Context

A host that makes its own call needs to discover the operation's parameters and body fields.
The reply listing can tell the host which outputs Cladogen can read.

## Decision

Give hosts `describeInputs(contract, operationId)`. It shares the operation selection and schema
walk of `describeReply`, then describes what can be sent, including required fields and defaults.

## Consequences

A host can list inputs even when the operation has no JSON reply. The two interfaces can describe
information specific to requests or replies.

## Revisit when

A host needs to discover operation IDs or relate one operation's output to another operation's input.

## Alternatives

A combined call would tie input discovery to a reply. Making apps parse OpenAPI would require
each app to handle references, nullable alternatives and path parameters on its own.

## Confirmation

The [input tests](../../tests/describe-inputs.test.ts) cover operation refusals, inlined references
and operations without replies. The [pinned document measurement](../research/2027-01-01-input-inventory-size.md)
records a larger request.
