---
created: 2026-12-25
status: proposed
---

# Let a publisher declare that an operation or output was removed

A publisher can remove an operation or one of its outputs on purpose, with nothing to replace it. Today an installed client
cannot tell that from a mistake or from wording it does not know, so all it can do is report a failure. This design adds a
removal notice to the contract. When a caller asks for something that has a notice, Cladogen refuses the read with a new
code, `removed`, and says whether the operation or an output is gone, and which output. The difference between `no_match`
and `removed` is the one between HTTP's `404 Not Found` and
[`410 Gone`](https://www.rfc-editor.org/rfc/rfc9110.html#name-410-gone). The client decides what to do about it, such as
hiding the figure. A notice can only cause a refusal, never a value.

## What is true today

A weather app reads two outputs, precipitation and wind run. The publisher retires its wind sensors and removes wind run.
These results come from running the library at `4c38ddb` on a changed copy of the weather fixture:

| What the contract holds after the removal             | What the read of both outputs gives |
| ----------------------------------------------------- | ----------------------------------- |
| Nothing else with that label                          | `no_match`                          |
| The same label under another scope or in another unit | `incompatible_definition`           |
| A `$ref` elsewhere in the reply schema                | `invalid_publication`               |
| A new field with the same label, scope and unit       | **The new field's value**           |

- **The remedies do not help.** They ask for an accepted label, a compatible definition or a corrected contract. None can
  bring back a value that is gone.
- **A read is all or nothing.** Precipitation is not returned either.
- **The client can already recover.** The error names the output, and Cladogen has not sent a request. Reading
  again without wind run returned precipitation.
- **Repeating the same refused read costs a download.** Each repeat fetches the contract again. The read without wind run
  did not.
- **A known ID does not prevent the last row.** The session had learned the removed output's ID, and still accepted a
  field with another ID because its label, scope and unit matched.

In the same test, removing the whole operation gave the same four results: `no_match` if nothing else has its label,
`incompatible_definition` if only a POST does, `invalid_publication` if another path is a `$ref`, and the new operation's
value if another GET takes the label.

## Proposal

### The notice for an output

An operation can list its removed outputs in `x-removed`:

```json
"x-removed": [
  {
    "labels": ["Wind run", "Wind distance"],
    "scope": "Observed",
    "unit": "km",
    "parent": "observed",
    "reason": "The stations no longer have wind sensors."
  }
]
```

| Field    | Needed                                | Meaning                                                                      |
| -------- | ------------------------------------- | ---------------------------------------------------------------------------- |
| `labels` | Always                                | Every `title` the output has had, because an old client may know only one    |
| `unit`   | Always                                | Its unit                                                                     |
| `scope`  | If it had an `x-scope`                | That `x-scope`                                                               |
| `parent` | Unless it was at the top of the reply | The name of the object that directly held it. A caller can use it as a scope |
| `reason` | Never                                 | Text for people. Cladogen ignores it, and any field not listed here          |

An output that was published in two scopes or units needs one entry for each one removed.

An entry matches nothing if `labels` or `unit` is missing or empty, or if any of the first four fields has the wrong
type. An `x-removed` that is not a list holds no notices. A malformed notice therefore never blocks a read.

### The notice for an operation

A removed operation is no longer under `paths`, so its notice goes in `x-removed` at the top of the document:

```json
"x-removed": [
  {
    "labels": ["Observed wind"],
    "operationIds": ["observedWind"],
    "reason": "The stations no longer have wind sensors."
  }
]
```

| Field          | Needed | Meaning                                                                                                       |
| -------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| `labels`       | Always | Every `summary` the operation has had                                                                         |
| `operationIds` | Always | Every `operationId` it has had, for a host that [names the operation it calls](#when-the-host-makes-the-call) |
| `reason`       | Never  | As for an output                                                                                              |

It covers all the operation's outputs, so they need no notices of their own. A read matches it by label, and a host-made
call matches it by `operationId`. A list that is missing, empty or malformed matches nothing.

When a notice matches the requested operation, the rules below for outputs apply here too. If no live operation fits,
`removed` replaces the refusal that says so. If one or more fit, the read is refused as `invalid_publication`. An operation
that Cladogen cannot read, such as a POST in an ordinary read, does not fit. A removed operation is reported before
anything about inputs or outputs, because without it there is nothing to check.

### Matching an output

A notice matches a requested output when one of its labels is accepted by the caller and its scope and unit are the ones
asked for. Labels and scopes are compared as they are for a live output. So a scope can also come from the operation's
current description or the parent's name, if the caller lists that wording in `contexts`. The unit is compared exactly
with the caller's, however live outputs state theirs.

| Live output matches | Notice matches | Result                                                               |
| ------------------- | -------------- | -------------------------------------------------------------------- |
| No                  | No             | As today                                                             |
| Yes                 | No             | As today                                                             |
| No                  | Yes            | `removed`, in place of today's refusal for finding nothing that fits |
| Yes, one or more    | Yes            | `invalid_publication`, because the contract contradicts itself       |

- **A live output matches if it could be selected:** its label or known ID, scope, unit and type all fit. A forecast with
  the same label does not conflict with a notice for the observation.
- **`removed` replaces only the refusals in the first three rows of
  [the first table](#what-is-true-today).** That includes a part with the same label that cannot be read, such as a list.
  Every other refusal stands, such as a changed meaning version, a conflicting ID, a `$ref` around the whole reply or an
  unsupported request.
- **`removed` names an output only when the operation and inputs pass every check.** Otherwise an ambiguous operation could be
  reported as a removed output. The built-in proposer reaches the outputs before some of those checks run, so the build
  has to allow for that.
- **A live output behind a `$ref` is not seen.** The contradiction is then missed, and the client is told `removed`.

**Outputs with no scope.** [Issue #39](https://github.com/bestdan/cladogen/issues/39) proposes `scope: null` for a caller
that asks for no fixed condition, and matches it only to outputs that declare none. A notice follows the same rule:

| Notice     | Live output with the same label and unit | Caller asks for `Observed` | Caller asks for `null` |
| ---------- | ---------------------------------------- | -------------------------- | ---------------------- |
| No scope   | `Observed`                               | The live value             | `removed`              |
| `Observed` | No scope                                 | `removed`                  | The live value         |

### What the client does

`removed` means: do without it, or use a fallback the host already has. The error has the fields every
`ReadError` has. `target.kind` is `operation` or `output`, and for an output `target.name` is the caller's own name for
it. The `reason` text is not included.

A publisher can remove anything at any time. Cladogen signals it, and the host decides what to do. A host does best to
choose in advance for every output it asks for:

| The author's choice  | When `removed` names that output                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| Hide it              | Read again without it, and leave the figure out                                                         |
| Say so               | Read again without it, and show that the value is no longer available                                   |
| Use a known fallback | Read again asking for the fallback, which is a requirement of its own                                   |
| Close the feature    | If the feature means nothing without it, say that the service no longer offers it. The rest still works |

None of these tells people to update, because an update may not exist and may not be needed. A host can test its choices by
adding a notice for each output in turn and checking that the app still works.

If `removed` names the operation, every output of that read is gone, so there is nothing to read again. The host uses a
fallback or closes the feature.

If several outputs were removed, each read names one, so the host repeats until the read succeeds or nothing is left. It
should not ask again for what was removed until the next session, because repeating a refused read downloads the contract
each time.

### When the host makes the call

[Issue #34](https://github.com/bestdan/cladogen/issues/34) proposes reading a reply that the host already has, for
operations that Cladogen does not call, such as a POST. Notices have to work there too:

- **Cladogen needs the OpenAPI document, not only the reply's schema.** The issue proposes passing the reply's schema, a
  provider name, an operation ID and a contract version. That leaves out both kinds of notice, and the operation's
  description, which can supply a scope. Passing the document and the `operationId` includes them all.
- **A removed operation is found by its `operationId`,** because that is how the host names it.
- **Report `removed` before the call when possible.** The issue lets a host select its outputs first. A removal found then
  costs no call.
- **Never repeat a call because of a removal.** The contract can change between selecting and calling, so the host may
  already have a reply when it learns that an output is gone. It reads that same reply again, against the contract version
  the reply names, without the removed output. The call may be slow or expensive.

Cladogen does not see the inputs of such a call, so it checks only the operation before it reports `removed`.

### What the publisher does

- **Add the notice in the same contract version that drops the operation or output.**
- **Keep it for good.** Clients save nothing between runs and can return after any time.
- **Delete it only if the same operation or value comes back.** One with another meaning needs its own label,
  and an operation its own `operationId`. It cannot take any that the notice lists, even an early one, because an old
  client would take it for the one that was removed.
- **Tell apart operations that share a label.** A notice for one of them also matches the other, and blocks it. Give the
  remaining one its own label.
- **Tell apart outputs that share a label and unit.** If one of them is removed and none declares a scope, its notice also
  matches a `scope: null` request for the one that remains, and blocks it. The same fix applies.
- **Keep an operation's description if it supplies a scope.** If the wording changes, a caller that knows only the old
  wording no longer matches the notice, and gets `no_match` or another refusal. The same change already breaks its reads of
  live outputs that have no `x-scope`.
- **Check it in CI.** Compare the new contract with the last one. An operation that disappeared needs a notice, or a
  person's confirmation that it was renamed. So does an output whose label, scope and unit are no longer published.
  Cladogen sees one contract at a time, so it cannot do this. Without a notice, a client still gets one of the results in
  the first table, including another field's value.

### Order of work

Build this before the first host releases a client. A client released without it reports every removal as a failure until
it is updated. Reads that name a scope do not depend on issue #39. A publisher that declares no scopes needs both.

Notices must also work for issue #34, so its entry point has to accept them from the start. A host that makes its own
calls gets nothing from this design until both are built.

## Decisions

### Refuse with a new code, and let the host read again

`removed` has a remedy that no other code has, which is the
[condition for adding one](../decisions/2026-12-22-one-failure-code-per-remedy.md). When Cladogen makes the call, the
refusal costs no request. The host stays in charge of what is left out.

- **Rejected: mark each output required or optional in the request.** It still needs the `removed` code for a required
  output. It can be added later if hosts find reading again too awkward.
- **Rejected: return a marker beside the other values.** Every host would have to check every value for a third state. One
  that forgot would treat the marker as a result.
- **Rejected: keep publishing the output as null.** Null means there is no value this time. The client could not tell that
  from a removal.

### Signal a removal, and leave the choice to the host

Cladogen reports a removal as clearly as it can: its own code, and what is gone. It does not make a caller say in advance
what to do about it. A host that treats every code alike still fails safely, but shows a declared removal as a failure.

- **Rejected: require a choice for every output.** It adds work to every caller for something that may never happen, and
  Cladogen could check only that a choice exists, not that the host acts on it.

### Refuse a contract whose notice matches something live

Either the operation or value came back and the notice was left behind, or another one took over the label. Only the publisher
knows which, and in the second case returning the value would be wrong. The cost is that a forgotten notice, or a reused
label, blocks reads that would work without the notice until the publisher corrects the contract.

- **Rejected: return the live value.** It ignores the only evidence that the label may have been reused.
- **Rejected: report `removed`.** It tells the client to do without a value because of a publisher's mistake.

### List notices where the removed part was, with their own fields

An output's notice stays on its operation. An operation's notice is at the top of the document, because nothing is left
under `paths` to hold it.

- **Rejected: a copy of the old schema.** It holds only the last label, and it brings in rules for IDs and unreadable
  parts that a notice does not need.
- **Rejected: a flag on the field, left in the reply schema.** Other tools would still see a field that no reply contains.
  So would a client with an older Cladogen, which would send a request that could only fail.
- **Rejected: one list for both.** Each output's entry would then have to identify its operation as well.
- **Rejected: keep a removed operation under `paths`, marked as gone.** Other tools would still offer it.

### Leave IDs out of a notice

Published IDs are optional and a new session knows none, so labels have to be enough. If every earlier label is listed,
an ID adds nothing for a caller that matched by label. The cost is that a caller that reached the output only through an
alias catalog does not see the notice.

### A notice is always enough to remove something

A publisher can drop an operation or output as soon as the notice is in place, even if an installed client was built
around it. It does not wait for a client update. Adapting is the client's job, and the notice gives it what it needs to do that.

The cost is that a feature built on one output can close with no replacement ready. A client that does not handle
`removed` fails as it does today.

- **Rejected: wait for an update when a client cannot do without the value.** The publisher would have to know what every
  client needs, and clients would have less reason to adapt.
- **Rejected: always wait for an update.** It also delays removals that every client already handles.

## Not decided here

- Declaring that an input or a text value was removed.
- Announcing a removal in advance. OpenAPI's `deprecated` may be enough.
- Pointing to a related value. Publishers can mention one in `reason`, but Cladogen will never follow it.
- Whether Cladogen should supply the CI check for publishers.

## Graduation

- **Decision records:** one for each choice above.
- **Conventions:** `dev_docs/publisher-contract.md` gets the notice and the publisher's duties. `dev_docs/read-failures.md`
  and the README's table get the code.
- **Tests:** the read property in `tests/reuse.test.ts` generates notices, so cached and new sessions must agree.
