---
created: 2026-12-25
status: accepted
convention: ../direction.md
---

# Read each kind of field in its own stage, and follow `$ref` second

> [!NOTE]
> 2026-12-26: Lists are built before `$ref`, because a host needs them and has no `$ref` in what is compared. Until `$ref` is
> followed, a series is refused if one could hide a match. The rest of the order is unchanged.
>
> 2026-12-27: Stage 2 is being built, before any host needs it, because a hidden duplicate returns a wrong value today. A `$ref` in a
> reply is [followed](2026-12-27-answer-as-if-definitions-were-written-out.md). Parameters and paths come next.
>
> 2026-12-27: [Parameters](2026-12-27-read-a-shared-parameter-by-its-nearest-description.md) and
> [paths](2026-12-27-refuse-if-a-path-cannot-be-followed.md) are followed too, which closes the gap below. A check on real documents is left.

## Context

[Most of an API](2026-12-25-aim-for-publishers-that-cooperate/README.md) takes every kind of field, and each kind has a
different check and different wrong results. This is the share of fields Cladogen could read if each had a label, each number
had a unit, and the host had filled in every `$ref`. Each column adds to the one before it.

| API             | Numbers | Listed text | Dates and booleans | Free text | Lists |
| --------------- | ------- | ----------- | ------------------ | --------- | ----- |
| GitHub          | 8%      | 13%         | 25%                | 50%       | 83%   |
| Stripe          | 11%     | 29%         | 36%                | 74%       | 87%   |
| DigitalOcean    | 7%      | 11%         | 20%                | 42%       | 74%   |
| Twilio          | 19%     | 22%         | 23%                | 70%       | 99%   |
| Weather Service | 3%      | 5%          | 10%                | 29%       | 55%   |

The rest are in combined schemas such as `anyOf`, or in maps. Text that may be null is counted. The same
[script](2026-12-25-aim-for-publishers-that-cooperate/references/count-fields.py) made this table.

Two fields with one label are refused when both are written out. If one is behind a `$ref` that the host did not fill in,
Cladogen does not see it, and returns the other's value. A host cannot always fill them in. A schema that refers to itself
cannot be expanded fully, and even when each path stops at the first repeat, 149 of Stripe's 273 GET replies grow past a
million schemas.

## Decision

| Stage                  | What is compared, besides the label, scope and ID          | What a wrong match could return                |
| ---------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| 1. Text with a list    | The list, before the call and in the reply                 | A word the caller accepts                      |
| 2. `$ref`              | Labels and IDs behind a reference, which are skipped today | None, if every way to reach a field is counted |
| 3. Free text, booleans | The type, and for text its `format`                        | Any text, or the answer to another question    |
| 4. Dates and times     | `format`, as for an input                                  | Another date, such as when it was issued       |
| 5. Lists               | To be designed: which row a value came from                | Another row's value                            |

Stage 1 is built. Each later stage needs its own design and the maintainer's approval.

- **Listed text goes first.** It is the smallest step that makes a read return something other than a number, it has the
  strongest check, and a host needs it now.
- **`$ref` goes second because it closes a safety gap.** Each kind of field added before it would widen the
  [gap](../publisher-contract.md#everything-else-in-the-document). A publisher that only moves the wanted schema into
  `components` also stops installed clients, with `invalid_publication`. Cladogen would have to visit each definition once
  and count the ways to reach it, because copying it everywhere can grow too large. That is not tested.
- **Free text gets a weaker promise.** Cladogen would say that this is the field the publisher labelled, but not that the
  value makes sense. A caller would ask for `type: 'string'` with no `values`, which is refused today, so allowing it later
  breaks nobody. A caller that lists values would still be refused on a field with no list. One that lists none could also
  read a field that has a list, which suits an app that only shows the text.

## Consequences

- Good, because each stage adds one check and one kind of wrong result, so each can be judged alone.
- Bad, because free text, which opens the most fields, waits one stage longer than it could.

## Revisit when

- A design for `$ref` shows that counting every way to reach a definition is too slow or cannot be done.
- A host needs a later kind of field, and never has a `$ref` in its contracts.

## Confirmation

Nothing. The order rests on review.

## Alternatives

- **Every simple type at once:** mixes four different checks in one change, and most of the new wrong results would come
  from the weakest.
- **Lists first:** for numbers alone, they would add 5 points at most.
- **`$ref` last,** because a host can often fill references in itself: one that does not would get no warning.
- **Never read free text:** no API here would get past 43%, even with lists.
