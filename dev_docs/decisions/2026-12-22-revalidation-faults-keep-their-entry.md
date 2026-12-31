---
created: 2026-12-22
status: accepted
convention: ../read-failures.md
---

# A fault while revalidating a cached binding keeps the entry

## Context

When a provider's contract is rediscovered, `session` revalidates every cached binding against it.
It used to count any exception as an eviction, so a programming fault looked like a changed meaning.
One malformed part of a contract can make revalidation throw for the bindings that use it, while
the rest of the contract still works.

## Decision

A `ReadError` during revalidation evicts the entry. Any other exception keeps the entry for the next
refresh, does not count as an eviction and does not fail the refresh.

This covers a refresh that a read makes. `session.update`, added later, keeps only the bindings that
pass the check ([issue #27](https://github.com/bestdan/cladogen/issues/27)). It drops one that meets
any other exception, which still does not count as an eviction or fail the update.

If the revision changed, a read that needs the entry proposes a new binding from the same contract.
If it did not, the read reuses the entry and validates it before dispatch. A read that needs the
faulty part therefore meets the fault itself.

## Consequences

- Good, because reads that do not need the faulty part keep working.
- Good, because the eviction count reflects only refusals.
- Bad, because the read that triggered the refresh does not report the fault.

## Revisit when

- The binding cache changes what it may reuse. A kept entry is safe only because its revision is
  checked and every binding is validated again before dispatch.

## Confirmation

`tests/errors.test.ts` covers a revalidation fault, the reads that follow it and the counts.

## Alternatives

- **Fail the refresh:** blocks every read from that provider until the faulty part is fixed.
- **Evict the entry:** reports a programming fault as a changed meaning.
