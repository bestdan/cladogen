---
created: 2026-12-25
status: accepted
convention: ../verification.md
---

# Check public API documents for faults, not for how much can be read

## Context

Every publisher Cladogen had been tested against was synthetic, so nothing showed how it behaves on a document written
by someone else. [Reading five public ones](../research/2026-12-25-public-api-documents/README.md) gave no crash and
no wrong value. It also read nothing as published, because the documents carry almost no labels and no units that Cladogen
reads. They did show shapes that the synthetic tests had not raised.

## Decision

Cladogen is run on the documents of GitHub, Stripe, Twilio and DigitalOcean to find faults, and to record what stops each
number from being read. Labels and one unit are added to a copy by rule, so the right answer is wherever the rule put the
label. Only a crash or a wrong value counts against the library. How much is read is recorded, and is never a goal.
Another API is added when a question needs one.

## Consequences

- Good, because a mistake in handling ties shows up on real documents. Removing the tie check gives 724 wrong values.
- Good, because the answers need no judgement about what a field means.
- Good, because there is no figure to tune the library to.
- Bad, because labels added by rule say nothing about whether publishers would write good ones.
- Bad, because it covers little beyond ties and unusual shapes. Of 37 planted bugs, it notices six.
- Bad, because the results are exposed. They can never count as an independent evaluation.

## Revisit when

- Someone wants to claim that Cladogen works on APIs in general. That needs APIs held back and never looked at.
- The effect of real changes between API versions becomes the question. GitHub's removal of `rate`, in the research, would be the
  first case.
- A publisher ships labels and units of its own. Its document should then be read as published.

## Confirmation

The [check](../research/experiments/public-apis/README.md) fails on a crash or a wrong value. Nothing enforces that the
counts are not treated as a goal, except that `dev_docs` changes need the owner's review.

## Alternatives

- **Start by replaying real changes:** drift is what Cladogen exists for, but each case must be checked by hand against a
  changelog, and the outcome depends on wording that we choose. Left for later.
- **Track how much can be read:** it is zero as published. With added labels it measures our rule, and raising it would
  reward accepting weaker evidence.
- **Write the labels by hand:** whoever writes them knows the library, so agreement would prove little.
- **Hold back some APIs as unseen:** this protects a claim that nobody is making yet.
- **Record the results and build nothing:** a later change to how documents are read would get no check on real ones.
