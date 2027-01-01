---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Don't find a renamed field by its earlier labels

## Context

An app that restarts after a rename is refused, because it has forgotten the field's ID and knows only the old label. The design in
[#150](https://github.com/bestdan/cladogen/pull/150) let a publisher list old labels in `x-earlier-labels`. It was agreed, built in
[#152](https://github.com/bestdan/cladogen/pull/152) and closed without merging.

The design promised to refuse whenever two fields could match. OpenAPI can spread what it says about one field over several schemas,
and the build had to recognize every way of doing that. Fourteen review rounds kept finding ways that it missed. At the last commit,
`a1be530`, these still returned a value where `main` refuses:

- **A name and a map:** `properties` gives the other field its label, and `additionalProperties` in another `allOf` schema gives its
  scope.
- **A name that looks like a pattern:** the selected field is named `^rain$`. `patternProperties` has the same text as a pattern, and
  gives the field `rain` its label.
- **A name that looks like a path:** the selected field is named `a/field:b`, and the other field is `b` inside `a`.
- **A definition used in three places:** it has the label and another scope, and a schema beside the third use gives the scope
  that the caller wants.

A session could also learn a label that two fields share.

A stricter rule was tried in a copy: refuse if another field has the label and doesn't state one scope. It fixed the first case. A
separate one-line change fixed the third. The second and fourth remained, and so did some of the wrong learning.

## Decision

Cladogen doesn't read earlier labels. A session read follows a renamed field only if the session has already learned its ID, or the
caller accepts the new label as an alias. Outside session reads, a host can also use a
[publisher's alias catalog](../usage.md#use-a-publishers-alias-catalog).

## Consequences

- Good, because a session read never selects a field by a label that it no longer has.
- Bad, because an app that restarts after a rename, or is first installed after it, is still refused unless it already accepts
  the new label.
- Bad, because a field that takes over another field's old label, with the same unit and scope, is still read in its place.

## Revisit when

- A new design uses an earlier label only if the whole reply is described in a few forms that it names, and refuses any other. It should
  start from the cases above.

## Confirmation

Nothing checks this. Reads ignore `x-earlier-labels`, as they do any other unknown key.

## Alternatives

- **Merge it with the missed cases written down as limits:** rejected, because a wrong value is worse than a refusal.
- **Keep fixing each case:** rejected, because each fix closed only the case that was found.
