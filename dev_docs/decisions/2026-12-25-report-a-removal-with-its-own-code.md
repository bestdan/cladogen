---
created: 2026-12-25
status: accepted
convention: ../read-failures.md
---

# Report a declared removal with its own code, and let the host read again

## Context

A publisher can remove an operation or an output on purpose, with nothing to replace it. A client could not tell that from
a mistake. It got `no_match`, `incompatible_definition` or `invalid_publication`, and the remedy of each asks for something
that cannot bring the value back.

A read returns every output or none, so one removed output also withholds the others.

## Decision

A publisher declares a removal with a notice in `x-removed`. If the caller asks for something that a notice describes, and
nothing live fits, the read is refused as `removed`. The error names the operation, or the caller's own name for the output.
The host can then ask again without that output.

- `removed` replaces only the refusals that say nothing fits: no match, another scope, unit or type, and a `$ref` that might
  hide a match. Every other refusal keeps its code, such as a changed meaning version, a conflicting ID, or a `$ref` around
  the whole reply.
- An output is named only once the operation and the inputs pass every check. The proposer takes the first matching
  operation, and the notice in the wrong one says nothing about this read. So the proposer runs those checks before it
  reports a removed output.
- A malformed notice matches nothing.

## Consequences

- Good, because a host can tell a removal from a failure, and act on it before any request is sent.
- Good, because a notice can only cause a refusal. It never leads to a value.
- Bad, because each refusal names one output. If several were removed, the host has to repeat the read for each.
- Bad, because repeating a refused read downloads the contract each time, as for any other refusal.
- Bad, because a live output behind a `$ref` is not seen, so it is reported as removed if a notice describes it.

## Revisit when

- Hosts find reading again too awkward. Letting a request mark an output as optional could be added without breaking callers.

## Confirmation

`tests/removed.test.ts` checks each refusal that `removed` replaces, and the ones it does not, for reads and for calls the
host makes. `tests/reuse.test.ts` adds notices to its random publications, so cached and new sessions must agree.

## Alternatives

- **Mark each output required or optional in the request:** a required output would still need the code.
- **Return a marker beside the other values:** a host that forgot to check for it would treat the marker as a result.
- **Keep publishing the output as null:** null means there is no value this time, not that there never will be.
