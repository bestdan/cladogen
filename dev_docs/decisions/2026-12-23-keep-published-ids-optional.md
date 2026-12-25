---
created: 2026-12-23
status: accepted
convention: ../publisher-contract.md
---

# Published IDs are optional, and strict when supplied

> [!NOTE]
> 2026-12-25: A scope is no longer required. See
> [reading outputs that declare no scope](2026-12-25-read-outputs-that-declare-no-scope.md). The rules for IDs are unchanged.

## Context

Cladogen matches a caller's request against a publisher's contract by label, and by ID once a session has learned one.
The [independent run](../research/2026-12-22-independent-run/README.md) showed both sides of IDs. They let a session
follow a renamed measure. They also add a way to return the wrong one: an ID moved to another measure under unfamiliar
wording looks the same as a rename. Matching on labels alone does not have that risk, because an unknown label is refused.

The run also found that a new session accepted a contract giving two measures one ID. That is now refused. Its
[case authors](../research/2026-12-22-independent-case-freeze/README.md#gaps-the-authors-found) found that the
documentation did not say whether the first meaning version is trusted, or what happens when a known operation is asked
for under new wording.

## Decision

Publishers must supply a revision, a unique `operationId` for each operation, labels, units and scopes. IDs in
`x-identity`, on operations, inputs and measures, are optional. A publisher that supplies them must version them, use
each once in a scope and never reuse one for another meaning. The first meaning version a session sees is trusted, and
one ID serves one caller label for the whole session.

## Consequences

- Good, because a publisher can start without promising that its IDs are permanent.
- Good, because a publisher without IDs cannot cause the wrong value that a reused ID can.
- Bad, because without IDs a changed label is refused until the caller accepts the new wording.
- Bad, because the rule against reusing an ID cannot be enforced.
- Bad, because a publisher that gives one measure in two units in one scope can put the ID on only one of them.
- Bad, because one session can refuse new wording for an operation that a new session accepts.

## Revisit when

- Sessions are saved between runs. IDs and versions would then protect more, and a reused ID would do more harm.
- Evidence from real publishers shows that the required facts are too costly, or that IDs are usually reused.
- A caller can [require an exact ID and version](https://github.com/bestdan/cladogen/issues/15).

## Confirmation

`tests/errors.test.ts` covers repeated IDs, and `tests/session.test.ts` covers changed versions and wording that
conflicts with a known ID. `tests/independent.test.ts` runs the published cases. Nothing can confirm that a publisher
never reuses an ID.

## Alternatives

- **Require IDs:** asks every publisher for a permanent promise, although labels are enough when wording is stable.
- **Ignore IDs:** loses every read whose label changed to wording the caller does not accept.
- **Make the caller state a version:** refuses first reads from callers that do not know one. It fits better as an option.
