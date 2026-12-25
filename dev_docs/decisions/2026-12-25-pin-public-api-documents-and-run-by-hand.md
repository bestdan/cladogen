---
created: 2026-12-25
status: accepted
convention: ../verification.md
---

# Pin the public API documents and check them by hand

## Context

The [public API check](2026-12-25-check-public-api-documents-for-faults.md) needs the same documents each time, or a changed
count could come from the publisher and not from the library. Together they are 29 MB. GitHub, Stripe and Twilio can be
fetched at a fixed commit. DigitalOcean's single file is published only at an address whose contents change, and it
is the document that notices the most. The check has found no fault that the tests missed.

## Decision

The repository holds an address, a SHA-256 and a licence for each document, and a compressed JSON copy of DigitalOcean's
alone. The rest are downloaded once into an ignored folder. The author of a change to `src/document.ts` or
`src/evidence.ts` runs the check by hand and pastes its summary into the pull request. The run is compared with committed counts,
which the author may update with an explanation.

## Consequences

- Good, because a publisher cannot change a count by changing its document.
- Good, because CI cannot fail on a download.
- Good, because the counts show changes that give no wrong value. Three of the six planted bugs it notices do only that.
- Bad, because a manual check can be forgotten. A missing summary is the only sign.
- Bad, because the documents age until someone chooses newer ones.
- Bad, because the repository carries 0.6 MB of someone else's document, and must keep its licence with it.

## Revisit when

- The check finds a fault that the tests missed. Running it in CI is then worth its cost, with compressed copies of all four
  (2.6 MB) so that no download can block a merge.
- DigitalOcean publishes its single file at an address that does not change. The copy can then go.
- A publisher removes a pinned commit. Keep a compressed copy, if its licence allows.

## Confirmation

The check refuses a document whose SHA-256 differs. Nothing enforces the run itself, which
[verification](../verification.md#check-real-documents) asks for.

## Alternatives

- **Commit compressed copies of all four:** 2.6 MB for a check that is run by hand.
- **Commit small extracts:** they hold only the shapes we already know. They suit a test for a fault the check finds.
- **Always fetch the latest:** the counts would change on their own.
- **Run it on every pull request, or on a schedule:** the first has not earned its time yet. The second would mostly repeat a run on
  unchanged code, and would report a fault only after it had merged.
