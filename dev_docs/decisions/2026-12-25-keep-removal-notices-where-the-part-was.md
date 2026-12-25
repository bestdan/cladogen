---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Keep a removal notice where the removed part was

> [!NOTE]
> 2026-12-25: Cladogen now reads text, which has no unit. Its notice
> [gives the type instead](2026-12-25-give-the-type-in-a-notice-for-text.md). The rest is unchanged.

## Context

A notice has to identify what is gone to a client that knows only its old wording. Other tools read the same document, and
should not see something that no longer exists.

## Decision

An operation lists its removed outputs in its own `x-removed`. A removed operation is listed in `x-removed` at the top of
the document, because nothing is left under `paths` to hold it. Each kind of notice has its own few fields.

- A notice's scope is worked out as for a live output, from its `scope`, its `parent` and the operation's description.
- A read finds an operation's notice by label. A host that makes the call names the operation by `operationId`, so its
  notice is found by that. A fault in one of the two lists does not affect the other.

## Consequences

- Good, because an output's notice need not identify its operation.
- Good, because other tools ignore `x-removed` and see only what exists.
- Bad, because an output that got its scope from the operation's description loses its notice if that wording changes.
- Bad, because `unit` is required, so a notice cannot yet describe an output that has none. Such an output cannot be read
  either.

## Revisit when

- Cladogen reads an output that has no unit, such as text. A notice without a unit matches nothing today, so giving it a
  meaning would not change any result.

## Confirmation

`tests/removed.test.ts` covers the scope rules, each malformed field, and matching by label and by `operationId`.

## Alternatives

- **A copy of the old schema:** holds only the last label, and brings in rules for IDs and unreadable parts.
- **A flag on the field, left in the reply schema:** other tools and older clients would still ask for it.
- **One list for operations and outputs:** each output's entry would have to identify its operation too.
- **A removed operation kept under `paths`, marked as gone:** other tools would still offer it.
