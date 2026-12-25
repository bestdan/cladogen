---
created: 2026-12-25
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/48
---

# Read text that has a fixed list of values

Cladogen reads only numbers that state a unit, so a host takes every other field from the reply by name, and nothing
warns it when that field moves. The aim is now to read most of an API, from publishers that cooperate. This design covers
the first step: text whose publisher lists every value it can hold, such as `as_measured` or `wind_corrected`. The caller
lists the values it can handle. Cladogen returns only a value on both lists, and refuses the whole read otherwise. `$ref`,
free text, booleans, dates and lists come later, each with a design of its own. A number always needs a unit, so one whose unit was
forgotten is still refused.

## How much of an API should Cladogen read?

**The aim is most of an API, from publishers that cooperate,** as [the north star](../../direction.md#the-north-star) says. It starts with
people who own both the server and the installed app. Labelling is then one decision, and old copies of the app that nobody
can update are a cost they already carry.

A publisher that cooperates labels its fields, states its units, gives every contract change a new version, and gives a field
whose meaning changes a new label. The [publisher contract](../../publisher-contract.md) says how.

- **Rejected: a few important values.** The host would still take every other field by name, with nothing to warn it.
- **Rejected: any API, as it is published.** The next two sections say why. Public APIs stay useful as a test of what
  Cladogen can parse.

### Public APIs do not say enough

The [script](references/count-fields.py) counts every field that a GET operation's `200` JSON reply can hold in five
well-known APIs. They are not a random sample.

| API             | Fields | With a `title` | Numbers | Numbers with a unit Cladogen reads | Only inside a list | Only through a `$ref` |
| --------------- | ------ | -------------- | ------- | ---------------------------------- | ------------------ | --------------------- |
| GitHub          | 6,573  | 19             | 1,080   | 0                                  | 46%                | 83%                   |
| Stripe          | 5,330  | 0              | 767     | 0                                  | 12%                | 92%                   |
| DigitalOcean    | 3,748  | 184            | 708     | 0                                  | 39%                | 100%                  |
| Twilio          | 1,360  | 0              | 279     | 0                                  | 30%                | 65%                   |
| Weather Service | 284    | 0              | 24      | 0                                  | 27%                | 96%                   |

About 1% of the fields have a title, and none of the 2,858 numbers states a unit in a form Cladogen reads. So it can read
nothing from these documents as published. Two more things stand in the way:

- **Media types.** Cladogen reads only `application/json` replies, and none of the Weather Service's 71 GET operations has one.
- **Versions.** GitHub's document still says `1.1.4` and Twilio's `1.0.0`, as they did in December 2024
  ([GitHub](https://github.com/github/rest-api-description/tree/a6a16d47e3d324365913e62e72304063d5ca359e),
  [Twilio](https://github.com/twilio/twilio-oai/tree/08b58e75e1aa6710587b5b65d585117354fac797)), although the requests and
  replies they describe have changed. Stripe's version does change.

### Nor can the client make up for it

The strongest alternative needs no labels. A developer picks a field, a tool saves how the document describes it, and
Cladogen reads it only while that description stays the same.

It fails when a meaning changes and the document does not. In [28 published changes](references/changed-meanings.md) to what a
field returns, nothing about the field changed in 15. Stripe's `amount_refunded` stopped counting partial captures, and its
type and description stayed the same. New, renamed or missing values usually did show. The sample is small and nearly all
from one publisher, but one such case is enough to return a wrong value.

A label would not have caught these either, unless the publisher changed it too. That is why the aim depends on a publisher
that says when a meaning changes.

### What most of an API takes

This is the share of fields Cladogen could read if each had a label, each number had a unit, and the host had filled in every
`$ref`. Each column adds to the one before it.

| API             | Numbers | Listed text | Dates and booleans | Free text | Lists |
| --------------- | ------- | ----------- | ------------------ | --------- | ----- |
| GitHub          | 8%      | 13%         | 25%                | 50%       | 83%   |
| Stripe          | 11%     | 29%         | 36%                | 74%       | 87%   |
| DigitalOcean    | 7%      | 11%         | 20%                | 42%       | 74%   |
| Twilio          | 19%     | 22%         | 23%                | 70%       | 99%   |
| Weather Service | 3%      | 5%          | 10%                | 29%       | 55%   |

The rest are in combined schemas such as `anyOf`, or in maps. **Free text and lists matter most.** Without both, no API here
gets past 74%. Text that may be null is counted, although this design does not read it yet. Without it, Stripe's 29% would be
25%.

A host cannot always fill in every `$ref`. A schema that refers to itself cannot be expanded fully. Even when each path stops
at the first repeat, 149 of Stripe's 273 GET replies grow past a million schemas.

## What is true today

These results come from running `main` at `9e69f78` on changed copies of the weather fixture.

| The caller asks for             | The publisher declares               | Result                                    |
| ------------------------------- | ------------------------------------ | ----------------------------------------- |
| Text or a boolean               | The same                             | `invalid_request`                         |
| A number in `mm`                | A number or integer with no unit     | `incompatible_definition`                 |
| A number in `count`             | An integer with `"x-unit": "count"`  | The value                                 |
| A number, with a unit of `null` | A number with no unit                | `incompatible_definition`                 |
| A number, with a unit of `null` | A number with `"x-unit": null`       | The value, though the types forbid asking |
| A number in `mm`                | The same, beside text with its label | The number. The text is no tie            |

## Proposal

### What the publisher writes

```json
"correction": {
  "title": "Precipitation correction",
  "x-scope": "Observed",
  "type": "string",
  "enum": ["as_measured", "wind_corrected"]
}
```

- **The list** is `enum`, or `const` for a single value. Publishers already write both, so the only addition is a `title`.
- **The label, scope and ID** work as they do for a number.
- **Some text is not read:** text with no list, with both `enum` and `const`, with anything but text in the list, or with
  a schema such as `anyOf` beside it. Neither is text that may be null.
- **Text that states a unit is not read either.** `"13.5"` with `"x-unit": "mm"` is an amount written as text, and
  returning it would drop the unit.
- **Text that is not read is still compared,** [as every other part is](../../decisions/2026-12-23-compare-what-is-not-read.md).
  If it is the only match, the read is refused as `incompatible_definition`. Beside text that can be read, with the same
  label and scope, it is a tie.

### What the caller asks for

```ts
outputs: [
  { name: 'amount', label: 'Precipitation amount', scope: 'Observed', type: 'number', unit: 'mm' },
  {
    name: 'correction',
    label: 'Precipitation correction',
    scope: 'Observed',
    type: 'string',
    values: ['as_measured'],
  },
];
```

This returns `{ amount: 13, correction: 'as_measured' }`. `values` takes the place of `unit`, and must be a list
of one or more strings. Text with a `unit` or without `values`, and a number with `values`, are refused as `invalid_request`.
Values are compared exactly, so `As_Measured` is another value.

### What is checked

| Situation                                                       | Result                                     |
| --------------------------------------------------------------- | ------------------------------------------ |
| The publisher's list has none of the caller's values            | `incompatible_definition`, before the call |
| The text is not read, for example because it has no list        | `incompatible_definition`, before the call |
| Two text fields have the label and scope, whatever their lists  | `ambiguous_match`, before the call         |
| The reply holds a value on both lists                           | The value                                  |
| The reply holds a value that only the publisher lists           | `incompatible_definition`, after the reply |
| The reply holds a value the publisher does not list, or no text | `invalid_reply`                            |

Each refusal covers the whole read, so the amount is withheld too. The host can read again without the text, but then
nothing checks it.

`incompatible_definition` after a reply is new. The stage tells it apart from a refusal before the call, which is at `propose`
or `validate`. After the reply it is `decode`, or `reply` when the host makes the call. The error names the output but not
the value, because an error [never repeats a reply](../../read-failures.md#rules).

The same rules apply when [the host makes the call](../../../README.md#when-the-host-makes-the-call), where `checkOutputs`
gives the refusals that come before it. A refusal there never means calling again.

### What the publisher writes when it removes the text

A [removal notice](../../publisher-contract.md#removing-something-on-purpose) has to state a unit, and one without a unit matches
nothing. Text has none, so its notice says `"type": "string"` instead:

```json
"x-removed": [
  {
    "labels": ["Precipitation correction"],
    "scope": "Observed",
    "type": "string",
    "parent": "observed"
  }
]
```

| Notice                                             | Result                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `"type": "string"` and no unit                     | Matches a caller that asks for text, never one that asks for a number      |
| A unit, with or without a `type`                   | Matches a caller that asks for a number, as today. The `type` is ignored   |
| Neither, or no unit and another `type`             | Matches nothing, so a forgotten unit is never taken for text               |
| `"type": "string"`, while such text is still there | `invalid_publication`, even if that text has no list or none of the values |

The notice does not give the old list. The label and scope already name the text, because two text fields that share both are
a tie. That is also why any live text with that label and scope conflicts with the notice. Each later type can add its own
word, such as `boolean`.

- **Rejected: leave the unit out and say nothing else.** A number's notice with a forgotten unit would look the same.

### A text field that says how an amount is stated

A client reads rainfall, and must also know whether it was corrected for wind. The publisher says so in an object with
three keys. Today it can hold only one text value, and the other two can only be null:

```json
"correction": {
  "type": "object",
  "properties": {
    "method": { "type": "string", "const": "as_measured", "title": "Precipitation correction" },
    "factor": { "type": "null" },
    "applied_on": { "type": "null" }
  }
}
```

The publisher adds the `title`, and the caller asks for the amount and the correction in one read. This text declares no scope,
so the caller asks for it with `scope: null`.

| What the publisher does later                               | Result                                                        |
| ----------------------------------------------------------- | ------------------------------------------------------------- |
| Moves or renames `correction` or `method`                   | Both values are still read                                    |
| Adds `wind_corrected`, and the reply says `as_measured`     | Both values are still read                                    |
| Adds `wind_corrected`, and the reply says `wind_corrected`  | Refused, so the amount is not shown as if it were as measured |
| Replaces the constant with `wind_corrected`                 | Refused before the call                                       |
| Removes the field                                           | Refused before the call, as `removed` if it leaves a notice   |
| Lets the text be null                                       | Refused before the call, as `incompatible_definition`         |
| Splits the object into an `anyOf` with one shape per method | Refused before the call. One object with both values is read  |
| Fills in `factor` but still says `as_measured`              | **Not noticed.** Cladogen does not read the other two keys    |
| Makes the text describe another amount                      | **Not noticed,** unless its label or scope changes            |

**There is a way to cover part of this now, with no build.** While only one value is possible, it is a condition that never
changes, so the publisher can put `"x-scope": "As measured"` on the amount, and the caller can ask for that scope. An output has only
one scope, so this needs an amount that declares no other. It stops working when replies can differ, because a scope covers
every reply.

### What changes for existing callers and publishers

No publisher has to change anything, and nor does a caller, apart from the two unusual cases marked below. A throwaway
prototype passed all 493 tests at `9e69f78` with none of them edited.

- **Request type.** `Requirement`, `HeldRequirement` and `Capability` stay as they are. A caller that wants text uses a new,
  wider type.
- **Result type.** A read that asks only for numbers still returns `number | null` for each output. One that asks for any
  text returns `number | string | null`, so the host checks which it has.
- **`validate` and custom proposers** keep their present types for requests that ask only for numbers. Widening
  them would break a proposer typed for number requests, and code that uses what `validate` decodes as a number.
- **Types derived from `read` (unusual).** Code that uses `ReturnType` on `read`, `readReply` or `validate` would get the wider type,
  because TypeScript takes the last form of a function that has two.
- **Alias catalogs** stay limited to numbers.
- **Number reads** give the same results. Text that shares a number's label is still no tie, because the type tells them
  apart.
- **A unit of `null` (unusual).** Asking for a unit of `null`, which the types already forbid, will no longer match
  `"x-unit": null`. It is refused as `incompatible_definition`, as a missing unit is today. Only untyped code would notice.

## Which wrong results become possible

Today Cladogen returns no text, so every one of these is new. In each, the caller gets a value it accepts, but one that is
not true of what it asked about.

1. **Another field takes the label.** The publisher drops the rain correction and gives the snow correction its title. Both
   say `as_measured`, so the caller gets the snow one. A number has the same risk if another measure in `mm` takes its label.
   Common words such as `active` or `final` make it likelier for text. A list with no word in common is refused.
2. **The text describes another amount.** Cladogen finds each output separately and does not check that they belong
   together.
3. **A listed word changes meaning.** `final` starts to mean "checked by software" instead of "checked by a person". A unit
   such as `mm` has a meaning outside the API, but a publisher's own word does not.
4. **A new value narrows an old one.** `rain` used to include drizzle, then `drizzle` is added. A reply that says `rain` now
   says something slightly different, and passes.
5. **A field with the same label is behind a `$ref`.** If the host did not fill it in, Cladogen does not see the tie and
   returns the other field's value. Numbers have this risk today, and [stage 2](#start-with-listed-text-and-plan-for-the-rest)
   would close it.

The publisher contract would gain a rule for the third and fourth: never change what a listed value means. A publisher that
has to gives the field a new label. A new meaning version is not enough, because a restarted app
[trusts the first one it sees](../../publisher-contract.md#what-a-session-remembers). For the first two, it should use a full
label, such as `Precipitation correction` instead of `Correction`.

**What carries over:** the label, scope, ID, meaning version, contract version, tie and repeated-ID checks all apply to text
unchanged.

## Decisions

### Start with listed text, and plan for the rest

The aim needs every kind of field, free text above all. They come in stages, because each kind has a different check and
different wrong results.

| Stage                  | What is compared, besides the label, scope and ID          | What a wrong match could return                |
| ---------------------- | ---------------------------------------------------------- | ---------------------------------------------- |
| 1. Text with a list    | The list, before the call and in the reply                 | A word the caller accepts                      |
| 2. `$ref`              | Labels and IDs behind a reference, which are skipped today | None, if every way to reach a field is counted |
| 3. Free text, booleans | The type, and for text its `format`                        | Any text, or the answer to another question    |
| 4. Dates and times     | `format`, as for an input                                  | Another date, such as when it was issued       |
| 5. Lists               | To be designed: which row a value came from                | Another row's value                            |

**Listed text goes first** because it is the smallest step that makes a read return something other than a number, it has the
strongest check, and a host needs it now.

**`$ref` goes second because it closes a safety gap.** On `main` at `9e69f78`, two fields with the same label are refused when
both are written out. If one is behind a `$ref` that the host did not fill in, the other's value is returned. This is a
[known limit](../../publisher-contract.md#everything-else-in-the-document), and each kind of field added before `$ref` would widen
it. A publisher that only moves the wanted schema into `components` also stops installed clients, with `invalid_publication`.
The cost is that free text, which opens the most fields, waits one stage longer. Cladogen would have to visit each definition
once and count the ways to reach it, because copying it everywhere can grow [too large](#what-most-of-an-api-takes). That is
not tested.

**Free text gets a weaker promise.** Cladogen would say that this is the field the publisher labelled, but could not say that
the value makes sense. A caller would ask for `type: 'string'` with no `values`, which stage 1 refuses, so allowing it later
breaks nobody. A caller that does list values would still be refused on a field with no list. One that lists none could also read a field
that has a list, which suits an app that only shows the text.

- **Rejected: every simple type at once.** It mixes four different checks in one change, and most of the new wrong results
  would come from the weakest.
- **Rejected: lists first.** For numbers alone, they would add 5 points at most.
- **Rejected: `$ref` last,** because a host can often fill references in itself. One that does not would get no warning.
- **Rejected: never read free text.** No API here would get past 43%, even with lists.

### Every number keeps a unit, even a count

A publisher states a word, such as `"x-unit": "count"`, and the caller asks for that word. This works today. Text needs no
such mark, because its type already says that it has no unit.

- **Rejected: a published `"x-unit": null`, matched by a caller that asks for null.** It is as much work to write as `count`
  and says less. With it, 0.35 as a fraction and 35 as a percentage would both have "no unit". `fraction` and `percent` keep
  them apart.

### A new value refuses only the replies that use it

If the publisher adds `wind_corrected` for a few mountain stations, an installed client keeps showing the others.
The cost is that those few stations stay refused until the client is updated, and the publisher cannot fix that.

- **Rejected: refuse as soon as the publisher lists a value the caller does not.** It would catch the fourth wrong result
  above, and more cases of the first. But every added value would stop every installed client, for every station, until it
  was updated.
- **Rejected: return the unknown value and let the host decide.** A host that forgot to check would show the amount.

### The publisher must list the values

Text with no list is refused even though the caller has a list, as a number with no unit is. It can be allowed later without
breaking anyone, and the reverse is not true.

The cost is a field such as a currency code that the publisher describes only as text. It stays unreadable until the
publisher lists the codes.

- **Rejected: check the reply against the caller's list alone.** Nothing would be compared before the call, and any text field
  that takes the label would do.

### A list can refuse a field, but never choose one

Two text fields with one label and scope are a tie, even if only one has the caller's values. As today, an ID the session
already knows settles it. Lists change more often than units do. Suppose one field renames `final` to `approved`, and another
field with the same label lists `final`. Choosing by list would switch to that other field without warning.

The cost is that a publisher with two such fields must give each its own label. This can be loosened later without breaking
anyone.

- **Rejected: choose the field whose list fits,** as a unit does for numbers. It is consistent, and refuses less. But a unit
  has to be equal, while lists would need only one word in common.

### Reuse a failure code for a value the caller does not accept

The remedy is the one `incompatible_definition` already has: the request and the definition do not fit. The publisher and its
reply are not at fault, so `invalid_reply` would send the host to the wrong party.

- **Rejected: a new code.** It would be needed only if hosts must act on this without looking at the stage.

## Not decided here

- How to read free text, booleans, dates, values inside lists and a `$ref`. Each needs a design and the maintainer's approval.
- Text that may be null. A caller could list `null` among its values.
- Letting a number name the text that qualifies it, so that asking for the number alone is refused.

## Order of work

1. Read listed text in `read`, `validate`, `checkOutputs` and `readReply`, and match removal notices for text, with the new
   types, tests and documents. Refuse a unit of `null`, with a test, because none covers it today. This is one PR.
2. Extend the random publications in `tests/reuse.test.ts` with listed text, in the same PR or the next, so that cached and
   new sessions must agree.

The later stages are in [the first decision](#start-with-listed-text-and-plan-for-the-rest).

## Graduation

- **Decision records:** one for each choice above, and one for why the aim is not any API as it is published.
- **Conventions:** `dev_docs/publisher-contract.md` gets the list, the rule about meanings, the notice for text and the advice on counts.
  `dev_docs/read-failures.md` and the README get the new conditions, the request and the wider meaning of
  `incompatible_definition`.
  `dev_docs/direction.md` drops "only numbers with a unit" from its list of gaps, or says what is left of it.
