---
created: 2026-12-23
status: accepted
convention: ../publisher-contract.md
---

# Skip the parts of a document that are not read, but compare them

> [!NOTE]
> 2026-12-25: A parameter that the read does not fill now refuses it only if the parameter is required, or if an input may
> name it. See [leaving out optional parameters](2026-12-25-leave-out-optional-parameters.md). The rest is unchanged.
>
> 2026-12-26: A list, or anything in one, no longer ties with a single value that has its label. Its IDs are still compared. See
> [lists and single values](2026-12-26-do-not-let-a-list-block-a-single-value.md).
>
> 2026-12-27: A `$ref` in a reply is [followed](2026-12-27-answer-as-if-definitions-were-written-out.md), and one that can't be
> [refuses the read](2026-12-27-refuse-if-a-reference-could-hide-a-match.md). A `$ref` in place of a
> [parameter](2026-12-27-read-a-shared-parameter-by-its-nearest-description.md) or a [path](2026-12-27-refuse-if-a-path-cannot-be-followed.md) follows the same two rules. So
> none of the rules below for a `$ref` still stands.

## Context

A read compares every operation and every field to find ties and repeated IDs. It used to assume that each one had the
shape Cladogen reads. A `post` with no `get`, a field with no `title` or a `$ref` anywhere made every read throw a
`TypeError`, so a host had to cut its document down first. The
[earlier decision](2026-12-22-unexpected-exceptions-stay-unwrapped.md) accepted that, because the library did not check a
publication's structure.

Ignoring those parts would be unsafe. One of them can publish the same label or ID as the part being read, and the caller
would never learn that the match was ambiguous.

## Decision

Cladogen reads a document only through `src/document.ts`, which turns each part into an element with checked types. It
keeps the parts it cannot read, marks them so that none is selected, and compares the labels, IDs and operation IDs they
publish.

- Operations are compared across every HTTP method, including `query` and `additionalOperations` from OpenAPI 3.2. If
  the only match is not a `get`, the read is refused as `incompatible_definition`.
- An unreadable operation or field with the wanted label is a tie, and any unreadable part with the wanted ID is a
  repeated ID. Both are refused.
- An operation whose path lists parameters counts as one that cannot be read, because Cladogen does not combine the two
  lists. No wording could make that read succeed, so it is not reported as a missing match.
- An object that lists its fields is compared by ID only. Its title names a group, not a value.
- Only operations under `paths`, the wanted operation's own parameters and the schema of its reply are compared. A caller
  cannot request a webhook or a callback, and a schema under `not` says what a value is not.
- Any other parameter the read does not fill refuses it as `incompatible_definition`, whatever its label. Calling that a
  tie would send the caller to look for narrower wording, and the read would still be refused.
- A `$ref` is never followed. One in what is read is refused as `invalid_publication`, and so is a read that finds no match
  when one of the parts compared was a `$ref`. Any other is skipped.
- A fault in what is read is a refusal with a code. The shape of a publication never causes an unexpected exception.

## Consequences

- Good, because a host can pass a real document without cutting it down.
- Good, because a malformed contract now names its remedy.
- Bad, because a tie can be with a part that Cladogen could never have returned. The caller must then accept narrower
  wording.
- Bad, because a label or ID behind a skipped `$ref` is not compared. A host that needs that check must resolve
  references first.
- Bad, because a misspelled label is reported as `invalid_publication` when the same reply also has a `$ref`.

## Revisit when

- Cladogen resolves references. The rules for a `$ref` would then go.
- Real documents often tie a `get` with another method under one label, and callers cannot separate them.

## Confirmation

`tests/unmodelled.test.ts` covers each kind of part, and replaces every place in a document that uses them with nine kinds of
malformed value. `tests/reuse.test.ts` adds unread parts to its random publications and expects the same values.

## Alternatives

- **Drop unreadable parts:** hides ties and repeated IDs.
- **Validate the whole document first:** one fault anywhere would still block every read.
- **Refuse any document with a `$ref`:** safe, but generated documents commonly use them.
