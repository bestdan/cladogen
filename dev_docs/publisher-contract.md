# What a publisher must provide

The least a publisher can supply for Cladogen to read its API, what each optional fact buys, and what
Cladogen never relies on. [The decision record](decisions/2026-12-23-keep-published-ids-optional.md) says why.

## Always required

| Fact                                                                                                       | If it is missing or wrong                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new contract version, in `info.version`, for every contract change                                       | Cladogen keeps using the old contract and can return the wrong value                                                                                                          |
| Each reply names the contract version that produced it                                                     | A reply that names none is refused. One that names another version is read [only with that version](usage.md#when-the-contract-changes). A false one can hide a changed value |
| The unit an output states is true of every reply from its contract version                                 | **Cannot detect this.** The number is returned as if it were in the stated unit                                                                                               |
| Leaving out an optional parameter or request body never changes what an output means                       | **Cannot detect this.** A default that changes the meaning returns the wrong value                                                                                            |
| An `operationId` that no other operation under `paths` uses, whatever its method                           | Refused                                                                                                                                                                       |
| Labels in wording the caller accepts, for the first read in each session                                   | Refused                                                                                                                                                                       |
| Each output is a `number` or an `integer` that states one unit, or text that lists every value it can hold | Refused                                                                                                                                                                       |
| A listed value keeps its meaning, however many are added                                                   | **Cannot detect this.** The caller gets a word it accepts, but one that means something else                                                                                  |
| At most one scope for each output                                                                          | Refused                                                                                                                                                                       |

- **Provider and contract version:** `info.title` and `info.version` are strings that are not empty. Anything else
  is refused.
- **Contract version in a reply:** Cladogen does not fix where it travels. The host's adapter reads it from the reply and
  returns it as `contractVersion`, beside `body`.
- **Labels:** an operation's `summary`, an input's `description` and an output's `title`. Each is compared as a
  whole, ignoring case and spacing. On a first read the accepted wording must match only one operation in the document,
  one input of that type and format in the operation, and one output in that scope and unit. For text, it must match only
  one text output in that scope, whatever each one lists. Otherwise the read is refused as ambiguous. What is in a list
  [doesn't count](#a-list-with-the-label-of-a-single-value).
- **Scope:** `x-scope`, compared exactly, or wording that the caller lists in `contexts`. That wording must be the
  whole operation description or the name of the object that directly holds the output. If they disagree, or `x-scope`
  is not text, the output matches no request.
- **No scope:** declare only a condition that never changes, such as `Forecast`. A condition the caller chooses is an
  input. An output with neither `x-scope` nor wording from `contexts` is read by a caller that asks with `scope: null`,
  and refused for any other. Three things follow:
  - **Adding `x-scope` later refuses every caller that uses `null`**, even if the value means the same.
  - **A new meaning needs a new title, unit or scope.** If all three stay the same, only a new meaning version can stop a
    `null` read, and only in a session that already knows the ID.
  - **Put `x-scope` on the output itself.** Cladogen ignores one on the object that holds it or on the operation. One
    inside an `allOf` or `oneOf` never selects the output, so a `null` read still returns the value, but it counts for
    ties, repeated IDs and removal notices. An output with one inside an `anyOf` is not read.
- **Unit:** `x-unit`, or a `description` that is only `Unit: <unit>`. Both are compared exactly, so `MM` is not `mm`.
  An output that has both and disagrees has no unit. A description that begins with `Unit:` and a space
  states a unit. All of the text after them is that unit, so `Unit: mm, hourly` disagrees with `mm`. Any other
  description is prose, and Cladogen ignores it.
- **A number with no unit:** state a word, such as `"x-unit": "count"`, and the caller asks for that word. Use `fraction` or
  `percent` to tell 0.35 from 35. `"x-unit": null` [matches nothing](decisions/2026-12-25-keep-a-unit-on-every-number.md).
- **Type:** a caller asks for a `number`, and an `integer` output satisfies it. The reply must then hold an integer.
- **Combined number schemas:** A number may have `allOf`, `anyOf` or `oneOf` beside its type. If any of those
  schemas states a different unit or type for the value, the number cannot be read. `integer` and `number` are
  different types here. So is a unit that only a nested schema states. A null branch can repeat nullability already
  declared on the number, if the schema still admits a number. The number's own `type` decides whether a reply may
  be null. A schema inside an `anyOf` must not have a label, scope or ID of its own.
- **Split descriptions:** for a tie or a repeated ID, a title, scope, unit or ID stated in an `allOf`, `anyOf` or `oneOf`
  counts as the field's own, as does its type. It can only refuse a read, and never lets a field be selected. A title
  inside an object that lists its fields still labels no value.
- **Text:** a caller asks for a `string` and lists the values it can handle. [Text needs a list too](#text-that-lists-its-values).
- **Null:** if a reply sends null for a numeric field, the field must declare it or the read fails with `invalid_reply`.
  Declare it as `["number", "null"]` or `["integer", "null"]`, or as an `anyOf` of one `number` or
  `integer` schema and `{"type": "null"}`, with no `type` beside the `anyOf`. That null can have nothing else but
  [`x-earlier-labels`](#earlier-labels), which never selects. `nullable`, from
  OpenAPI 3.0, declares nothing. If [an object is null](#an-object-that-can-be-null), its declaration covers
  the numbers inside it.
- **Unit in an `anyOf`:** beside the `anyOf`, inside its number, or both if they agree. The label, scope and ID go beside
  it. A number that has its own label, scope or ID is not read.
- **What can be read:** a `get` operation whose inputs are string parameters in the path or query, listed
  on the operation itself. Its `200` response is JSON, and the output is reached through objects that list it under
  `properties`. Each says `type: object`, with [one exception for numbers](#an-object-that-can-be-null). Parameters listed on the
  path instead of the operation refuse the read. So does a required parameter that no input fills, such as one in a
  header, whatever its label.
- **Optional parameters:** Cladogen leaves out an optional parameter that no input names, so the reply uses your
  default. A parameter is optional if it is in the query, a header or a cookie and its `required` is `false` or absent.
  - **Never let a default change what an output means.** Suppose an operation that returns `Observed` rainfall gains an
    optional `basis` parameter. If leaving it out now returns a forecast, Cladogen returns that forecast as observed
    rainfall. Keep observations as the default, or give the output a new label, scope or unit. Cladogen does not read a
    parameter's `default`, so [check the inputs before each release](#checking-the-inputs-before-each-release).
  - **Do not reuse an input's label, ID or query name** for an optional parameter, even of another type. The read is
    [refused](decisions/2026-12-25-leave-out-optional-parameters.md), unless only the label is shared and the session
    already knows the input's ID.
  - **Do not give a property of an optional object parameter an input's query name.** By default, OpenAPI sends each
    property under its own name, so one value would fill both. Cladogen cannot detect this.
  - **Give it a label.** Cladogen cannot tell that a parameter with no label means the same as an input.
  - **A required parameter can become optional.** An input still fills it. An optional one that becomes required refuses
    every caller that does not fill it.
- **If the host makes the call:** it [names the operation](usage.md#when-the-host-makes-the-call) by `operationId`, and
  Cladogen reads only the outputs. The operation can use any method and needs no accepted label, and nothing in its inputs
  can refuse the read. The reply must still be the `200` JSON one, and everything else here still applies.
- **A unit that varies:** Cladogen compares the stated unit only with the one the caller asks for. It reads no unit
  from a parameter, such as `?units=`, or from a reply, such as `{"value": 13, "unit": "mm"}`. If the unit depends on
  either, even on an optional parameter, or on what is asked about, as when each station reports in its own unit,
  leave the unit out of that output. Cladogen then refuses it. If there are only a few units, publish one output for
  each. If any of those has an ID, [more rules apply](#required-if-the-publisher-supplies-ids).

## Text that lists its values

A client that shows rainfall may also have to know whether the amount was corrected for wind:

```json
"correction": {
  "title": "Precipitation correction",
  "x-scope": "Observed",
  "type": "string",
  "enum": ["as_measured", "wind_corrected"]
}
```

- **The list** is `enum`, or `const` for a single value. The label, scope and ID work as they do for a number.
- **Some text is not read:** text with [no list](decisions/2026-12-25-require-text-to-list-its-values.md), with both `enum`
  and `const`, with anything but text in the list, or with a schema such as `anyOf` beside it. Neither is text that may be
  null, or that states a unit. Alone, such text is refused as `incompatible_definition`. Beside other text with its label and
  scope, it is a tie.
- **You can add a value.** An installed client [refuses only the replies that hold it](decisions/2026-12-25-refuse-only-replies-with-a-new-value.md),
  until an update accepts it. If you replace every value a client accepts, it is refused before the call.
- **Never change what a listed value means,** and never add one that narrows another. If `rain` includes drizzle, do not
  add `drizzle` beside it. Give the field a new label instead. A new meaning version is not enough, because a restarted client
  [trusts the first one it sees](#what-a-session-remembers).
- **Use a full label,** such as `Precipitation correction` instead of `Correction`. Another field that takes the label and lists
  a word in common, such as `active` or `final`, would be read in its place.
- **Text that qualifies an amount needs a label or scope that says which amount.** Cladogen finds each output separately, and
  does not check that they belong together.
- **Give two text fields different labels or scopes.** Cladogen [never chooses by the list](decisions/2026-12-25-never-choose-text-by-its-list.md).

## Everything else in the document

A document can hold anything beside what a caller reads, so a host does not have to cut it down first. Cladogen skips
those parts. It still compares the labels and IDs published by every operation under `paths`, and by the wanted
operation's own parameters and the schema of its JSON reply.

| Part                                                                                                                                     | What Cladogen does                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An operation on a path that lists parameters, or under another method, including `query` and `additionalOperations` from OpenAPI 3.2     | Never selects it. Refuses the read if it shares the wanted label, ID or `operationId`                                                                                                 |
| A list, and anything in one                                                                                                              | Never selects it for a single value. Refuses the read if it shares the ID in the same scope, but not if it shares the label. [Rows](#a-list-that-can-be-read) can be read as a series |
| A map, any other `anyOf`, any other field that is not a plain value, or a schema nested inside a plain value                             | Never selects it. Refuses the read if it, or a schema inside it, shares the label or ID in the same scope                                                                             |
| A number whose units disagree, or whose combined schema states a different type                                                          | Never selects it. Refuses the read if it shares the label or ID in the same scope, whatever the units                                                                                 |
| Text with no usable list                                                                                                                 | Never selects it. Refuses a read of text if it shares the label or ID in the same scope                                                                                               |
| An object that lists its fields                                                                                                          | Never selects it. Refuses the read if it shares the ID in the same scope. Its own `title` labels no value                                                                             |
| An operation, input or field with no label                                                                                               | A known ID can find it. An earlier label can only count toward a tie                                                                                                                  |
| An optional parameter of the wanted operation that no input names, even one with a schema that can't be [followed](#a-shared-definition) | Leaves it out of the request. Refuses the read if it shares an input's label, ID or query name                                                                                        |
| The wanted operation's request body, unless the host makes the call                                                                      | Refuses the read if the body is required, because Cladogen sends none, or if the body or its `required` is malformed. Never reads its `content`                                       |
| A `$ref` in the reply, in the wanted operation's parameters or request body, or in place of a path                                       | [Follows it](#a-shared-definition). Refuses the read if it can't. Skips the request body when the host makes the call                                                                 |
| A `$ref` in place of an operation                                                                                                        | Refuses every read of the document. OpenAPI has no such reference                                                                                                                     |
| A key under `paths` that doesn't start with `/`, such as `x-notes`                                                                       | Skips it and compares nothing in it. It is not a path                                                                                                                                 |
| Anything else, such as `webhooks`, `callbacks`, other request bodies, other responses or a schema under `not`                            | Skips it and compares nothing in it. A caller cannot request it, or it does not describe the reply                                                                                    |

### Reply extension keys

[`describeReply`](usage.md#list-what-a-reply-holds) gives each reply entry an `extra` object.
Every published key beginning with `x-` comes through with its value, including null and keys
Cladogen already uses for reads. Names such as `x-row-key` can carry app-specific information.
The app interprets its keys.

The closest occurrence wins, beginning next to the `$ref` and continuing through the definition.
For an `anyOf` with null and one other choice, the choice's keys come after the outer schema's keys.
The null choice's own wording and keys are not included, and `complete` does not count them.
If the outer schema states its own type or fields, the choice is not looked at.

### A shared definition

You can write a definition once and point to it with `$ref`:

```json
"today": { "$ref": "#/components/schemas/Day" },
"yesterday": { "$ref": "#/components/schemas/Day" }
```

Cladogen [answers as if](decisions/2026-12-27-answer-as-if-definitions-were-written-out.md) you had written `Day` out in both places.
So you can move a field, an object, a row or a whole reply into a shared definition, and installed apps keep reading it. You can also
move a parameter, its schema or a whole path.

- **Point to a path in the same document.** A reference to another file, to a name that `$anchor` sets or to nothing
  [refuses every read of that reply](decisions/2026-12-27-refuse-if-a-reference-could-hide-a-match.md). So does a `$dynamicRef`, a
  `$recursiveRef`, or a `$ref` below or through a schema with an `$id`. If you use several files, combine them first.
- **One path that can't be followed [refuses every read of the document](decisions/2026-12-27-refuse-if-a-path-cannot-be-followed.md),**
  because a second operation with the wanted label could be there.
- **Don't point two paths at one definition.** That is two operations with the same `operationId`, and a read of either is refused.
- **A definition used twice counts twice.** "Rainfall" is then a tie between today and yesterday, unless the app names one of them
  as its scope. If you later drop one, the tie ends, and **an app that asks only for "Rainfall" gets the other.**
- **Give a shared field a title that is true wherever it is used.** If `Rainfall` is used once, under `forecast`, an app that asks
  for "Rainfall" gets the forecast. Title it "Rainfall forecast", or state its `x-scope`.
- **Put an ID on a shared definition only if each use has its own scope.** Otherwise the ID is repeated, and the read is refused.
- **A definition can hold itself.** If a `Station` lists `nearby` stations, an app still reads the outer one's rainfall. If it has a
  `parent` station, that is [a tie](decisions/2026-12-27-count-a-definition-that-holds-itself-as-a-tie.md), unless the app names a
  scope. Adding a `parent` therefore stops apps that name none.

What you write beside the `$ref` of a single value depends on the version of OpenAPI:

| Beside the `$ref`                                      | OpenAPI 3.1 and later                                                                                                                                       | OpenAPI 3.0, or no version                                                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Nothing, or words such as `description`                | Reads the definition                                                                                                                                        | The same                                                                                                      |
| `title`                                                | Reads the field only by this title. An app that asks for the definition's title [is refused](decisions/2026-12-27-read-a-reference-by-its-nearest-title.md) | [Doesn't read the field](decisions/2026-12-27-do-not-read-words-that-openapi-3-0-ignores.md), but compares it |
| `x-scope`, a unit or `x-identity`                      | Adds it to the definition's. If the two differ, doesn't read the field, but compares it                                                                     | Doesn't read the field, but compares it                                                                       |
| Anything that could limit the value, such as `minimum` | Doesn't read the field, but compares it                                                                                                                     | The same                                                                                                      |

Beside the `$ref` of an object that lists its fields, or of a list of rows, words
[don't affect the fields inside](decisions/2026-12-27-ignore-words-beside-a-reference-to-an-object.md), in any version.

Beside the `$ref` of a whole response, parameter, request body or path, only words and `x-` keys are allowed. Anything else, such as `headers` or
`required`, refuses the read. [For a parameter](decisions/2026-12-27-read-a-shared-parameter-by-its-nearest-description.md):

- **A `description` is its label** in OpenAPI 3.1 and later. An app that asks for the definition's own is refused. In OpenAPI 3.0, or with
  no version, an input can't fill the parameter.
- **An `x-identity` belongs on the definition.** Beside the `$ref`, it means that no input can fill the parameter, in any version.

### An object that can be null

A station can always send a `report` property, even when it has no measurements.

```json
"report": {
  "anyOf": [
    {
      "type": "object",
      "required": ["rain", "wind"],
      "properties": {
        "rain": { "title": "Rainfall", "type": "number", "x-unit": "mm" },
        "wind": { "title": "Wind speed", "type": "number", "x-unit": "km/h" }
      }
    },
    { "type": "null" }
  ]
}
```

- List the two alternatives in either order. The null must say only `{"type": "null"}`, apart from `x-earlier-labels`. You can also put
  `"type": ["object", "null"]` in either order beside `properties` and omit the `anyOf`. Both forms allow
  [shared definitions](#a-shared-definition). Keep the fields on the object and leave out other alternatives,
  conditions, `allOf`, `not`, `enum` and `const`. A `type` beside the `anyOf` does not declare a nullable object.
- For `"report": null`, each requested [number inside it comes back null](decisions/2026-12-28-read-numbers-in-nullable-objects.md).
  This works for single numbers and columns. The other columns keep their values. A null key still refuses the series.
- For a report that holds an object, each requested field must be present and can be null only if it declares null itself.
  Missing properties and wrong types refuse the read as `invalid_reply`, even if the publisher left out `required`.
- Only object properties on the way to numbers may be nullable. Cladogen cannot read listed text or a list through one.
  The whole reply, a list and its rows must still have their usual shapes.

### A list that can be read

An app can read [every row of a list](usage.md#read-a-whole-list). The schema needs nothing that is only for Cladogen:

```json
"median": {
  "type": "array",
  "items": {
    "type": "object",
    "properties": {
      "month": { "title": "Month", "type": "integer", "x-unit": "months" },
      "amount": { "title": "Rainfall (median)", "type": "number", "x-unit": "mm" }
    }
  }
}
```

- **The list** says `type: array`, and its `items` say `type: object` and list `properties`. It is the whole reply, or is reached
  through objects that list their fields. A column can also be in an object inside the row.
- **A column** needs what any other output needs, and can be null if it says so. A list in a list can't be read. Nor can one that
  holds plain values, may be null, uses `prefixItems`, or has rows that are only described by a `oneOf`.
- **Give each list's columns their own labels,** such as "Rainfall (median)". The key can have the same label in every list.
- **Never repeat a key in a list, or leave it null.** Either refuses the reply.
- **Give the values a new label if the rows start to be about something else,** such as when a list of months becomes a list of
  months for each station. **Cladogen cannot detect this.** If the months then repeat, the key refuses the reply.
- **An ID must be unique in the whole reply,** even on a key. Six lists with a "Month" need six IDs, or none.
- **A [removal notice](#removing-something-on-purpose) for a key covers every list with that key.** If you remove one list, leave
  its key out of the notices.
- **The list, its rows and its columns can be [shared definitions](#a-shared-definition).** If two lists share their rows, their
  columns have the same labels, so an app has to name a list as its scope.

### Earlier labels

When a label changes, put the labels it used to have in `x-earlier-labels` beside the new one:

```json
"depth": {
  "type": "number",
  "title": "Accumulated precipitation",
  "x-earlier-labels": ["Precipitation amount"],
  "x-unit": "mm",
  "x-scope": "Observed"
}
```

Use the same key beside an operation's `summary`, a parameter's `description`, or a column's `title`.
The entire list must be text. An ID is optional. The caller uses the same request, with the same type, unit and scope.
A version of Cladogen that reads the list can follow the rename in a new session.

Only a list beside the nearest label can select. Any other list, such as one beside a replaced label or with no label,
counts for ties. A list beside a `$ref` in OpenAPI 3.0 is ignored.

When an earlier label is involved, a field that more than one schema describes competes if any of those schemas has
the label and any states the scope, whatever their types and units. That covers `allOf`, `anyOf`, `oneOf`, `if`,
`then`, `else` and `dependentSchemas`, and two schemas of an object that each describe the same field of it. Cladogen
refuses such a read rather than work out what the schemas mean together. To keep another type or unit out of a tie,
describe that field in one schema. A field that must be a list still doesn't compete for a single value.

A current and an earlier label can tie, as can two earlier labels. A known ID can settle the tie, but the session
then doesn't learn the label that they share.

1. List a label only while the field still means what it meant under that label. When the meaning changes, give it a new
   label, clear the list, and use a removal notice where one is supported. Advance the meaning version if you publish an ID.
   A forgotten list can return a wrong measure in a fresh session. Don't give the old labels to anything else of the same
   kind, unit and scope while apps that ask for them may still be in use. With a removal notice, such a read is refused.
   Without one, the app reads the new field as the old measure. A parameter has no removal notice, so only this promise protects it.
2. Never give a listed label to something else of the same kind, unit and scope. For an input, this applies to every
   parameter of the operation, including an optional parameter or one of another type. Older versions of Cladogen
   can read the other field if they ignore the list.
3. Keep each label while apps that ask for it may still be in use, unless the field changes meaning. The publisher decides when
   those apps are gone.
4. When splitting a field, list the old label on at most one part, and only if that part is the same measure.
5. When removing a field, put its current and every earlier label in the removal notice, including labels you removed from the
   list. Keep your own record of them. Give anything that still uses one of those labels a label of its own to avoid refusals.

### A list with the label of a single value

A station has `rainfall: 13`, and `nearby: [{ "rainfall": 99 }]` has the same label. An app that asks for "Rainfall" gets 13. If
the value is only in a list, asking for it as a single value is refused as `incompatible_definition`.

- **State `type: array`.** A list may also be null, as `["array", "null"]` or as an `anyOf` of a list and `{"type": "null"}`. If the
  field could hold anything else, it still ties.
- **Never move the value into a list and leave another one in its place.** Suppose the reply starts to describe a regional hub, and
  puts the station under `nearby`. The app gets the hub's rainfall. **Cladogen cannot detect this.** Give the hub's rainfall a new
  label.
- **IDs and [removal notices](#removing-something-on-purpose) still cover lists.** If a definition with an ID lists itself, its ID
  is repeated, and the read is refused.

## Required if the publisher supplies IDs

An operation, input or output can carry an ID in `x-identity`, an object with two strings: `id`, and `version` for its
meaning version. An `x-identity` whose `id` is not a string, or is empty, counts as no ID.

| Rule                                                                       | What Cladogen does                                                                                         |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Give it a `version`, and change that when the meaning changes incompatibly | Refuses a version that differs from the one the session knows. It does not check that a version is present |
| Use it once in each scope                                                  | Refuses to select an element whose ID [appears twice in one scope](read-failures.md#rules)                 |
| Never reuse it for another meaning                                         | **Cannot detect this.** It can return the wrong measure                                                    |

Everything in a reply that declares no scope counts as one scope. So an output and the object around it cannot share an ID
if neither declares one.

The last rule rests on the publisher alone. If a known ID moves to another measure under wording the session has not
seen, it looks the same as a rename. A publisher that cannot promise this should leave IDs out.

If one measure is published in two units in one scope, the two outputs cannot share an ID. If neither has an ID, they can
share a label. If either has one, give them different labels, and a caller's request for one must not accept the label of
the other. Otherwise, once a session has read an output that has an ID, it refuses the other, although a new session would
accept it. The same goes for a number and text with one label: if either has an ID, give them different labels.

## Optional

| Fact                                                        | What it buys                                                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| IDs                                                         | A session follows an element whose label changed, and can settle a tie with elements it does not know                    |
| `x-scope`                                                   | A caller can ask for that condition by name, without listing wording for it                                              |
| An [alias catalog](usage.md#use-a-publishers-alias-catalog) | A host can match new wording it was not given. It needs IDs, versions and new facts for each contract version            |
| Declining to run a request for an older contract version    | It avoids a wasted request if the route or an input changed. If neither did, answering saves the client a second request |

## Removing something on purpose

If an operation or an output is gone for good, add a notice in the same contract version that drops it. A client that asks for it
is then refused with [`removed`](usage.md#when-something-was-removed), and can carry on without it. With no notice, the
client gets a refusal that looks like a mistake, or the value of another field that took the label.

An output's notice goes in `x-removed` on its operation:

```json
"x-removed": [
  {
    "labels": ["Wind run", "Wind distance"],
    "scope": "Observed",
    "unit": "km",
    "parent": "observed",
    "reason": "The stations no longer have wind sensors."
  }
]
```

| Field    | Needed                                | Meaning                                                                      |
| -------- | ------------------------------------- | ---------------------------------------------------------------------------- |
| `labels` | Always                                | Every `title` the output has had, because an old client may know only one    |
| `unit`   | For a number                          | Its unit                                                                     |
| `type`   | For text                              | `"string"`, with no `unit`                                                   |
| `scope`  | If it had an `x-scope`                | That `x-scope`                                                               |
| `parent` | Unless it was at the top of the reply | The name of the object that directly held it. A caller can use it as a scope |
| `reason` | Never                                 | Text for people. Cladogen ignores it, and any field not listed here          |

An output that was published in two scopes or units needs one entry for each.

Text has no unit, so its notice says `"type": "string"`
[instead](decisions/2026-12-25-give-the-type-in-a-notice-for-text.md):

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

A notice with a `unit` is for a number, and its `type` is ignored. One with neither, or with no unit and another `type`,
matches nothing. A notice for text conflicts with any text that still has the label and scope, whatever it lists.

An operation's notice goes in `x-removed` at the top of the document, and covers all its outputs:

```json
"x-removed": [
  {
    "labels": ["Observed wind"],
    "operationIds": ["observedWind"],
    "reason": "The stations no longer have wind sensors."
  }
]
```

| Field          | Needed | Meaning                                                                                                               |
| -------------- | ------ | --------------------------------------------------------------------------------------------------------------------- |
| `labels`       | Always | Every `summary` the operation has had                                                                                 |
| `operationIds` | Always | Every `operationId` it has had, for a host that [names the operation it calls](usage.md#when-the-host-makes-the-call) |
| `reason`       | Never  | As for an output                                                                                                      |

Labels and scopes are compared as they are for a live output, and units exactly. So a notice with no `scope` matches a caller
that asks with `scope: null`, unless the caller's `contexts` recognize the `parent` or the operation's description. An output's
entry with a needed field missing or empty, or with a field of the wrong type, matches nothing. In an operation's entry, each of
the two lists stands on its own.

- **Keep the notice for good.** Clients save nothing between runs, and can return after any time.
- **Delete it only if the same operation or value comes back.** While a notice describes something live, a read of it is
  [refused](decisions/2026-12-25-refuse-a-notice-for-something-live.md) as `invalid_publication`.
- **Never reuse a label that a notice lists,** even an early one, for another meaning. Nor an `operationId`.
- **Tell apart what shares a label.** A notice for one of two operations with the same label blocks the other. So does one for an
  output that declares no scope, if another such output has its label and unit, or if both are text. And so does one for a value in
  a list, if a single value has its label. Give the one that remains its own label.
- **Keep the operation's description if it supplies a scope.** If it changes, a caller that knows only the old wording no longer
  matches the notice.
- **Check it in CI.** Compare the new contract with the last one. An operation, or an output's label, scope and unit or type, that is no
  longer published needs a notice, or a person to confirm that it was renamed. Cladogen sees one contract at a time, so it
  cannot do this.
- **A notice also conflicts with a live output whose title, scope, unit or type is stated in a combined schema.** The
  read is refused as `invalid_publication`. A number that could not be read even if written in full does not conflict.
- **A live output behind a `$ref` that can't be [followed](#a-shared-definition) may go unrecognized.** Its caller
  is then told `removed` if a notice describes it.

## Describing inputs for a host

[`describeInputs`](usage.md#list-what-a-calculation-needs) lists the contract's standard OpenAPI
input declarations. Use `title` and `description` for people, and state type, format,
required fields, allowed values, limits and defaults using OpenAPI. State units with `x-unit`.

Use a publisher-owned extension such as `x-input-kind` to say what an input is. For example,
a gardening service can mark the garden and the calculation day separately, and leave
the planting date unmarked. The mark promises a form shared with the app. An input gets
a mark only when it accepts every value in that form. A calculation that requires the
garden's soil zone uses a different mark if the agreed garden form does not contain it.

Test that marked inputs accept the agreed form and that similar inputs with other meanings
carry their own mark or none. Cladogen copies extension keys through to the app. The app
knows which values it can supply and how to show them.

## Checking the inputs before each release

Compare the new contract with the last one. Cladogen
[doesn't do this for you](decisions/2026-12-26-advise-on-changed-inputs-without-a-method.md), and an installed app isn't told. An
input here is a parameter or, if the host makes the call, also a property of the request body.

| What changed                                                    | What a person confirms                    | If they can't                                                                      |
| --------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| An optional input is new, or its default or description changed | A request without it still means the same | Keep the old meaning as the default, or give the output a new label, scope or unit |
| A required input is new, or was optional                        | Every installed app already sends it      | Keep it optional                                                                   |
| A request body is now required                                  | Every installed app sends it itself       | Keep it optional                                                                   |

- **If an app doesn't send a required input,** Cladogen refuses its read. If the host makes the call, Cladogen doesn't check the
  inputs, and the call may fail at the service.
- **A request body that becomes required stops every app that lets Cladogen make the read.** Cladogen sends none, and
  [refuses it in every version of OpenAPI](decisions/2026-12-29-refuse-a-required-body-on-a-get.md).
- **State each default in `default`,** and not only in the description, so that a tool can find a change.
- **An existing tool can list the changes.** [oasdiff](https://github.com/oasdiff/oasdiff) 1.46.0 finds all of them with
  `oasdiff diff`. `oasdiff changelog` misses a default that only a description states. To stop a release, `diff`
  needs `--fail-on-diff` and `changelog` needs `--fail-on INFO`. Each then stops at every change it lists, not only at inputs.
- **A comparison can't show everything.** If a `default` such as `best_estimate` keeps its name and changes its
  method, the contract looks the same.

## Never relied on

The same ID at two publishers is not evidence that they mean the same thing. Each publisher's history is separate.

## What a session remembers

Nothing is saved. IDs, versions and learned labels protect reads only within one session, so a restarted app begins
again from current labels and [earlier labels](#earlier-labels) that the publisher lists.

- **The first meaning version seen is trusted.** A caller never states one. The session then refuses any other version
  of that element. A new session accepts whichever version is current.
- **An ID keeps the main label of the requirement that first read it.** A later requirement with another main label
  for the same element is refused as `invalid_publication`, although a new session would accept it. The runtime cannot
  tell a caller's new wording from a reused ID. If the meaning is the same, keep the main label and add the new wording
  as an alias.
- **Single values, the keys of lists and their other columns are remembered apart.** A value that moves from a list to a single
  field must keep its label, because its ID is not recognized there.

## Limits

No real publisher is known to meet this list. In December 2026, Cladogen could read nothing in the documents of
[five public APIs](research/2026-12-25-public-api-documents/README.md) as published, because they carry almost no labels and
no units in a form it reads. Nothing here shows what meeting the list would cost a publisher.
