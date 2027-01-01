# Read failures

Every refusal on the read path is a `ReadError`, defined in [`src/errors.ts`](../src/errors.ts).
Its `code` answers one question for the host: what should happen next? The
[usage guide](usage.md#when-a-read-fails) lists the codes for hosts. This page maps each
condition to its code and gives the rules to follow when changing the read path.

## Conditions, stages and codes

| Condition                                                                                                                                                           | Stage                                          | Code                      | Remedy                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------- | ------------------------------------------------------ |
| Permission denied                                                                                                                                                   | `request`, before discovery                    | `permission_denied`       | Require explicit authorization                         |
| Permission revoked during the read                                                                                                                                  | `validate`                                     | `permission_denied`       | Require explicit authorization                         |
| Request changed during `read`. `readAsync` uses a copy instead                                                                                                      | `validate`                                     | `invalid_request`         | Correct the caller                                     |
| No outputs, repeated output names, a requested output whose `scope` is missing or is neither text nor null, unsafe path input, unsupported representation           | `propose` or `validate`                        | `invalid_request`         | Correct the caller                                     |
| One measurement, parameter or label claimed under two roles                                                                                                         | `propose` or `validate`                        | `invalid_request`         | Correct the caller                                     |
| A series with no `key`, with a `key` that names no column, with no column besides the key, or with repeated column names                                            | `validate`                                     | `invalid_request`         | Correct the caller                                     |
| Publication absent, for another provider, or with no usable `info.title` or `info.version`                                                                          | `discover`, `refresh`, `propose` or `validate` | `invalid_publication`     | Publisher fixes the contract                           |
| Duplicate operation ID, repeated or contradictory identity, another parameter with an input's query name, inconsistent route                                        | `propose` or `validate`                        | `invalid_publication`     | Publisher fixes the contract                           |
| Nothing matches                                                                                                                                                     | `propose` or `validate`                        | `no_match`                | Ask for missing evidence                               |
| A removal notice describes what the caller asks for, and nothing live fits                                                                                          | `propose` or `validate`                        | `removed`                 | Do without it, or use a fallback                       |
| A removal notice describes something that is still live                                                                                                             | `propose` or `validate`                        | `invalid_publication`     | Publisher fixes the contract                           |
| Several eligible matches, by current or earlier label or by known ID                                                                                                | `propose` or `validate`                        | `ambiguous_match`         | Ask for disambiguation                                 |
| An optional parameter that would be left out, but that has the current or earlier label or known ID of an input                                                     | `propose` or `validate`                        | `ambiguous_match`         | Ask for disambiguation                                 |
| One eligible operation or output, and a part that cannot be read, with the same current or earlier label and in the same number of lists                            | `propose` or `validate`                        | `ambiguous_match`         | Ask for disambiguation                                 |
| The only match cannot be read, such as an operation that is not a GET or whose path lists parameters, or a value in a list                                          | `propose` or `validate`                        | `incompatible_definition` | Require a compatible definition                        |
| The columns of a series are in different lists                                                                                                                      | `validate`                                     | `incompatible_definition` | Ask for each list as a series of its own               |
| Malformed parameter, no `paths` or `operationId`, or a parameter of the operation that can't be followed                                                            | `propose` or `validate`                        | `invalid_publication`     | Publisher fixes the contract                           |
| Malformed request body or a request body reference of the selected operation that can't be followed                                                                 | `propose` or `validate`                        | `invalid_publication`     | Publisher fixes the contract                           |
| A parameter whose schema can't be followed, if it is required or an input names it                                                                                  | `propose` or `validate`                        | `invalid_publication`     | Host fills it in, or publisher fixes the contract      |
| A reference in what is compared of the reply that cannot be followed, unless a removal notice describes the output and nothing live fits                            | `propose` or `validate`                        | `invalid_publication`     | Host fills it in, or publisher fixes the contract      |
| A path anywhere in the document that can't be followed, or a `$ref` in place of an operation, unless a removal notice describes the operation and nothing live fits | `propose` or `validate`                        | `invalid_publication`     | Host fills it in, or publisher fixes the contract      |
| Text that is not read, or whose list has none of the caller's values                                                                                                | `propose` or `validate`                        | `incompatible_definition` | Require a compatible definition                        |
| Scope, unit, format or meaning version differs, or the operation requires a parameter that the read does not fill                                                   | `propose` or `validate`                        | `incompatible_definition` | Require a compatible definition                        |
| The operation requires a request body                                                                                                                               | `validate`                                     | `incompatible_definition` | Require a compatible definition                        |
| Malformed proposal, one that selects an ineligible element, or one for a series without exactly the wanted columns                                                  | `validate`                                     | `invalid_proposal`        | Reject the proposal                                    |
| Binding or catalog facts for another contract version                                                                                                               | `validate`                                     | `stale_binding`           | Rebuild against the current contract version           |
| Reply without the expected contract version, refresh completed, and the held contract [can't read it](#rules)                                                       | `dispatch`, body never decoded                 | `stale_reply`             | Withhold data. A separate read may proceed             |
| Reply without the expected contract version, refresh failed                                                                                                         | `refresh`                                      | The refresh failure's own | Follow that code. A later read can discover again      |
| Reply to the host's own call names another contract version, or none                                                                                                | `reply`, body never read                       | `stale_reply`             | Read the same reply with the contract it names, if any |
| Text that the publisher lists and the caller does not                                                                                                               | `decode`                                       | `incompatible_definition` | Accept the value, or do without it                     |
| Missing field, invalid scalar, undeclared null, a fraction for an `integer`, or text the publisher does not list                                                    | `decode`                                       | `invalid_reply`           | Withhold the result and investigate the response       |
| In a series: no list, a row that is not an object, or a key that is null or repeated                                                                                | `decode`                                       | `invalid_reply`           | Withhold the whole series and investigate the response |
| Provider throws or rejects, or its publication is not JSON                                                                                                          | `discover`, `refresh` or `dispatch`            | `provider_failed`         | Host owns transport retry policy                       |
| Optional catalog has no usable evidence                                                                                                                             | Not a read stage                               | None. Returns null        | Authorize nothing on that basis                        |
| Unexpected exception                                                                                                                                                | Unknown                                        | None. Same object thrown  | Debug it. Never treat it as a missing match            |

Both read methods report these stages. `session.read` throws refusals and `session.readAsync` rejects with them.
For a failed shared download, a read waiting to send gets the discovery failure at `discover`. A read waiting to check its reply
gets the same code at `refresh` with `dispatched: true`. A transport failure keeps the provider's error in `cause`. When an update
shares that download, a contract that was still usable stays usable for other reads.
`session.update` rejects with `provider_failed` at `discover` for any failure, including an invalid publication, which is then in
`cause`. It gives the same code and stage if a download completes but leaves the session without a usable contract. For example,
a reply can contradict the held contract while the download is running, and the source can then confirm the held version.
[Updating a contract](usage.md#update-a-contract-before-a-read).
If the app cancels a waiting `readAsync`, the promise rejects with the signal's own reason. Handle that reason separately from
`ReadError` codes and stages. [Cancelling an asynchronous read](usage.md#when-the-request-is-asynchronous).

| Additional condition for `readAsync`                                                                               | Stage      | Code                |
| ------------------------------------------------------------------------------------------------------------------ | ---------- | ------------------- |
| Permission was withdrawn before dispatch, and the outputs could be selected. A failed selection keeps its own code | `validate` | `permission_denied` |
| A download completed without leaving a usable contract for a read that had yet to send                             | `validate` | `stale_reply`       |
| Permission was withdrawn before the reply could be read                                                            | `dispatch` | `stale_reply`       |
| The reply names the version used to send the request, and the session has since replaced it                        | `dispatch` | `stale_reply`       |
| The current selection fails or leads to a different request                                                        | `dispatch` | `stale_reply`       |

A host that calls `propose` directly gets
`permission_denied` at stage `propose`. `propose` selects a series as validation does, so its refusals of one name stage
`validate`. `dispatched` is true exactly at `dispatch`, `refresh` and
`decode`.

`session.checkOutputs` and `session.readReply` serve a host that [makes the call itself](usage.md#when-the-host-makes-the-call).
They have two stages. `validate` covers the contract and what the caller asked for. `reply` covers the reply, and replaces
`dispatch` and `decode`. At both, `dispatched` is false, because Cladogen sent nothing. Neither looks at the request body,
because the host sends the request. So neither refuses an operation whose body is required or malformed, or is a reference
that can't be followed.

## Rules

- **An earlier label can tie with a current label or with another earlier label.** Refuse as
  `ambiguous_match` unless a known ID settles it. A list on a replaced label can cause that refusal.
  So can a field that more than one schema describes, whatever its type or unit. A removal notice for a live earlier match is `invalid_publication`.

- **Add a code only for a new remedy.** A condition whose remedy already has a code reuses it and
  differs in the message.
- **Name the party that can act.** If the caller has claimed the same wording for two roles, an
  identity conflict is `invalid_request`. If a known identity appears beside other wording, it is
  `invalid_publication`. Report a repeated identity before ambiguity, because no caller evidence
  can repair it.
- **Refuse to select an element whose ID appears twice in one scope**, whatever the labels and units.
  Operations share the document, inputs share their operation, and outputs share their operation and
  scope. Everything in a reply that declares no scope counts as one scope. One ID in two scopes is one measure
  published twice, which is legitimate. A repeat among elements that the read does not select is not reported, because the session never learns that ID.
- **Leave unexpected exceptions unwrapped.** Wrap only an exception thrown by the provider, or
  by copying a publication that is not JSON.
- **Never let the shape of a publication cause an unexpected exception.** Read it only through
  [`src/document.ts`](../src/document.ts), which checks every type. A fault in a part the caller did not
  ask for does not affect the read. A fault in what it did ask for is refused with a code.
- **Compare every part, even one that cannot be read.** Dropping it would
  [hide a tie or a repeated ID](decisions/2026-12-23-compare-what-is-not-read.md).
- **Answer as if each shared definition were [written out in place](decisions/2026-12-27-answer-as-if-definitions-were-written-out.md),**
  in a reply, a parameter or a path. Go through a reply only with [`src/document.ts`](../src/document.ts), which also decides when
  to stop. Keep nothing it finds for the next read, because a host can change its document in place.
- **Never skip a reference that cannot be followed.** It could
  [hide a match](decisions/2026-12-27-refuse-if-a-reference-could-hide-a-match.md). A path
  [hides one from every read of the document](decisions/2026-12-27-refuse-if-a-path-cannot-be-followed.md). The schema of a parameter
  hides only whether an input can fill it.
- **Let a field tie only with one in the same number of lists.** A list
  [never blocks a single value](decisions/2026-12-26-do-not-let-a-list-block-a-single-value.md), but its IDs still count. If a
  schema leaves room for anything but a list or null, treat it as a single value.
- **Never return part of a series.** One bad row [refuses it all](decisions/2026-12-26-refuse-a-whole-series-for-one-bad-row.md).
  Every value in a row comes from one row of the reply.
- **Name the column in `target.column`** if one column of a series is to blame.
- **Find a series without its proposal, then compare the two.** The proposal
  [can't choose the list](decisions/2026-12-27-compare-a-proposed-series-with-the-only-match.md), and a tie is never reported as
  something else.
- **Keep what single values, columns and keys teach apart.** Otherwise reading one could
  [change what the other returns](decisions/2026-12-26-learn-columns-apart-from-single-values.md).
- **Leave out a parameter only if it is plainly optional and no input names it.** Otherwise the request could
  [lack what the caller asked for](decisions/2026-12-25-leave-out-optional-parameters.md).
- **Let `removed` replace only a refusal that says nothing fits.** Those are `no_match`, `incompatible_definition` for another
  scope, unit or type, and `invalid_publication` for a `$ref` that might hide a match. Every other refusal
  [keeps its code](decisions/2026-12-25-report-a-removal-with-its-own-code.md).
- **Tell a value the caller does not accept from one the publisher does not list.** Both withhold the whole read. The first is
  [`incompatible_definition`](decisions/2026-12-25-reuse-a-code-for-a-value-not-accepted.md), because the reply is right. It is
  the only use of that code after a reply. Neither error repeats the value.
- **Compare text by its label, scope and ID before its list.** The list can
  [refuse a field, but never choose one](decisions/2026-12-25-never-choose-text-by-its-list.md).
- **Name a removed output only once the operation and inputs pass every check.** If two operations share the label, the notice may be in
  the wrong one. When the host makes the call, Cladogen checks only the operation, because it does not see the inputs.
- **Never let a removal notice return a value or block a read by its shape.** A malformed notice matches nothing.
- **Never make a host repeat its own call.** Keep every refusal of a reply it already has repeatable without one, and compare
  the contract version before anything else. A fault in the wrong contract says nothing about the reply.
- **Read a reply that names another contract version only if the current contract asks for it in the same way.** `read` downloads the
  contract once. `readAsync` can use a matching contract installed while it was waiting. The reply and the current contract must name
  the same version, the request must be exactly the same, every output must be selected again under the normal rules, and the reply
  must have a body. Otherwise refuse with `stale_reply`, whatever the reason,
  [and teach nothing](decisions/2026-12-30-read-a-reply-after-the-contract-changed.md).
- **Keep the refresh failure's own code.** If rediscovery failed, report that failure at stage `refresh`, never as
  `stale_reply`. From `read`, `stale_reply` at stage `dispatch` always means that rediscovery completed. `readAsync` also gives it with
  no rediscovery, for the reasons in the table above. At stage `reply`, nothing is rediscovered, because the host
  supplies the contract.
- **Force rediscovery on a later attempt after a failed selection**, unexpected faults included. Such a read cannot learn that
  the contract changed, so a publication that causes one would otherwise be reused indefinitely. The cost is one extra discovery for each repeated attempt. An
  attempt includes its input values, so a refused station costs other stations nothing. After
  [1,000 distinct refusals](decisions/2026-12-22-bound-remembered-refusals.md) since the last
  discovery, the next read rediscovers whatever it asks for.
- **Propose again before refusing a reused binding as ineligible.** An ID learned from another read
  can displace the selection that a cached binding holds. Only a new proposal can say whether the
  read is acceptable, and `invalid_proposal` would blame a proposer that did nothing wrong.
- **When a read installs a contract without a shared update, evict a cached binding only for a `ReadError`.** If
  revalidating one throws anything else, keep the entry for the next refresh. That exception does not
  count as an eviction and does not fail the refresh.
- **When `session.update` installs a changed version, drop a cached binding for any exception,** so
  that every binding it keeps then has passed the check. An exception that is not a `ReadError` still
  does not count as an eviction or fail the update. The next read that needs the binding proposes it
  again. An update that finds the version unchanged checks no bindings and leaves them as they are.
- **Put only fixed text and names chosen by the caller in public fields.** A provider's error can
  contain a URL, an input or a response, so it is available only through `cause`, which is not
  enumerable. Loggers that follow `cause` still print it.
- **Let `catalog` return null only for a refusal or when no facts match.** Any other exception
  propagates.
- **Never retry, and never treat zero or a declared null as a failure.** Hosts own retries, and both are
  valid results. A null that was not declared [is a failure](decisions/2026-12-24-read-ordinary-units-and-types.md).
