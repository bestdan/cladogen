---
created: 2026-12-25
question: "What does the library do on the OpenAPI documents of well-known public APIs, and what stops it from reading them?"
feeds: ../../decisions/2026-12-25-check-public-api-documents-for-faults.md
---

# Reading the OpenAPI documents of five public APIs

## Question

What does the library do on the OpenAPI documents of well-known public APIs, and what stops it from reading them? Every
publisher tested before this was synthetic.

## Answer

**It never crashed or returned a wrong value in 9,813 reads. It also read nothing as published.** Almost no field has a label
(`title`), and none of the 8,077 number schemas states a unit in a form Cladogen reads, which every read needs. With both added by rule, it read every number in a
plain object for Stripe and Twilio, 72% of them for GitHub and 65% for DigitalOcean. Most numbers sit in lists, which it
does not read.

## Method

On December 25, 2026, `main` at `99d1ee4` read the documents of GitHub, Stripe, Twilio, DigitalOcean and the US Weather
Service. The [check](../experiments/public-apis/README.md) holds the first four at fixed versions and explains how labels
are added and how a wrong value is recognised. No live API was called.

```sh
node dev_docs/research/experiments/public-apis/run.mjs
```

The Weather Service's document came from `https://api.weather.gov/openapi.json`, with SHA-256
`0e2f7a9579e26062da8011de3a93d431beb57acfa611b986963ea522660d06d8`. We found no licence and no public history for it, so no copy is
kept and its row cannot be reproduced once the address serves something else.

The other scripts are in [`references/`](references/). The figures here are of that day, but the scripts use
whatever library and planted bugs are checked out. To repeat the figures, use `src` and `scripts` from `99d1ee4`:

- `version-history.py` compares monthly snapshots of a document. `snapshots.json` lists the commits: the last one each month
  that changed the file, from December 2024.
- `replay-rate-limit.cjs` replays one change that GitHub published. It reads the two dated documents beside GitHub's main one,
  at the December 2026 commit. Both state the version `1.1.4`.
- `plant-bugs.mjs` asks which planted bugs the check notices.

## What the library did

| Document        | Reads | Crashes | Wrong values |
| --------------- | ----: | ------: | -----------: |
| GitHub          | 5,367 |       0 |            0 |
| DigitalOcean    | 2,747 |       0 |            0 |
| Stripe          |   974 |       0 |            0 |
| Twilio          |   654 |       0 |            0 |
| Weather Service |    71 |       0 |            0 |

Of these, 8,176 had added labels. The other 1,637 used the documents as published and asked for a label that no
field has. All were refused, as they should be. They look for crashes and invented values, and do not show what is readable.

| Document     | Places a labelled number sits | Inside a list | In plain objects | Read, with a different label for each definition |
| ------------ | ----------------------------: | ------------: | ---------------: | -----------------------------------------------: |
| GitHub       |                         7,397 |         6,044 |            1,169 |                                              846 |
| DigitalOcean |                         2,936 |         2,055 |              440 |                                              284 |
| Stripe       |                         1,122 |           701 |              154 |                                              154 |
| Twilio       |                           295 |            39 |              256 |                                              256 |

The rest sit in combined schemas such as `allOf`, or in maps. Stripe's row covers 123 of its 273 GET operations. The Weather
Service has no row, because none of its replies is `application/json`.

## Shapes that bear on open work

| Shape                                                                           | Where                                          | What it affects                                                                                                                              |
| ------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `info.version` stays the same while the contract changes                        | GitHub and Twilio, over two years              | The [publisher contract](../../publisher-contract.md) requires a new one for every change. Without it, Cladogen keeps using the old contract |
| One definition used in several places, as `owner.id` and `parent.owner.id`      | GitHub 323 places, DigitalOcean 87             | Its label is ambiguous. Using the parent's name as the scope settles 168 and 54 of them                                                      |
| An object that lists fields but omits `type: object`                            | DigitalOcean, 65 places with no other obstacle | Refused                                                                                                                                      |
| A reply that passes a million schema nodes when every `$ref` is copied in place | Stripe, 149 of 273 operations                  | A host is expected to resolve each `$ref` first. Copying them all is not practical here. Other ways were not measured                        |
| `nullable: true` on a number                                                    | 524 number fields in the four                  | It declares nothing to Cladogen, so a null reply is refused                                                                                  |
| An optional request body on a GET                                               | Stripe, all 273 operations                     | [Issue #44](https://github.com/bestdan/cladogen/issues/44): refusing every body would refuse all of Stripe                                   |
| Parameters listed on the path                                                   | Weather Service, 48 of 71 operations           | Refused, as documented                                                                                                                       |

None of the five has a number with a `type` beside `allOf`, `anyOf` or `oneOf`, which is the shape in
[issue #42](https://github.com/bestdan/cladogen/issues/42).

## Whether the version moves with the contract

| Document | Snapshots | Versions | Steps that changed the contract | Changed under the same version | Properties removed | Given another type |
| -------- | --------: | -------: | ------------------------------: | -----------------------------: | -----------------: | -----------------: |
| GitHub   |        25 |        1 |                        24 of 24 |                             24 |                481 |                 46 |
| Twilio   |        23 |        1 |                         9 of 22 |                              9 |                 11 |                 24 |
| Stripe   |        22 |       21 |                        21 of 21 |                              1 |                144 |                 68 |

These count every component schema, not only GET replies. DigitalOcean also kept one version over 24 snapshots. Its
repository splits the document across files, so the script saw only that the list of operations changed.

## Two real changes

**GitHub's removal of `rate` replays as expected.** Version `2026-03-10` removes it and
[says to read `resources.core`](https://docs.github.com/en/rest/about-the-rest-api/breaking-changes?apiVersion=2026-03-10).
The result depends on the scope wording, which is ours:

| Parent names the caller accepts | Before the change | After            |
| ------------------------------- | ----------------- | ---------------- |
| `core`                          | The number        | The same number  |
| `rate`                          | The number        | Refused          |
| `rate` or `core`                | Refused as a tie  | The number       |
| None                            | Refused as a tie  | Refused as a tie |

**One of Stripe's changes leaves no trace in the document.** On March 31, 2025, `charge.amount_refunded` stopped counting the
part of a payment that was never captured. Its schema and description are the same in the snapshots before and after. Only
[the changelog](https://docs.stripe.com/changelog/basil/2025-03-31/remove-refund-from-partial-capture-and-payment-cancellation-flow)
says so, so Cladogen cannot notice it either.

## Which mistakes the check notices

`plant-bugs.mjs` planted the 37 bugs that `test-integrity` uses outside `src/session.ts`, one at a time:

- **Three gave wrong values.** Taking any tie gave 724 of them. The other two gave 175 each.
- **Three only changed the counts.**
- **31 went unnoticed.** `test-integrity` already requires the tests to catch all 37.

DigitalOcean's document alone noticed all six.

## Limits

- **The labels are ours.** They say nothing about whether publishers would write good ones.
- **Units, scopes, IDs, null and fractions are not tested.** Every number gets the same unit and a whole value.
- **A value wrongly taken from a list, a map or a combined schema would not look wrong.** The made-up replies hold numbers
  only in plain objects, so such a read is refused.
- **Numbers defined through a `$ref` get no label** and are not counted. GitHub has at least 33.
- **Finding operations and inputs is not tested.** Each read names its operation, as a host that makes its own call does.
- **These are a few well-known APIs, not a sample.** How common a shape is elsewhere is unknown.
- **This is exposed regression evidence,** not an [independent evaluation](../experiments/independent/README.md).

## Feeds

- [Check public API documents for faults](../../decisions/2026-12-25-check-public-api-documents-for-faults.md)
- [Pin the public API documents and check them by hand](../../decisions/2026-12-25-pin-public-api-documents-and-run-by-hand.md)
