---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Share asynchronous contract downloads and their failures

## Context

Many reads of one provider can start together. Contract documents can be large, and downloading one copy per read allows
an earlier answer to arrive last. Startup and background updates need the same document as reads do.

## Decision

Share one active download per provider name among asynchronous reads that need discovery and calls to `update`. Share the
download's failure with every waiter at its own stage. Reads that can use the held contract continue. During a download shared
with an update, a reply that contradicts the held contract prevents a same-version answer from restoring it. If such a shared
download fails, any contract still usable stays usable.

## Consequences

- A group of reads or updates can use one download. A synchronous read that needs discovery runs its own and can install
  the contract before the shared download finishes.
- A failed download can fail several reads together. A hung download holds up all waiters that still need it, so the host
  must set its time limit.
- A download shared only by reads can install an outdated contract. The read whose reply names a different version loses
  one read to `stale_reply` and decodes no value from that reply. A read-only download failure can also make a held contract
  unusable even if no reply contradicted it.

## Revisit when

- Shared failures regularly hold up reads for which the host could fetch a contract independently, or the read-only
  reinstall causes frequent refusals.

## Confirmation

[Overlap tests](../../tests/overlap.test.ts) cover shared discovery and failure, a failed read-started download joined by
an update, and a contradicted version answered by either a full document or `'unchanged'`. The property also runs orders
with no update participating.

## Alternatives

- **Fetch separately for every read.** Each read pays for the document, and out-of-order answers could replace newer contracts.
- **Try a separate download after a shared failure.** During an outage, each waiter can pay for another timeout rather than
  letting the host decide when to try again.
