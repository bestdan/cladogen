# What a publisher must provide

The least a publisher can supply for Cladogen to read its API, what each optional fact buys, and what
Cladogen never relies on. [The decision record](decisions/2026-12-23-keep-published-ids-optional.md) says why.

## Always required

| Fact                                                                     | If it is missing or wrong                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| A new revision, in `info.version`, for every contract change             | Cladogen keeps using the old contract and can return the wrong value             |
| Each reply names the revision that produced it                           | A missing or different revision is refused. A false one can hide a changed value |
| A unique `operationId`                                                   | Refused                                                                          |
| Labels in wording the caller accepts, for the first read in each session | Refused                                                                          |
| Each output is a `number` whose `description` is exactly `Unit: <unit>`  | Refused                                                                          |
| One scope for each output                                                | Refused                                                                          |

- **Reply revision:** Cladogen does not fix where it travels. The host's adapter reads it from the reply and returns it
  as `revision`, beside `body`.
- **Labels:** an operation's `summary`, an input's `description` and an output's `title`. Each is compared as a
  whole, ignoring case and spacing. On a first read the accepted wording must match only one operation in the document,
  one input of that type and format in the operation, and one output in that scope and unit. Otherwise the read is
  refused as ambiguous.
- **Scope:** `x-scope`, compared exactly, or wording that the caller lists in `contexts`. That wording must be the
  whole operation description or the name of the object that directly holds the output. If they disagree, the output
  has no scope.
- **Contract subset:** reads are GET only, and inputs are required string parameters in the path or query. Every path
  needs a `get` operation with a `summary`, every parameter a `description`, and every response field that is not an
  object a `title`. Without them a read can throw an unexpected exception, even when the caller did not ask for that
  part. The host must reduce a larger document to this subset first.

## Required if the publisher supplies IDs

An operation, input or output can carry an ID in `x-identity`, an object with two strings: `id`, and `version` for its
meaning version.

| Rule                                                                       | What Cladogen does                                                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Give it a `version`, and change that when the meaning changes incompatibly | Refuses a version that differs from the one the session knows. It does not check that a version is present |
| Use it once in each scope                                                  | Refuses to select an element whose ID [appears twice in one scope](read-failures.md#rules)                 |
| Never reuse it for another meaning                                         | **Cannot detect this.** It can return the wrong measure                                                    |

The last rule rests on the publisher alone. If a known ID moves to another measure under wording the session has not
seen, it looks the same as a rename. A publisher that cannot promise this should leave IDs out.

If one measure is published in two units in one scope, give the ID to one of them. The other can still be read by its
label.

## Optional

| Fact                                             | What it buys                                                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| IDs                                              | A session follows an element whose label changed, and can settle a tie with elements it does not know |
| `x-scope`                                        | The scope does not depend on wording the caller lists                                                 |
| An [alias catalog](../README.md#how-reads-work)  | A host can match new wording it was not given. It needs IDs, versions and new facts for each revision |
| Declining to run a request for an older revision | It avoids a wasted request. Cladogen discards the reply either way                                    |

## Never relied on

The same ID at two publishers is not evidence that they mean the same thing. Each publisher's history is separate.

## What a session remembers

Nothing is saved. IDs, versions and learned labels protect reads only within one session, so a restarted app begins
again from labels.

- **The first meaning version seen is trusted.** A caller never states one. The session then refuses any other version
  of that element. A new session accepts whichever version is current.
- **An ID keeps the main label of the requirement that first read it.** A later requirement with another main label
  for the same element is refused as `invalid_publication`, although a new session would accept it. The runtime cannot
  tell a caller's new wording from a reused ID. If the meaning is the same, keep the main label and add the new wording
  as an alias.

## Limits

Every publisher tested so far was synthetic. Nothing here shows how many real publishers can meet this list, or what it
would cost them.
