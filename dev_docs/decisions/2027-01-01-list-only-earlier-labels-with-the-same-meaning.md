---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# List only earlier labels with the same meaning

## Context

A fresh session sees one contract. It cannot tell if the currently listed earlier labels described a different measure.

## Decision

Require the publisher to clear the list when the meaning changes and add a removal notice where supported. The owner accepted the remaining risk on 2027-01-01.

## Consequences

A forgotten list can return a wrong measure in a fresh session. A known ID with a changed meaning version still refuses.

## Revisit when

Publishers leave stale lists often enough that the cost outweighs avoiding app updates after a rename.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior. The [merged design and prototype](https://github.com/bestdan/cladogen/pull/150/files) preserve the original evidence and its limits.

## Alternatives

Versioning every earlier-label entry would catch a changed meaning version at the cost of requiring IDs. A publisher can catch the same mistake in its own CI by comparing two contracts and having a person confirm each label that went away. [Issue #29](https://github.com/bestdan/cladogen/issues/29) asks whether to recommend such a check.
