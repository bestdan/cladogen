---
created: 2026-12-25
status: accepted
convention: ../../direction.md
---

# Read most of an API from publishers that cooperate, not any API as it is published

## Context

Cladogen read only numbers that state a unit, so an app took every other field from the reply by name, and nothing warned
it when that field moved. How much of an API it should read decides what a publisher has to add and what is built next.

**Public APIs do not say enough.** The [script](references/count-fields.py) counts every field that a GET operation's `200`
JSON reply can hold in five well-known APIs. They are not a random sample.

| API             | Fields | With a `title` | Numbers | Numbers with a unit Cladogen reads | Only inside a list | Only through a `$ref` |
| --------------- | ------ | -------------- | ------- | ---------------------------------- | ------------------ | --------------------- |
| GitHub          | 6,573  | 19             | 1,080   | 0                                  | 46%                | 83%                   |
| Stripe          | 5,330  | 0              | 767     | 0                                  | 12%                | 92%                   |
| DigitalOcean    | 3,748  | 184            | 708     | 0                                  | 39%                | 100%                  |
| Twilio          | 1,360  | 0              | 279     | 0                                  | 30%                | 65%                   |
| Weather Service | 284    | 0              | 24      | 0                                  | 27%                | 96%                   |

About 1% of the fields have a title, and none of the 2,858 numbers states a unit in a form Cladogen reads. None of the
Weather Service's 71 GET operations has an `application/json` reply. GitHub's document still says version `1.1.4` and
Twilio's `1.0.0`, as they did in December 2024
([GitHub](https://github.com/github/rest-api-description/tree/a6a16d47e3d324365913e62e72304063d5ca359e),
[Twilio](https://github.com/twilio/twilio-oai/tree/08b58e75e1aa6710587b5b65d585117354fac797)), although the requests and
replies they describe have changed.

**The client cannot make up for it.** A developer could pick a field and save how the document describes it, and Cladogen
could read it while that description stays the same. That fails when a meaning changes and the document does not. In
[28 published changes](references/changed-meanings.md) to what a field returns, nothing about the field changed in 15. The
sample is small and nearly all from one publisher, but one such case is enough to return a wrong value.

## Decision

Cladogen aims to read most of an API, from publishers that cooperate, as
[the north star](../../direction.md#the-north-star) says. They label their fields, state their units, give every contract
change a new version, and give a field whose meaning changes a new label. It starts with people who own both the server and
the installed app. Public APIs stay useful as a test of what Cladogen can parse.

## Consequences

- Good, because one decision covers the labelling, and old copies of an app that nobody can update are a cost these owners
  already carry.
- Good, because the publisher says when a meaning changes. A label would have caught none of the 15 changes unless the
  publisher had changed it too.
- Bad, because Cladogen can read nothing from the five documents as published.

## Revisit when

- Public documents commonly carry labels and units, or a standard for them is widely adopted.
- A sample from many publishers shows that documents do change when meanings do.

## Confirmation

Nothing. The [publisher contract](../../publisher-contract.md) states what cooperating takes.

## Alternatives

- **A few important values:** the host would still take every other field by name, with nothing to warn it.
- **Any API, as it is published:** the evidence above is against it.
