---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Keep separate synchronous and asynchronous read methods

## Context

Synchronous providers can return a value immediately. Network providers may wait in discovery, dispatch or both. A read can
skip discovery if the session already holds the contract. Permission can also stop a read before the provider is called.

## Decision

Keep `read` synchronous and make `readAsync` always return a promise. Both accept synchronous providers. Share selection,
validation and decoding between the two methods.

## Consequences

- Existing synchronous hosts can keep calling `read`. Asynchronous hosts can handle early refusals and failures during a wait
  through the same promise.
- Two entry points need documentation and coverage. A synchronous `read` that needs discovery starts its own even when
  an asynchronous download is in progress for that provider.

## Revisit when

- The library can change its synchronous API and there is evidence that hosts no longer need immediate results.

## Confirmation

[Session tests](../../tests/session.test.ts) exercise synchronous reads. The [overlap tests](../../tests/overlap.test.ts)
exercise a synchronous provider through `readAsync`, early refusals and a synchronous read during an asynchronous download.

## Alternatives

- **Let one method return either a value or a promise.** A provider that waits only during discovery could change the return
  type between calls as the session warms up. Early throws could escape a handler attached to the expected promise.
- **Make every read asynchronous.** Existing synchronous callers would have to change even with offline providers.
