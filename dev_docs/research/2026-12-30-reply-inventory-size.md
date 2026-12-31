---
created: 2026-12-30
question: "How many places does the reply inventory visit on pinned public documents?"
feeds: ../decisions/2026-12-30-mark-incomplete-reply-inventories.md
---

# Reply inventory size on four pinned public APIs

## Method

The [measurement](experiments/public-apis/describe.mjs) calls `describeReply` for each operation with
an ID on the four [pinned public documents](experiments/public-apis/documents.json). It uses the
published documents as is, across all operation methods. Each visited place emits one entry,
including any `unknown` place where the inventory stops. A refusal gives no inventory.

Run the [real-document check](../verification.md#check-real-documents) to populate the pinned cache,
compile the current library with `pnpm test`, then run
`node dev_docs/research/experiments/public-apis/describe.mjs`. The script checks the pinned hashes.
Times include the public call and exclude loading and parsing the document. This run used Node
24.20.0 on Linux with an Intel Core i7-8700.

## Findings

| Document     | Listed | Complete | Reached the cap | Refused | Largest operation                | Places visited | Entries |     Time |
| ------------ | -----: | -------: | --------------: | ------: | -------------------------------- | -------------: | ------: | -------: |
| GitHub       |    829 |      543 |               0 |     478 | `issues/list-events-for-repo`    |            999 |     999 | 20.55 ms |
| Stripe       |    611 |       91 |               0 |       1 | `GetPaymentMethodConfigurations` |            374 |     374 |  2.99 ms |
| Twilio       |    134 |       85 |               0 |      63 | `ListIncomingPhoneNumber`        |             50 |      50 |  0.29 ms |
| DigitalOcean |    768 |      368 |               0 |     247 | `genai_list_agents_by_workspace` |            591 |     591 |  4.77 ms |

The largest inventory used about one tenth of the 10,000-place budget. Incomplete inventories in
this run stopped for reasons other than the cap. The earlier
[Stripe expansion count](../decisions/2026-12-25-read-kinds-of-field-in-stages.md) counted schemas
inside combinations, which the inventory usually leaves out. A synthetic branching reply in
[the tests](../../tests/describe-reply.test.ts) reaches the cap.

These are exposed documents and a single elapsed time per operation. They show the cap leaves headroom
for this sample. They give no phone latency measurement, and the documents have almost no labels and units that
Cladogen reads, so few fields needed a selection check.

### Many different labels

Each different request compares the whole reply, so the time grows with the square of the number of labels.
These are single runs on the same computer, with an object of numbers that each have a label of their own and a unit.

| Fields |   Time |
| -----: | -----: |
|  1,000 | 0.45 s |
|  3,000 |  3.5 s |
|  9,999 |   36 s |

A reply that branches to 10,000 places took 0.05 s, because its labels repeat and each request is checked once.

**The limit stays at 10,000.** It is there to stop shared definitions from branching into millions of places, and it does. The slow
case needs thousands of separately written fields in one reply, and the largest public reply has 999 places. A limit low enough to
hold that case under a second would be under 2,000, and would cut short large replies that take milliseconds.

## Read-path verification

The [existing public-document read check](experiments/public-apis/README.md) returned the committed
counts after the shared reader changes.

| Document     | Reads of a value | Reads of a list | Crashes | Wrong results |
| ------------ | ---------------: | --------------: | ------: | ------------: |
| GitHub       |             5380 |            5051 |       0 |             0 |
| Stripe       |              975 |            1484 |       0 |             0 |
| Twilio       |              654 |             271 |       0 |             0 |
| DigitalOcean |             2712 |            3786 |       0 |             0 |

The [longer search](../verification.md#search-further) passed for 10,000 worlds with the default
proposer and 11,000 with the wrapped proposer. The runs below completed after a combined run
was terminated. Each run reached the states required by its property.

|     Seed | Default worlds | Wrapped worlds |
| -------: | -------------: | -------------: |
| 20261230 |           5000 |           5000 |
| 20261231 |                |           5000 |
| 20261232 |           1000 |           1000 |
| 20261233 |           2000 |                |
| 20261234 |           2000 |                |

The last changes to the walk in review gave the same counts for the public documents, and passed 10,000 worlds with each
proposer, for seeds 20270101 and 20270102.

The inventory tests failed in throwaway copies when selection was bypassed, the cutoff moved by
one place, extension keys were dropped, or a recursive definition was opened an extra level.
