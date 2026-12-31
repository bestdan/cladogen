---
created: 2026-12-30
status: proposed
---

# List what a reply holds

An app has to know what to ask for: the label, scope and unit of every value it reads. So when a weather service adds wind
gusts, an installed app can't offer them. `describeReply` lists every field, list and object that an operation's reply can hold, with what the
publisher says about each and whether Cladogen can read it. The app or the person using it chooses, and
[the usual checks](../usage.md) still decide what is read. This is [part of the direction](../direction.md#the-north-star),
which says that Cladogen lists what a contract offers.

It covers replies only. Listing an operation's inputs [needs its own proposal](#list-inputs-separately).

## Example

A station publishes this reply, and marks each day's ID with a key of its own:

```json
{
  "type": "object",
  "properties": {
    "station": { "type": "string", "title": "Station name" },
    "days": {
      "type": "array",
      "title": "Daily readings",
      "x-row-key": "date",
      "items": {
        "type": "object",
        "properties": {
          "date": { "type": "string", "format": "date", "title": "Day" },
          "gust": { "type": ["number", "null"], "title": "Wind gust", "x-unit": "km/h" }
        }
      }
    }
  }
}
```

```ts
const { entries, complete } = describeReply(contract, 'getStationReport');
```

`complete` is true, and `entries` holds:

```ts
[
  { lists: [], path: [], type: 'object', extra: {} },
  {
    lists: [],
    path: ['station'],
    type: 'string',
    label: 'Station name',
    canRead: false,
    extra: {},
  },
  {
    lists: [],
    path: ['days'],
    type: 'list',
    label: 'Daily readings',
    extra: { 'x-row-key': 'date' },
  },
  { lists: [['days']], path: [], type: 'object', extra: {} },
  {
    lists: [['days']],
    path: ['date'],
    type: 'string',
    format: 'date',
    label: 'Day',
    canRead: false,
    extra: {},
  },
  {
    lists: [['days']],
    path: ['gust'],
    type: 'number',
    nullable: true,
    label: 'Wind gust',
    scope: null,
    unit: 'km/h',
    canRead: true,
    extra: { 'x-unit': 'km/h' },
  },
];
```

The two objects are the reply itself and a row of the list. The app can now offer "Wind gust, km/h". If someone picks it, the app asks for a column with that label, scope and unit, as it would for any other.

## What is true today

Checked on `main` at `0bba810`.

- **Nothing lists what a contract offers.** `checkOutputs` answers whether one named output can be read.
- **The walk that finds a match can't make the list.** `gather` in [`document.ts`](../../src/document.ts) visits a shared definition at most twice
  for each way that a request can tell apart, because two are enough to show a tie. In a made-up reply that uses one definition at
  `a.day`, `b.day`, `c.day` and `d.day`, it finds the first two.
- **A reply can be too large to write out.** [149 of Stripe's 273 GET replies](../decisions/2026-12-25-read-kinds-of-field-in-stages.md) pass a million
  schemas, even if each path stops when a definition repeats.

## Proposal

### What an entry says

| Part                   | Meaning                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lists`                | The path of each list around it, from the outside in. The first starts at the reply, and each later one at the row before it                                                    |
| `path`                 | The way from the innermost row, or from the reply if there is no list. It is empty for the reply itself and for the items of a list                                             |
| `type`                 | `number`, `integer`, `string`, `boolean`, `null`, `list`, `object`, or `unknown` for [what the walk doesn't open](#where-the-walk-stops)                                        |
| `nullable`             | True if the contract allows null there, or for an object on the `path`. Otherwise absent. It says nothing about the lists around it or their rows, which have their own entries |
| `label`, `description` | The nearest wording. Absent if there is none                                                                                                                                    |
| `scope`                | The one that it states. A `number`, an `integer`, or text that lists its values, says `null` if it states none, whatever `canRead` says. Otherwise absent                       |
| `unit`                 | The one that it states. Absent if it states none or several                                                                                                                     |
| `format`, `values`     | The declared `format`, and the values that text can hold. Absent if there are none                                                                                              |
| `canRead`              | [Whether a request can select it](#what-canread-promises). A list or an object has none, because only what is in it can be read                                                 |
| `extra`                | [Every key that starts with `x-`](#publisher-keys), as published                                                                                                                |

Entries come in the order that the walk reaches them, so the same contract always gives the same list. An object's
`title` names a group of fields, and can't be used to ask for a value.

### What `canRead` promises

`canRead` is true if a **new session** would accept a request for this field alone, made from the entry's label, scope and unit or values
and no `contexts`, and would find it in this place. The request says `type: 'number'` for an `integer` too. A field in one list is asked for as a column of a series with `key: null`.
No request can reach a field in two or more lists, so its `canRead` is always false.

- **It is the answer that `checkOutputs` gives,** not a check of the type. Two rainfall fields with one label, scope and unit are both false,
  because asking for either is a tie.
- **It says nothing about a reply.** A reply that breaks its contract is still refused.
- **It can differ from what one session does.** An ID that a session has learned can settle a tie, or refuse a changed meaning.
- **False doesn't mean that the field is useless.** An app can show a date by following `lists` and `path` in a reply that it holds, but then
  none of Cladogen's checks apply. The app must check the type, and that the reply names this contract version.

### Publisher keys

`extra` holds each `x-` key with its value, null included. Cladogen doesn't check or explain them. The keys that it reads itself, such as
`x-unit`, are there too. A key is looked for where a label is: beside a `$ref`, then in the definition, and the nearest
wins. For `anyOf` with null, the one other choice is looked at last.

### Paths

A path is true for one contract version. An app that saves a choice should save what its request says: the label, scope, type, and unit or values. It should look the choice up again when the version changes.
A saved path could find nothing after a move, or read the wrong field, which is the mistake that Cladogen exists to prevent.

### Where the walk stops

The walk goes level by level from the top of the reply, and follows each `$ref`. It gives one `unknown` entry, with `canRead: false`, for a place where it finds:

- a definition inside itself
- a `$ref` that can't be followed
- a map, whose names the contract doesn't give
- only `allOf`, `oneOf`, `if`, or an `anyOf` with more than one schema besides null
- more than one type besides null
- an object whose `properties` is missing or empty, unless `additionalProperties` is false
- the items of a list that uses `prefixItems`, because its first items can have another shape
- anything else that these rules don't cover, such as an empty schema

If a schema states its own type or fields beside `allOf`, `oneOf`, `if` or `anyOf`, the walk lists what is stated there and leaves out the rest. A schema that has `properties` but no `type` is still opened.

It also stops after visiting 10,000 places. Shared definitions can branch into millions of them. `complete` is false if there is an `unknown` entry, if something was left out or if it stopped early, so an app never takes a
short list for a whole one. A `$ref` that can't be followed makes `canRead` false for every field, because it could hide a tie.

An object can have named `properties` and also `patternProperties`, or a schema in `additionalProperties`. The walk lists the named fields and makes `complete` false.
If `additionalProperties` is only absent or true, `complete` isn't changed. It covers what the contract declares, so a reply can still hold a field that the contract doesn't mention.

### What is refused

`describeReply` finds the operation as `checkOutputs` does, by its ID and for any method. It throws the same `ReadError` if there is no such
operation, two have the ID, the publisher removed it, or it has no JSON reply. It sends nothing, learns nothing and needs no session.

It also throws if a `$ref` on the way to the reply's schema can't be followed, such as one in place of the 200 response. If that `$ref` is the schema itself, the walk has started, so the
result is one `unknown` entry with empty `lists` and `path`.

## Decisions

### Return publisher keys as they are

- **Check and explain the known ones:** each new key would need a Cladogen release. A mistake in a key would be caught here instead of by
  the publisher's tests or the app, which is the cost of this choice.
- **Leave out the keys that Cladogen reads:** a key would vanish from `extra` on the day that Cladogen learned to read it.

### List what can't be read

- **List only what can be read:** the app couldn't show the date beside a reading, or tell that a field exists.
- **Read dates and yes/no fields first:** each [needs its own design](../decisions/2026-12-25-read-kinds-of-field-in-stages.md), and the list is useful without them.

The cost is that an app may read those fields by path, without Cladogen's checks.

### Give objects an entry

- **Leave objects out:** a publisher can put a key on a group of fields, such as one that says what it means if the group is null, and the key would be lost.
- **List only objects that have a key:** a key on one field can name an object that has none of its own, and an app couldn't find it.

The cost is that an app that wants only fields has to skip the objects.

### Give the path

- **Give only what a request needs:** an app couldn't find a field that Cladogen can't read, or tell which fields share a row.

The cost is that an app can save a path and break when the field moves.

### Say when the list is incomplete

- **Refuse such a reply:** one map or recursive definition would hide every other field.
- **Leave the place out without saying so:** an app would believe that it had seen everything.

### List inputs separately

- **Both at once:** inputs can sit in the path, the query or a request body, and Cladogen doesn't read what a body holds. An app that already makes its calls
  needs only the reply.

## How it is checked

- For random contracts, each entry with `canRead: true` makes a request that `checkOutputs` accepts in a new session, and the value read is the one at the entry's `lists` and `path`.
- For each field with `canRead: false`, that request is refused, selects another place or can't be made.
- A second matching field, or a `$ref` that can't be followed, still makes `canRead` false for earlier entries when it comes after the 10,000th place, as it does for `checkOutputs`.
- The walk finds a shared definition at every place that uses it, such as `a.day`, `b.day`, `c.day` and `d.day` in a reply that uses one definition for all four. It ends on a definition that holds itself, and on objects that branch
  into millions of places.
- Each case that gives an `unknown` entry has a test, and makes `complete` false.
- The [pinned public documents](../research/experiments/public-apis/README.md) are listed, and the places visited, entries and time for the largest reply are recorded. They decide whether 10,000 is
  the right limit.

## Not decided here

- Inputs, including the fields of a request body.
- Whether an entry says that a field can be missing from a reply. A part for it can be added later.
- Why a field can't be read. `canRead` could later come with a failure code.
- The content of maps and combined schemas.
- Listing a contract's operations.
- Whether what `canRead` says becomes one of [the promises](../promises.md) that only the owner can drop.

## Graduation

- **Decision records:** one for each decision above.
- **Conventions:** [usage](../usage.md) gets the call and what `canRead` means, the [publisher contract](../publisher-contract.md) says that `x-` keys are passed on, and the
  [direction](../direction.md#how-far-away-it-is) drops the gap for replies and keeps it for inputs.
