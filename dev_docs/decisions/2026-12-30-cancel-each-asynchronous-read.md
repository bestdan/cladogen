---
created: 2026-12-30
status: accepted
convention: ../usage.md
---

# Give each asynchronous read its own cancel signal

## Context

Closing a screen can make one read unnecessary while another still needs the shared contract download. The session knows
who is waiting. The host owns the transport and decides how long it may run.

## Decision

Accept an optional signal by its shape so the runtime needs no web or Node types. A cancelled read rejects with the signal's
own reason. Leave a shared download running while another read or update needs it. When the last waiter cancels, drop the
download and ignore its eventual result.

## Consequences

- A cancelled read stops waiting and cannot teach the session. Other waiters can still use the same download.
- Provider work can outlive its last waiter, and a replacement download can run alongside it. The host still has to limit
  discovery's time, as the [Expo example](../../example/index.tsx) does with its own timer.

## Revisit when

- Abandoned downloads consume enough network or server resources to justify a way for the session to ask the provider to
  cancel shared work.

## Confirmation

[Overlap tests](../../tests/overlap.test.ts) cover cancellation during discovery, dispatch and rediscovery, and check the
rejection reason and the handling of results that arrive later. A temporary probe on an Android emulator with React Native
0.88.2 observed that a cancelled read received the signal's own `AbortError` reason during both discovery and dispatch.
The probe left no lasting test. iOS was untested.

## Alternatives

- **Let the host cancel its own fetches only.** This can stop a dispatch, but cancelling discovery with a screen's signal
  would also fail reads from other screens that share the download.
- **Reject a cancelled read with a `ReadError`.** The host already knows why the read stopped, so it gets the signal's own
  reason.
