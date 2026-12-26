---
created: 2026-12-26
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/60
---

# Read text whose publisher does not list its values

Cladogen reads text only if the publisher lists every value it can hold, so a forecaster's note or a station's name can't
be read at all. This design lets a caller ask for such text by writing `values: 'any'`. Cladogen then promises only that
this is the field the publisher labelled, not that the text makes sense. A label that moves to another text field returns
that field's text, and nothing in the reply can show it. So the caller has to accept the weaker promise in writing, and
text that states a unit or a `format` stays unread. No host is waiting for free text, so
[the order stays as agreed](#follow-ref-before-free-text-with-one-exception): `$ref` comes before it.

## What is true today

These results come from `main` at `dbd15e6`, with a weather reply that holds a rainfall amount and a "Forecaster note".

| The caller asks for           | Result                      |
| ----------------------------- | --------------------------- |
| The rainfall, beside the note | The rainfall                |
| The note, with no `values`    | `invalid_request`           |
| The note, with `values`       | `incompatible_definition`   |
| The rainfall and the note     | Refused, so it gets neither |

Text that the caller sends, in a path or query input, already works.

Free text would add [17 to 47 percentage points](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md) to the
fields that could be read in five public APIs, if each had a label. A [script](references/describe-free-text.py) describes
that text in the four APIs whose documents are [pinned here](../../research/experiments/public-apis/README.md). It leaves
out text whose `format` is `date` or `date-time`, because
[dates have their own stage](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md).

| API          | Free text fields | `nullable: true` | No `format` | Neither | GET replies with a `$ref` |
| ------------ | ---------------- | ---------------- | ----------- | ------- | ------------------------- |
| DigitalOcean | 2,018            | 1%               | 90%         | 89%     | 504 of 504                |
| GitHub       | 3,621            | 14%              | 79%         | 67%     | 604 of 642                |
| Stripe       | 2,516            | 53%              | 96%         | 44%     | 272 of 272                |
| Twilio       | 901              | 87%              | 52%         | 0%      | 102 of 102                |

In 100 of these fields the `format` shows that the text is an amount: `uint64` or `int64` in DigitalOcean, such as a size in
bytes, and `decimal` in Stripe, such as a price.

All four documents use OpenAPI 3.0, and `nullable: true` is the only way that they declare null for free text.
[It declares nothing to Cladogen](../../publisher-contract.md#always-required).

## Proposal

### What the caller asks for

```ts
outputs: [{
  name: 'note',
  label: 'Forecaster note',
  scope: 'Observed',
  type: 'string',
  values: 'any',
}];
```

The result is a plain string, such as `{ note: 'Gauge iced over at 06:00.' }`. It works the same in `read`, `validate`,
`checkOutputs` and `readReply`. The publisher adds only a `title`, and an `x-scope` if the condition is fixed.

Leaving `values` out is still `invalid_request`. So is an empty list, any other word, or a `unit` beside it.

### What Cladogen promises

| The caller asks for | What a returned value means                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| A number            | The publisher gave this field the label, scope and unit that you accept                                 |
| Listed text         | The publisher gave it the label and scope, and the value is a word that both of you list                |
| Free text           | The publisher gave it the label and scope, and the value is text. **Nothing checks what the text says** |

The label, scope, ID, meaning version, contract version, tie and repeated-ID checks apply unchanged. The difference is what
happens when they are not enough. A number from the wrong field can be caught by its unit, and a word from the wrong field by
the list. Nothing catches a sentence from the wrong field.

A host sees the weaker promise in its own request, because it has to write `'any'`.

### Which text is read

| The publisher declares                                                                               | Result for `values: 'any'`                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `"type": "string"`                                                                                   | The text                                                                                                                                   |
| The same, with a usable list                                                                         | The text, if it is on the publisher's list. Otherwise `invalid_reply`                                                                      |
| `["string", "null"]`, or an `anyOf` of one string and exactly `{"type": "null"}`                     | The text, or null                                                                                                                          |
| Either of those, with a list                                                                         | The same, if the list allows it. A list beside the `type` has to hold null too. One inside the `anyOf` does not. Otherwise `invalid_reply` |
| `"type": "string"` and `"nullable": true`                                                            | The text. A null in the reply is `invalid_reply`, as for a number                                                                          |
| A unit, in `x-unit` or as `Unit: <unit>`                                                             | `incompatible_definition`, because returning `"13.5"` would drop the `mm`                                                                  |
| Any `format`, `contentEncoding`, `contentMediaType` or `contentSchema`                               | `incompatible_definition`, because it says that the text is an amount, a date or encoded data                                              |
| Any other schema beside it, such as `allOf`, a list beside an `anyOf`, or a list that holds a number | `incompatible_definition`, because it could say something that Cladogen does not read                                                      |
| Two texts with the label and scope, whatever else each declares                                      | `ambiguous_match`                                                                                                                          |
| A number or a boolean with the same label                                                            | No tie, because the type tells them apart                                                                                                  |

All of these come before the call, except a reply that breaks its own contract. Text that is not read still counts as a tie,
as [every other part does](../../decisions/2026-12-23-compare-what-is-not-read.md).

`pattern`, `minLength` and `maxLength` are ignored, as a number's `minimum` is. Running a publisher's pattern on a long text
could also be slow enough to hang the app.

### What the reply can hold

| The reply holds                                        | Result                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Empty text                                             | `''`. It is a valid value, as zero is, and Cladogen does not call it missing |
| Null, if the publisher declared it                     | Null                                                                         |
| Null that was not declared, no field, or anything else | `invalid_reply`, for the whole read                                          |
| Very long text                                         | All of it. Any limit would be a guess, so the host shortens what it shows    |

**No error repeats the text.** Each has a fixed message and the name that the caller gave the output, as
[every error does](../../read-failures.md#rules). A session does not keep the text after it returns it.

**A publisher that leaves an empty note out of the reply refuses the read,** even if the contract marks the field as
optional. Numbers have the same rule. The publisher should send null, and declare it.

### What the host has to do

- **Ask for text that you only show in a read of its own.** A refusal covers the whole read, so a note that can't be read
  would withhold the rainfall too. With `readReply`, reading one reply twice costs nothing. With `read`, it costs a second
  request. Keep text that qualifies the amount in the same read, so that neither is shown alone.
- **If the app acts on the words, list them.** Then a reply with any other word is refused. `values: 'any'` is for text
  that a person reads.
- **Take care with an identifier that you send in the next read.** If it came from the wrong field, that read can return
  another station's rainfall, and pass every check.
- **Show it as plain text.** Cladogen does not remove markup or links.

### A weather example

The publisher labels a note, and an installed app shows it:

```json
"note":   { "title": "Forecaster note", "x-scope": "Observed", "type": "string" },
"status": { "title": "Gauge status", "x-scope": "Observed", "type": "string" }
```

| What the publisher does later                                          | Result                                                                     |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Moves or renames the field and keeps the label                         | The note                                                                   |
| Lists the note's values                                                | The note. A caller with no list still accepts it                           |
| Lets it be null                                                        | The note, or null                                                          |
| Adds a `format` or a unit                                              | `incompatible_definition`                                                  |
| Gives `status` the label too                                           | `ambiguous_match`                                                          |
| Removes `note` and leaves a removal notice                             | `removed`                                                                  |
| Removes `note` without a notice                                        | `no_match`                                                                 |
| **Labels `note` "Internal note", and gives `status` its old label**    | **The gauge status, shown as the forecaster's note**                       |
| The same, where both have IDs, in a session that already read the note | The note. After a restart, the gauge status                                |
| Removes `note`, leaves a notice, and gives `status` its old label      | `invalid_publication`, because the notice describes something that is live |

The row in bold is the main risk, and only the publisher can prevent it: **never give a label to another field.** The last
row shows that a removal notice enforces this once a field is gone. A field that is only renamed must not get a notice,
because a caller that accepts both labels would be refused as `invalid_publication`.

The publisher can check this in CI, by comparing the new contract with the last one. A label that now has another ID, or
sits on another field, needs a person to confirm it. The check that the publisher contract suggests today would miss it,
because the label is still published.

### Removal notices

`"type": "string"` already matches any text, whatever it lists, so notices need no change. These results are the same for a
caller with a list and one with `'any'`, unless the table says otherwise.

| The contract now has                          | With a notice for the text | With no notice                                                             |
| --------------------------------------------- | -------------------------- | -------------------------------------------------------------------------- |
| Free text that used to be listed              | `invalid_publication`      | `'any'` reads it. A caller with a list gets `incompatible_definition`      |
| Listed text that used to be free              | `invalid_publication`      | `'any'` reads it. So does a caller with a list that shares a value with it |
| A number with the label, in place of the text | `removed`                  | `incompatible_definition`                                                  |

So **a change between listed and free is not a removal, and gets no notice.** To stop a caller with a list from being
refused, the publisher has to restore the list.

## Which wrong results become possible

Cladogen detects none of these. Each returns text that is not true of what the caller asked about.

1. **The label moves to another text field.** The [example](#a-weather-example) shows it. The publisher must not reuse a
   label, and a full one such as `Forecaster note` is less likely to be reused than `Note`. An ID helps only until the app
   restarts.
2. **The field keeps its label and starts to say something else,** such as tomorrow's outlook instead of today's
   conditions. The publisher has to give the field a new label.
3. **An amount is written as text, and only prose gives its unit.** Text of `"13.5"` described as "Rain in millimetres" is
   returned with no unit. Asking for free text is then a way around the rule that every number states one. The publisher
   should publish a number, or add `x-unit` so that the text is refused.
4. **The text explains another amount.** Cladogen finds each output separately. The label or scope should say which amount
   the text is about.
5. **Nobody chose the label.** Pydantic, which FastAPI uses, gives `forecaster_note` the title "Forecaster Note" by
   itself, and labels are compared without case. A number also needs a unit, which somebody has to write. Free text needs
   nothing else. A publisher has to treat a generated title as a promise, or write its own.
6. **A second field with the label is not seen.** That happens if its title and its scope are split between the field and
   a schema nested in it, such as an `allOf` ([issue #43](https://github.com/bestdan/cladogen/issues/43)). Numbers have
   this gap too. A `$ref` could also hide one, so either references are followed first, or the
   [rule below](#follow-ref-before-free-text-with-one-exception) refuses the read.
7. **The app acts on wrong text.** An identifier from the wrong field turns into a wrong number in the next read.

## Decisions

### Ask with `values: 'any'`, not by leaving `values` out

This changes what the [stage record](../../decisions/2026-12-25-read-kinds-of-field-in-stages.md) expected, which was
`type: 'string'` with no `values`. A host that isn't type-checked can leave `values` out by accident, for example because
a setting is undefined. It would then get text with no check, such as `wind_corrected` beside an amount that it shows as
measured. A [missing scope](../../decisions/2026-12-25-read-outputs-that-declare-no-scope.md) is refused for the same
reason. Like the recorded idea, it breaks no caller, because `'any'` is refused today.

- **Rejected: leave `values` out.** The weakest promise would be the easiest one to get.
- **Rejected: `values: null`.** It reads as "has no list", but this request also reads text that has one.
- **Rejected: `type: 'text'`.** The publisher's type is still `string`, and so is the word in a removal notice.

### Let `'any'` read text that has a list

An app that shows a note keeps working when the publisher adds a list. No new field can be chosen by mistake, because
[a list never chooses](../../decisions/2026-12-25-never-choose-text-by-its-list.md). The reply must still be on the
publisher's list, because Cladogen uses what the contract says.

A caller that does list values is still refused on text with no list, as
[agreed](../../decisions/2026-12-25-require-text-to-list-its-values.md). That record says to look again once free text is
read. Nothing changes: a host that wants a currency code from unlisted text can ask for `'any'` and check the code itself.

- **Rejected: refuse listed text.** Adding a list would stop every installed app, and only removing it again would help.

### Do not read text that declares a `format`

A `format` often says that the text is not prose. It can be an amount, a date or an encoded file. It is refused, and never
used to choose between two fields. The cost is 4% to 48% of the free text in the four APIs. Two thirds of that is web
addresses. Adding a `format` to a note also stops installed apps until the publisher removes it.

- **Rejected: ignore it.** The 100 amounts above would be returned without a unit.
- **Rejected for now: let the caller state the `format`,** as an input does. Stage 4 needs that for dates. Adding it once,
  there, breaks nobody.

### Return a declared null without asking the caller

It is what numbers do, and null is declared in the same two forms. Listed text that may be null stays unread for a caller
with a list, which has not said that it can handle null.

This does not help the four APIs yet. Up to 87% of their free text is `nullable: true`, so a null there refuses the whole
read until the publisher, or the host, writes it in one of those forms.

- **Rejected: a second mark in the request.** A publisher that lets a note be null would stop every installed app.
- **Rejected: accept `nullable: true` for text only.** Text and numbers would then disagree about one word.
- **Rejected: refuse `nullable: true` before the call.** A number that has it is read, and the text may never be null.

### Return a plain string

Every `'any'` result carries the same weaker promise, and the app chose it. A mark on the value would tell it nothing new.

- **Rejected: a wrapped or marked result.** It is more code for each field, and the first line of that code would remove it.
- **Rejected: report it in `proof`.** Only `validate` returns that, so a host that calls `read` would never see it.

### Leave what the app does with the text to the host

Showing text and acting on it carry different risks, but Cladogen has no check that it could run for one and not the other. A
request that said "I will act on this" would get the same value, and look safer than it is.

- **Rejected: state the use in the request.**

### Accept a label as the only evidence

A caller names the label in advance, so a person has chosen the field. Cladogen can't tell a generated title from a written
one.

- **Rejected: require an ID, a scope or a new mark for free text.**
  [IDs](../../decisions/2026-12-23-keep-published-ids-optional.md) and scopes are optional on purpose. A mark on every
  field would be one more thing to describe by hand.
- **Look again when Cladogen lists what a contract offers.** A person could then pick a field that the app's author never
  saw, so the list should show the weaker promise before the pick.

### Follow `$ref` before free text, with one exception

A `$ref` can hide a second field with the same label, and free text has no unit or list to catch the mistake. No host is
waiting for free text, and following `$ref` also protects numbers, which hosts read today. In the four APIs, 94% to 100%
of GET replies have one, so free text alone would open little there.

**Free text may go first if a host needs a named field before `$ref` is followed,** and its publisher has no `$ref` in
what is compared. The build then adds one rule: a free text read is refused as `invalid_publication` if

- any part of the reply that is compared is a `$ref`, `$dynamicRef` or `$recursiveRef`, or
- any path in the document is a `$ref`, because it could hold another operation with the label.

The rule closes that gap for free text. Once references are followed, it goes, and every read that worked still works.
Until then, a publisher that adds one `$ref` to that reply stops every installed app that reads its free text.

- **Rejected: always wait.** The stage record already says to look again for a host that never has a `$ref`.
- **Rejected: build free text next.** Installed apps would carry the cost of that rule with nobody needing the gain.

### Build booleans separately

They share a stage in the agreed order, but not a design. A boolean has no list, `format`, empty value or length. It has
its own wrong results, such as a label that turns from "is delayed" into "is on time". It needs its own word in removal
notices.

- **Rejected: one build.** It would mix two kinds of wrong result, which the stages exist to keep apart.

## Not decided here

- **Returning the other outputs when one is refused.** It would help every kind of field, and is a
  [known gap](../../direction.md#how-far-away-it-is).
- **Which `format` a caller could ask for.** That belongs to the stage for dates.
- **Requiring a known ID on a first read** ([issue #15](https://github.com/bestdan/cladogen/issues/15)). It would catch
  the label that moves, for a publisher with IDs.
- **Finding text through an alias catalog,** which stays limited to numbers.
- **Accepting `nullable: true`.** It affects numbers too, and belongs with
  [reading OpenAPI 3.0](../../decisions/2026-12-24-read-ordinary-units-and-types.md).
- **How to read booleans.**

## Order of work

Each needs the maintainer's approval. Merging this design approves neither.

1. **Read free text.** The request, the checks, null, the types, the tests and the documents, with free text added to the
   random publications in `tests/reuse.test.ts`. It includes the rule for references only if `$ref` is not followed yet.
2. **Check it on real documents.** Extend the [public API check](../../research/experiments/public-apis/README.md) from
   numbers to text. It changes no code in `src`.

A throwaway prototype of the first passed all 617 tests at `dbd15e6` with none of them edited. It gave the results in every
table from [Which text is read](#which-text-is-read) to [Removal notices](#removal-notices). It covered the reference rule
for `$ref` in a reply only.

The types change in one place. `values` becomes `string[] | 'any'`, so typed code that reads `values` from a
`MixedRequirement` has to check which it is. Requests for numbers, and the results of every read, keep their types.

## Graduation

- **Decision records:** one for each choice above. The one about `values: 'any'` gets a dated note in the stage record. If
  free text is built before `$ref`, the one about the order supersedes that record.
- **Conventions:** `dev_docs/publisher-contract.md` gets which text is read, the CI check for a label that moves, and the
  advice on amounts, generated titles and sending null. `README.md` gets the request, the promise and what the host has to
  do. `dev_docs/read-failures.md` gets the new conditions. `dev_docs/direction.md` drops free text from its list of gaps.
