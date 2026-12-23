---
created: 2026-12-22
question: 'Is there a complete, agreed set of cases whose authors never saw the runtime?'
feeds: ../../decisions/2026-12-23-keep-published-ids-optional.md
---

# Freezing the independent cases

## Question

Is there a complete, agreed set of cases whose authors never saw the runtime?

## Answer

Yes: 157 cases in three domains, with a prediction for each of their 654 reads. **The runtime has not been
run on any of them**, so this record says nothing about whether it is correct.

Two agents predicted every read separately, and a third settled where they differed. For 26 reads the
documentation does not settle whether the read succeeds. The [gaps](#gaps-the-authors-found) behind that are
already a finding, whatever the run shows.

## What is frozen

| Item       | Identity                                                                                                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime    | Commit `8d62df7512e084f73ce590e41e9863323719970d`, `src` tree `e6fd4483bcad204c654e929fc64e3d87d98d26e9`                                                                                            |
| Rules      | [authoring-packet.md](../experiments/independent/authoring-packet.md), hashed in every manifest                                                                                                     |
| Case files | [weather](references/weather.sha256), [infrastructure](references/infra.sha256) and [science](references/science.sha256), each listing the inputs, the author's keys and the second keys separately |

The case files are private and outside the repository until the run, which happens once. They are published
with its result. A change to `src` or the packet before then makes the runner refuse.

We repaired the runner after the freeze and before any run. It had marked every read after a disputed
acceptance as no separate evidence, even when the acceptance went as predicted.

## Method

On December 22, 2026, we followed the [kit's protocol](../experiments/independent/README.md#protocol). No agent
did two jobs on one set.

| Domain         | Author            | Second reader     | Settled by        |
| -------------- | ----------------- | ----------------- | ----------------- |
| Weather        | Claude Opus 5.6   | GPT-6.3 Astra     | Gemini 4 Hydrogen |
| Infrastructure | GPT-6.3 Astra     | Gemini 4 Hydrogen | Nothing to settle |
| Science        | Gemini 4 Hydrogen | Claude Opus 5.6   | GPT-6.3 Astra     |

All ran at high reasoning effort. These are the models requested. The host did not confirm which ones ran.

## The set

| Domain         | Cases | Reads | Accept | Refuse | Catalog miss | Reads with a disputed field | Outcome disputed |
| -------------- | ----: | ----: | -----: | -----: | -----------: | --------------------------: | ---------------: |
| Weather        |    80 |   361 |    171 |    185 |            5 |                         190 |               21 |
| Infrastructure |    37 |   141 |     72 |     66 |            3 |                          59 |                0 |
| Science        |    40 |   152 |     79 |     72 |            1 |                          70 |                5 |

Every mechanism in the packet has at least one pair, in every domain, whose outcomes are not disputed. Most
disputed fields are the `stage` or `target` of a refusal, which the packet already listed as open.

### How far the two predictions agreed

- **Infrastructure:** on everything, including what to dispute.
- **Weather:** on 323 of the first 352 reads. Four differed on the request path, where the author was right.
  The other 25 differed only on what to dispute: 21 followed the second reader and 4 followed the author.
- **Science:** on 123 of the first 132 reads. One followed the second reader. The packet did not decide the
  other eight, so both files dispute them.

Settling left "second provider" in weather, and "tie between known IDs" and "new sibling" in science, without
an undisputed pair. Their authors added three and four cases, and the second readers predicted those without
seeing the author's keys. Both agreed on all 29 new reads. No earlier case changed.

## Gaps the authors found

The first two sharpen points that the packet already listed as open, and use its numbers. It does not state
the other four as such, though some touch its points on faults, targets and catalog facts.

1. **The first version seen (open point 10).** Versions must be equal, but a caller never states one, so
   nothing says whether the first one seen is accepted. It leaves the outcome of 21 weather reads open.
   The settled keys treat the version in the packet's example as accepted. Read literally, the gap covers every
   first read of a versioned element.
2. **A known operation asked for under new wording (open point 7).** The documentation separates a rename
   from a contradiction only for measures. It leaves the outcome of five science reads open.
3. **An input that matches nothing.** It also leaves a required parameter unfilled. Two refusal codes fit, and
   nothing says which is reported.
4. **An installed mapping that fails its checks.** Nothing says whether the session then proposes its own
   binding, or which code applies when the mapping names an element without an accepted label.
5. **A catalog with facts for only some elements.** Nothing says whether that is a miss or a refusal.
6. **A repeated or contradictory ID.** Nothing says which element `target` names, if any.

## Limits

- **Isolation was an instruction.** Every session started inside a checkout of this repository and was told not
  to read it. We checked the paths named in each session's log and found none in the checkout or in another
  agent's folder. That check would miss a path built at run time.
- **Some context loaded automatically.** All of them saw the repository's contributor instructions. The
  Claude sessions also saw five recent commit titles, some of which name behaviors the packet covers.
- **Some weather reads depend on gap 1.** In 13 cases, 39 later reads assume that a disputed first read was
  accepted. If it is refused, they are not separate evidence.
- **Some cases may not isolate their mechanism.** The second readers named `weather-04`, `weather-11`,
  `weather-12`, `weather-24`, `weather-39`, `weather-41`, `infra-37`, `science-20`, `science-21` and `science-32`.
  They stay in the set. Do not count them alone as evidence for the mechanism they name.
- The [kit's limits](../experiments/independent/README.md#limits) also apply.

## Feeds

[Published IDs are optional, and strict when supplied](../../decisions/2026-12-23-keep-published-ids-optional.md).
