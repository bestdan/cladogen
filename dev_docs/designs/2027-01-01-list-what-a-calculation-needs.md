---
created: 2027-01-01
status: proposed
---

# List what a calculation needs

An app can [list what a reply holds](../usage.md#list-what-a-reply-holds), but not what it has to send to get that reply. So when a
gardening service adds a calculation, an installed app can't tell whether it already has what the calculation needs or has to ask a
person. `describeInputs` lists the parameters and request body fields that a call can send, with what the publisher says about each,
and marks where something is missing. The
publisher says what an input is, and the app decides whether it can supply it. Cladogen passes the facts on and judges neither.

It lists inputs only. The app still makes the call, and [Cladogen's own reads stay GET-only](#what-stays-the-same).

## Example

A service works out how much water a garden needs. The app keeps the person's garden and knows today's date, but not how much rain
they expect. `estimateWatering` requires a request body with this schema:

```json
{
  "type": "object",
  "required": ["garden", "on", "rain"],
  "properties": {
    "garden": { "type": "object", "title": "Garden", "x-input-kind": "garden" },
    "on": {
      "type": "string",
      "format": "date",
      "title": "Watering day",
      "x-input-kind": "calculation-day"
    },
    "rain": { "type": "number", "title": "Expected rain", "x-unit": "mm", "minimum": 0 },
    "soil": {
      "type": "string",
      "title": "Soil",
      "enum": ["clay", "loam", "sand"],
      "default": "loam"
    },
    "planted": { "type": "string", "format": "date", "title": "Planting date" }
  }
}
```

```ts
const { entries, complete } = describeInputs(contract, 'estimateWatering');
```

`complete` is false, because the contract doesn't say what a garden holds. `entries` holds the body itself, then each field:

```ts
[
  { in: 'body', lists: [], path: [], type: 'object', required: true, limits: {}, extra: {} },
  {
    in: 'body',
    lists: [],
    path: ['garden'],
    type: 'object',
    required: true,
    partial: true,
    label: 'Garden',
    limits: {},
    extra: { 'x-input-kind': 'garden' },
  },
  {
    in: 'body',
    lists: [],
    path: ['on'],
    type: 'string',
    required: true,
    label: 'Watering day',
    format: 'date',
    limits: {},
    extra: { 'x-input-kind': 'calculation-day' },
  },
  {
    in: 'body',
    lists: [],
    path: ['rain'],
    type: 'number',
    required: true,
    label: 'Expected rain',
    unit: 'mm',
    limits: { minimum: 0 },
    extra: { 'x-unit': 'mm' },
  },
  {
    in: 'body',
    lists: [],
    path: ['soil'],
    type: 'string',
    required: false,
    label: 'Soil',
    values: ['clay', 'loam', 'sand'],
    default: 'loam',
    limits: {},
    extra: {},
  },
  {
    in: 'body',
    lists: [],
    path: ['planted'],
    type: 'string',
    required: false,
    label: 'Planting date',
    format: 'date',
    limits: {},
    extra: {},
  },
];
```

The app knows the kinds `garden` and `calculation-day`, so it fills in the first two. Nothing says what `rain` is, so the app has to ask for
it, in millimetres and not below 0. If it can't ask yet, it doesn't offer the calculation. `planted` is a date too, but it has no mark, so the app never fills it with today.

## What is true today

Checked on `main` at `f84d89a`.

- **Nothing lists an operation's inputs.** [`describeReply`](../usage.md#list-what-a-reply-holds) covers the reply, and
  [inputs were left for their own proposal](../decisions/2026-12-30-list-operation-inputs-separately.md).
- **The host can already make the call.** [`readReply`](../usage.md#when-the-host-makes-the-call) reads a reply that the host has, from any method, and never sees
  the inputs. So an app that calls a POST calculation lacks only the list.
- **OpenAPI states most of what an app needs:** the title, type, format, limits, allowed values, default, and whether an input is required. It has no standard key for a unit, which
  is why Cladogen reads `x-unit`, and none for what an input is.
- **Names and formats don't say what an input is.** One operation can call its date `on` and another `as_of`, and `format: date` covers both the watering day and the planting date.

## Proposal

### What an entry says

| Part                           | Meaning                                                                                                                                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `in`                           | `path`, `query`, `header`, `cookie` or `body`                                                                                                                                            |
| `lists`, `path`                | Where it goes, as in a reply entry. For a parameter, `path` starts with its name. For the body itself, `path` is empty                                                                   |
| `type`, `format`               | As in a reply entry, except that [an object that declares no fields](#what-the-list-leaves-out) is an `object`                                                                           |
| `nullable`                     | True if null is allowed in this very place. Unlike in a reply entry, it never says that an object around it can be null. Otherwise absent                                                |
| `required`                     | Whether the contract requires it when the object around it is sent. Absent for the items of a list                                                                                       |
| `label`, `description`, `unit` | The nearest title, description and unit                                                                                                                                                  |
| `values`                       | The values that `enum` or `const` allows, of any type. Absent if there are none                                                                                                          |
| `default`                      | The stated default, null included. Absent if none is stated                                                                                                                              |
| `limits`                       | The stated limits, as written: `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `minLength`, `maxLength`, `pattern`, `minItems`, `maxItems` and `uniqueItems` |
| `partial`                      | True if [something in this place isn't listed](#what-the-list-leaves-out). Otherwise absent                                                                                              |
| `extra`                        | [Every `x-` key](../publisher-contract.md#reply-extension-keys), as published                                                                                                            |

Parameters come first, in document order, and then the body. Parameters listed on the path are included, and the operation's own replace those with the same name and place. For a parameter,
wording and `x-` keys are looked for on the parameter and then in its schema. For the body itself, they are looked for on the request body, then on its `application/json` entry, and then in the schema. The nearest one wins.
A body field marked `readOnly` is left out, because it belongs only in replies.
Leaving it out doesn't make anything `partial`, even if `required` names it. The same goes for a header parameter named `Accept`, `Content-Type` or `Authorization`, in any letter case, because
[OpenAPI says to ignore its definition](https://spec.openapis.org/oas/v3.1.0#parameter-object).

There is no `canRead`, and nothing that says whether an app can make the call. That depends on what the app holds, which Cladogen doesn't know.

### Who says what

- **The publisher marks what an input is,** with a key of its own such as `x-input-kind`. The mark is a fact about the service, such as "a garden" or "the day to calculate for". It never says
  that an app has the value, or how to show the input.
- **A mark also promises a form.** The publisher and the app agree on what a value of each kind looks like, such as which fields a garden has. An input has the mark only if it accepts every value in that form.
  A calculation that needs more, such as the garden's soil zone, uses another mark, so an installed app doesn't offer it.
- **The app keeps a short list of the kinds that it can supply.** The publisher and the app agree on the names. Cladogen doesn't know them, and doesn't know the key.
- **Everything else uses standard OpenAPI,** apart from the unit, which stays `x-unit`.

### What an app should do

This is advice for the [usage guide](../usage.md), because Cladogen can't enforce it:

- **Fill an input only if it knows the mark and the type and format fit.** Never go by a name, a label or a format alone.
- **Ask when two inputs in one operation have the same kind.** A calculation that compares two gardens doesn't say which is the person's.
- **Let the person see what was filled in,** such as the day.
- **Leave out an optional input that nobody chose,** unless the app relies on its value. The service then decides what to use. A stated `default` says what that should be, but doesn't guarantee it.
- **Offer a calculation only if it can supply every required input.** A `partial` entry in the body is safe if the app knows its mark and supplies the whole value in the form agreed for that mark. That covers everything inside the value, so the app doesn't check the entries under it.
  For a `partial` parameter, the app must also know how to write it in the request, which the entry doesn't say. If any entry that the app would send outside such a value is `partial`, including an object
  around a field that it sends, something required could be missing from the list. What is inside an optional input that the app leaves out doesn't matter.

An app can therefore begin with the calculations whose required inputs it already holds, and offer more once it can ask for values. Nothing in Cladogen or the contract changes in between.

### What the list leaves out

The walk follows each `$ref`, and stops where [the walk of a reply does](../usage.md#list-what-a-reply-holds), including after 10,000 places. It sets `partial` on the entry where something is left out, and `complete` is false if any
entry is `partial`. Every parameter that isn't left out, and the body, get an entry before the walk opens any of them, even if there are more than 10,000. If the walk stops early, each entry whose contents it didn't reach is `partial`. Three cases differ from a reply, or don't arise in one:

- **An object that declares no fields** has type `object`, not `unknown`, and is `partial` unless `additionalProperties` is false. A field left out as `readOnly` still counts as declared. The app has to check that an input marked as a garden takes an object.
- **A rule that links inputs,** such as `dependentRequired`, `oneOf`, or a name in `required` that `properties` doesn't declare, makes the object `partial`.
- **A parameter that isn't a single value, or that states `style`, `explode`, `allowReserved` or `content`,** is `partial`, because the entry doesn't say how to write it in the request.

If a limit, a list of values or a default is stated twice for one place, and the two differ, the entry is `partial` and leaves that part out. A rule that only a description states, such as "give one of these two", can't be detected. The service then refuses the call.

### What is refused

`describeInputs` finds the operation as `describeReply` does, and throws the same `ReadError` if there is none, two have the ID or the publisher removed it. It doesn't need a JSON reply. It also throws if:

- a `$ref` in place of a parameter or the request body can't be followed, because what it requires is then unknown
- the operation requires a request body that has no `application/json` content

If such a body is optional, it gets one `partial` entry of type `unknown`, and the parameters are listed as usual. An optional file upload then doesn't hide a calculation that needs only a day.

An operation with no inputs gives no entries, and `complete` is true.

### What stays the same

The call sends nothing, learns nothing and needs no session. `read` still sends only GET requests with string inputs, and still matches a parameter by its `description`.
[Reads that send a request body](https://github.com/bestdan/cladogen/issues/24) stay a separate question.

## Decisions

### The publisher says what an input is, and the app decides whether it has one

- **Match names that the app knows:** a calculation that calls its day `as_of` instead of `on` would wait for an app update.
- **Match titles:** a title is for people, and can differ between operations that mean the same thing. "Watering day" and "Forecast day" can both be the day to calculate for.
- **Recognize a shared definition,** such as `#/components/schemas/Garden`: Cladogen [answers as if definitions were written out](../decisions/2026-12-27-answer-as-if-definitions-were-written-out.md), so writing one inline would change
  what the app does.
- **Use `x-identity`:** it names one element, and can't appear twice in one scope. A kind is shared by many inputs, and one operation can take two of them.
- **Have the publisher say that the app supplies it:** the service would have to know about its apps.

The cost is that the publisher and the app must agree on the names, and on the form of each kind. A wrong mark sends the wrong value: a planting date marked `calculation-day` would be filled with today. The publisher's tests should check which inputs have
each mark, that similar inputs don't, and that each marked input accepts the agreed form. Cladogen can't check any of this.

### Cladogen doesn't interpret the mark

- **Define `x-input-kind` in the publisher contract:** Cladogen would use it for nothing, and every new need would have to fit it. The guide shows it only as an example.

The cost is that Cladogen can't report a misspelled mark. The app then treats the input as one that it doesn't know.

### Say which entry is incomplete

- **Give only `complete`, as for a reply:** one large object that the app supplies whole, such as the garden, would make every calculation that takes it look unsafe to call.

### List inputs in their own call

- **Add them to `describeReply`:** the two lists share `path` and `label`, but `required` and `default` mean nothing in a reply, and `canRead` means nothing for an input.
- **Let apps read the contract themselves:** each would have to follow shared definitions, null alternatives and parameters on the path, and would differ from Cladogen where it got one wrong.

### Leave it to the app whether a calculation can be called

- **Take the kinds that an app holds, and return the operations that it can call:** the app can do this in a few lines from `required`, `partial` and its own list, and may have other reasons not to offer one.

## How it is checked

- The example above gives exactly the entries shown.
- For random contracts, every parameter except those three headers, and every body field that isn't `readOnly` or inside one that is, is either listed or under an entry that is `partial`. The expected list comes from the generator, not from Cladogen's walk.
- An object with a required `readOnly` field isn't `partial` for that reason, even if it has no other field, and `complete` stays true.
- An operation that requires those three headers, in any letter case, lists none of them, and `complete` stays true.
- If the request body, its `application/json` entry and the schema state different marks, the body's entry has the nearest one.
- If the first parameter's contents use up the limit, a later required parameter and the body are still listed.
- Writing a shared definition inline gives the same entries, in any place where a `$ref` is allowed.
- Each case that sets `partial`, and each refusal, has a test. So do a default of null, an optional object with a required field, and a path parameter that the operation replaces.
- An app that knows the kinds `garden` and `calculation-day` offers a new calculation that requires only those two. It doesn't offer one whose garden has another mark because it needs a soil zone.
- For a nullable object with a required day that can't be null, only the object's entry is `nullable`.
- An operation with a required day in the query and an optional body that isn't JSON lists both, and only the body is `partial`. If that body is required, the call throws.
- Changing an entry doesn't change the contract.
- The [pinned public document](../research/experiments/public-apis/README.md), where 350 of 1,015 operations take a request body, is listed. The entries and time for its largest request are recorded.

## Not decided here

- **Using one calculation's result as another's input.** It waits until an app needs it.
- **Listing a contract's operations.** An app still has to find their IDs in the document.
- **Checking a value before the call.** Cladogen lists the limits and doesn't apply them.
- **Building the request,** including how a list or an object is written in a URL, and bodies that aren't JSON.
- **Telling an app that an input changed.** The [earlier advice](../decisions/2026-12-26-advise-on-changed-inputs-without-a-method.md) stands. This list meets one of its conditions for looking at it again.

## Graduation

- **Decision records:** one for each decision above. "List inputs in their own call" also replaces [the one that left inputs out](../decisions/2026-12-30-list-operation-inputs-separately.md).
- **Conventions:** [usage](../usage.md) gets the call and the advice to apps. The [publisher contract](../publisher-contract.md) gets the advice on marks, units, limits and defaults.
  The [direction](../direction.md#how-far-away-it-is) and the [overview](../overview.md) drop the gap for inputs.
