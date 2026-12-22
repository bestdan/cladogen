---
created: 2026-12-22
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/2
---

# Give each read failure a stable code and a remedy

A host has to choose what to do when a read fails, and error text cannot tell it. This design
gives every refusal on the read path a typed `ReadError` whose `code` maps to one remedy. It also
records the stage, the affected operation, role or output, and whether a request was attempted.
Unexpected exceptions stay as they are.

## What is true today

Every failure is a plain `Error`. `unauthorized operation` covers a stale binding, a duplicated
operation ID and an operation that is missing, which three different parties must fix. A failed
rediscovery after a drifted reply looks the same as a failed first discovery. While refreshing,
`session` counts any exception as an eviction, so a programming fault looks like a changed meaning.
`catalog` returns null for a fault as well as for a miss.

## Proposal

`ReadError` extends `Error` with these fields:

| Field        | Meaning                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------- |
| `code`       | Stable discriminant. One code per remedy                                                    |
| `stage`      | `request`, `discover`, `propose`, `validate`, `dispatch`, `refresh` or `decode`             |
| `target`     | The operation, or the input role or output name the caller chose. Absent for general faults |
| `dispatched` | Whether a request was attempted. True exactly at `dispatch`, `refresh` and `decode`         |
| `action`     | A sentence describing the remedy, for logs and developers                                   |
| `cause`      | The provider's original error. Present only on `provider_failed`, and not enumerable        |

### Decision table

| Condition                                                                        | Stage                               | Code                      | Remedy                                              |
| -------------------------------------------------------------------------------- | ----------------------------------- | ------------------------- | --------------------------------------------------- |
| Permission denied                                                                | `request`, before discovery         | `permission_denied`       | Require explicit authorization                      |
| Permission revoked during the read                                               | `validate`                          | `permission_denied`       | Require explicit authorization                      |
| Request changed during the read                                                  | `validate`                          | `invalid_request`         | Correct the caller                                  |
| No outputs, repeated output names, unsafe path input, unsupported representation | `propose` or `validate`             | `invalid_request`         | Correct the caller                                  |
| One measurement, parameter or label claimed under two roles                      | `propose` or `validate`             | `invalid_request`         | Correct the caller                                  |
| Publication absent, for another provider, or without a revision                  | `discover`, `refresh` or `validate` | `invalid_publication`     | Publisher fixes the contract                        |
| Duplicate operation ID, repeated or contradictory identity, inconsistent route   | `propose` or `validate`             | `invalid_publication`     | Publisher fixes the contract                        |
| Nothing matches                                                                  | `propose` or `validate`             | `no_match`                | Ask for missing evidence                            |
| Several eligible matches                                                         | `validate`                          | `ambiguous_match`         | Ask for disambiguation                              |
| Scope, unit, format or meaning version differs, or another input is required     | `propose` or `validate`             | `incompatible_definition` | Require a compatible definition                     |
| Malformed proposal, or one that selects an ineligible element                    | `validate`                          | `invalid_proposal`        | Reject the proposal                                 |
| Binding or catalog facts for another revision                                    | `validate`                          | `stale_binding`           | Rebuild against the current revision                |
| Reply without the expected revision, refresh succeeded                           | `dispatch`, body never read         | `stale_reply`             | Withhold data. A separate read may proceed          |
| Reply without the expected revision, refresh failed                              | `refresh`                           | The refresh failure's own | Follow that code. The next read must discover again |
| Missing field or invalid scalar                                                  | `decode`                            | `invalid_reply`           | Withhold the result and investigate the response    |
| Provider throws, or its publication is not JSON                                  | `discover`, `refresh` or `dispatch` | `provider_failed`         | Host owns transport retry policy                    |
| Optional catalog has no usable evidence                                          | Not a read stage                    | None. Returns null        | Authorize nothing on that basis                     |
| Unexpected exception                                                             | Unknown                             | None. Same object thrown  | Debug it. Never treat it as a missing match         |

The stages are those `session.read` reports. A host that calls `propose` directly gets
`permission_denied` at stage `propose`.

Zero and null are valid results. Nothing in the library retries.

## Decisions

### One code per remedy, with the stage kept separate

A code answers "what should the host do?", so conditions that share a remedy share a code and
differ in the message. A code per condition would give hosts a longer list with no extra choices.
The stage is a separate field because the same remedy can arise at several points.

### Codes name the party that can act

Where the evidence distinguishes the caller from the publisher, the code does too. If the caller
has claimed the same wording for two roles, an identity conflict is `invalid_request`. If a known
identity appears beside other wording, it is `invalid_publication`. A repeated identity is reported
before ambiguity, because no caller evidence can repair it.

### A failed refresh keeps its own code

After drift, a failed refresh reports the discovery failure at stage `refresh`. Reporting
`stale_reply` would tell the host it can read again when the contract is still unknown.
`stale_reply` therefore always means that the refresh completed.

### Unexpected exceptions are not wrapped

Wrapping them in a generic code would invite hosts to handle a bug. The cost is that such an
exception carries no stage. A host that needs to know whether a request was attempted compares
`counts.dispatches` before and after the read. The library does not validate a publication's
structure, so a malformed one usually surfaces this way.

### A fault while revalidating one entry does not fail the refresh

Letting it escape would block every read from that provider until the faulty part was fixed,
including reads that work today. The entry is kept without being counted as an eviction, and the
next refresh tries it again. If the revision changed, a read that needs the entry proposes a new
binding from the same publication. If it did not, the read reuses the entry and validates it before
dispatch. Either way a read that needs the faulty part meets the fault directly. The cost is that
the read which triggered the refresh does not report the fault.

### An unexpected fault also forces rediscovery on the next attempt

A requirement that fails before dispatch cannot learn that the contract changed. If faults were
exempt, a malformed publication would be reused for that requirement indefinitely. The cost is one
extra discovery for each repeated attempt.

### The provider's error is a cause, not a message

Generated messages and fields contain fixed text plus names chosen by the caller. A provider's error
can contain a URL, an input or a response, so it is available only through `cause`. It is not
enumerable, which keeps it out of `JSON.stringify` and object spreads. Loggers that follow `cause`
will still print it, and redacting it is the host's responsibility. Hosts should also keep input
values out of role and output names.

### The catalog returns null only for a refusal

`catalog` returns null when it has no matching facts or when its evidence cannot support a binding.
Any exception other than a `ReadError` now propagates.

## Not decided here

- Null does not say why a catalog had no answer. A host that needs the reason has to validate or
  propose for itself.
- Structural validation of publications.
- Whether a host shows, logs or retries a failure.
- Cache keys and cache lifetime.

## Graduation

- Decision records: one code per remedy, unexpected exceptions stay unwrapped, revalidation faults
  keep their entry.
- Conventions: a `dev_docs/read-failures.md` holding the decision table. The project README keeps
  the host-facing code list.
