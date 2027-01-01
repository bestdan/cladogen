---
created: 2027-01-01
status: accepted
convention: ../publisher-contract.md
---

# Keep earlier labels in the contract

## Context

An app installed after a rename has never learned the original field's ID. A restarted app has forgotten it.

## Decision

Publish earlier labels in the OpenAPI document, beside the new label. Existing IDs can still settle a tie within a session.

## Consequences

A first read can follow a rename. The publisher can correct the list in a new contract. An app needs a version of Cladogen that reads the list.

## Revisit when

Hosts need to follow changes that a publisher cannot record, or they need to retain learned meaning versions across restarts.

## Confirmation

[Rainfall regression tests](../../tests/earlier-labels.test.ts) cover this behavior. The [merged design and prototype](https://github.com/bestdan/cladogen/pull/150/files) preserve the original evidence and its limits. In [one timing run](https://github.com/bestdan/cladogen/tree/8f25c11e97a0e7749622f83912c015404e7cdb97/dev_docs/research/2027-01-01-earlier-label-read-time), on Node 24.5 with one small reply schema and no network, a first read took 32 µs by an earlier label and 33 µs by a current one.

## Alternatives

Saving session history helps a device that read the field before the rename. It cannot help a first read.
