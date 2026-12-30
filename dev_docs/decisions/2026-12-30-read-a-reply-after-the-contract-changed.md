---
created: 2026-12-30
status: accepted
convention: ../read-failures.md
---

# Read a reply after the contract changed, if the new contract asks for it in the same way

## Context

A session learns that a contract changed from the version that a reply names. It used to discard that reply, download the
new contract and refuse the read as `stale_reply`. So every change to a contract cost each app one refused read, even if it had
nothing to do with what the app asked for. If the query was slow, the app paid for it twice.

The server had often answered already. If the new contract leads to the same request, the discarded reply holds what the next
read would ask for.

## Decision

After such a reply, `read` downloads the contract once, as before. It then selects the operation, inputs and outputs again,
under the normal rules, and reads the reply only if all of these are true:

- **The reply and the new contract name the same version.** If the contract changed again before the download, the reply is
  discarded, and nothing more is downloaded.
- **The new contract leads to exactly the same request:** method, path, query and input values. It is compared with what
  Cladogen built, not with what the adapter then made of it.
- **Every requested output is selected.** An output that moved is read from its new place, because the reply was made from the
  new contract.
- **The reply has a body.** `null` counts as none, because an adapter may return it for a server that declined the request.

Otherwise the read is refused as `stale_reply`, whatever the reason, and the body is not used. That includes permission that was
withdrawn meanwhile, and an unexpected exception. The next read meets the reason itself, before anything is sent.

The session learns only once the values are decoded, and only what the new contract says. If the values can't be decoded, the
refusal is the one that any other reply would get, such as `invalid_reply`.

## Consequences

- Good, because a change that doesn't affect a read no longer refuses it.
- Good, because a slow query isn't sent twice.
- Good, because the value is the one that the next read would have returned, by the same rules.
- Bad, because it saves nothing if the server declines requests for an older version, or if the route or an input was renamed.
- Bad, because an adapter that passes on the body of an error now gets `invalid_reply` where it got `stale_reply`. The usage
  guide tells adapters to leave such a body out.
- Bad, because a custom proposer can be asked twice in one read.

## Revisit when

- `read` becomes asynchronous. The caller, or another read, could then change more while the contract downloads.
- Contracts change so often that replies and downloads regularly name different versions.

## Confirmation

`tests/drifted-reply.test.ts` has a case for each condition. `tests/reuse.test.ts` compares every such reply with a fresh proposal
from the new contract, in random sequences. A planted bug drops each condition in turn. A
[model check](../research/2026-12-30-late-reply-model-check/README.md) tried every sequence of four steps in a small world. In the
[independent cases](../research/2026-12-22-independent-run/README.md), 19 reads that were refused as `stale_reply` now return a
value. Wherever the next read asks for the same output and has a key that accepts it, the path is the one in that key.

## Alternatives

- **Keep refusing every such reply:** simpler, but the app pays for changes that don't concern it.
- **Refuse if an output moved:** the reply and the new contract name one version, so the new place is right.
- **Download again if the versions differ:** a contract that keeps changing could hold up a read without end.
- **Report why the reply wasn't read:** the remedy is the same, to read again, and the next read reports the reason.
- **Do the same in `readReply`:** the host supplies the contract there, and can already read the same reply with another one.
