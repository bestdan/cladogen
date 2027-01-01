# Using Cladogen

The host's guide: how to ask for a value, what comes back, and what to do when a read is refused.
Read [why Cladogen exists and how it works](overview.md) first. What the other side must publish is in the
[publisher contract](publisher-contract.md).

- [Make a read](#make-a-read)
- [Send every value you rely on](#send-every-value-you-rely-on)
- [Read text that lists its values](#read-text-that-lists-its-values)
- [Read a whole list](#read-a-whole-list)
- [When the host makes the call](#when-the-host-makes-the-call)
- [List what a reply holds](#list-what-a-reply-holds)
- [List what a calculation needs](#list-what-a-calculation-needs)
- [When a read fails](#when-a-read-fails), including [when something was removed](#when-something-was-removed)

## Make a read

Run from the root of the repository, where the [weather fixtures](research/experiments/weather/) are:

```ts
import { offline, session } from 'cladogen';
import { original } from './dev_docs/research/experiments/weather/client/installed';
import { requirement } from './dev_docs/research/experiments/weather/client/requirement';

const source = offline(() => original, () => ({ observed: { rain: 13 } }));
const client = session();
const { amount } = client.read('A', source, requirement); // 13
```

`offline` is a stand-in for a service. A real host supplies its own [`Provider`](../src/session.ts), which has two synchronous
methods: `discover()` returns the parsed OpenAPI document, and `dispatch(request)` returns the reply's `body` and the
`contractVersion` that the reply names. Leave `body` out if the server declined the request or failed, because Cladogen doesn't see the
status. Cladogen has no network client.

### When the request is asynchronous

Use `readAsync` with an `AsyncProvider` when the host's transport returns promises. A synchronous `Provider` also works.

```ts
import { type AsyncProvider, session } from 'cladogen';

const source: AsyncProvider = {
  async discover() {
    const response = await fetch(base + '/openapi.json', { signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) throw new Error('contract: ' + response.status);
    return response.json();
  },
  async dispatch({ path, query }) {
    const url = base + path + '?' + new URLSearchParams(query);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (response.status !== 200) throw new Error('reply: ' + response.status);
    const contractVersion = response.headers.get('contract-version') ?? undefined;
    return { contractVersion, body: await response.json() };
  },
};

const client = session();
const { amount } = await client.readAsync('A', source, requirement);
```

The example takes the version from a header. The provider can get it [elsewhere in the reply](publisher-contract.md).
Every refusal from `readAsync` is a rejected promise.

Cladogen doesn't merge identical reads or limit how many requests run at once. Each read that sends one makes its own
`dispatch` call, so do either of those in `dispatch` if you need it.

**You must limit the time of `discover`,** as above. Cladogen has no timer. If a download never ends, every read that needs the contract
waits unless the app cancels the read. The [Expo example](../example/index.tsx) gives discovery its own ten-second
timer. Limit the time of `dispatch` too. A hung dispatch holds up only its own read.

Asynchronous reads that need the same provider's contract [share one download](decisions/2026-12-30-share-asynchronous-contract-downloads.md),
including its failure. The next read that needs it can try
again. A read that can use the held contract proceeds during a download. A synchronous `read` that needs discovery calls
its own provider immediately. If it installs a contract while an asynchronous download is pending, that download leaves
the synchronous installation in place. For one provider name, make sure each source talks to the same publisher.

Pass `{ signal }` as the fourth argument to stop waiting when the app no longer needs a read.

```ts
const screen = new AbortController();
const reading = client.readAsync('A', source, requirement, { signal: screen.signal });
// When the screen closes:
screen.abort();
```

The read rejects with the signal's own reason, even if the provider keeps running. A signal without a `reason` rejects the read
with `undefined`. Check `signal.aborted` before handling a failure, as in the Expo example. Cladogen ignores a reply that arrives
after cancellation. If other reads or an update still need a shared download, it continues for them. When the last waiter cancels,
the next read that needs the contract starts another download, and Cladogen ignores the dropped download's result. The provider
controls the lifetime of its network requests. The exported `CancelSignal` type describes the part of an `AbortSignal` that Cladogen uses.

**Don't give a read's signal to `discover`.** Other reads can be waiting for the same download, and they would fail with it. Give
`discover` only its own time limit.

When a reply arrives, the session checks its version and [selects again](decisions/2026-12-30-check-a-reply-on-delivery.md)
using its current contract and learned IDs. It reads
the reply if that selection leads to the exact request it sent. A newer contract can lead to the same request and a different
field. If a reply names the version used to send its request and the session has since replaced that version, Cladogen refuses
it as `stale_reply` without another download. A reply with no version, or with a version that matches neither the request nor the
held contract, makes new sends wait for discovery. Replies already in flight can still use the held contract until it is replaced.
A download shared only by reads can reinstall the held version even after a reply indicates a change. The read whose reply names
a different version then gets `stale_reply` before decoding the body.

Each read uses a snapshot of its requirement. The host can edit the object while the read waits. The read checks the live
`allowedProviders` before sending and when the reply arrives. Permission withdrawn before the send gives `permission_denied`,
or the selection's own refusal if that fails first.
Permission withdrawn by the time the reply arrives gives `stale_reply`. If that reply indicates an unknown version, an
authorized read must download the contract before sending again.

### Update a contract before a read

At startup, await `client.update('A', source)` to fetch the contract before the first read. For a background refresh, call the same
method from the host's scheduler and handle its rejection there. The method returns `{ changed, kept, dropped }`, where the counts
refer to cached bindings. The first installation counts as a change. An unchanged version keeps the held document and skips binding
checks. A changed version rechecks each binding, so a later read can propose any that were dropped.

The same provider you pass to `read` or `readAsync` works with `update`. You can also give `update` a source with only
`discover(knownVersion)`. It receives the held `info.version`, or `undefined` on the first download. Return the parsed document
or return `'unchanged'` if the publisher confirms the held version, for example through a conditional GET with a validator the host
associates with that version. Either result can be a promise. A download that a read starts gives no version and needs the document,
so it refuses `'unchanged'` as `invalid_publication`. A `readAsync` that joins an update's download can use that answer.

An update sends no read request and learns no IDs, labels, or scopes. It shares an in-flight download with asynchronous reads that
need the contract. Reads with a usable contract can proceed while it runs. A failed update rejects with a `provider_failed`
`ReadError` at stage `discover`, with the reason in `cause`. A usable contract stays usable, even if a read started the download.
Reads waiting on the download still receive its failure at their own stage.

An update succeeds only if the session has a usable contract when it finishes. A later reply can still show that the contract is out
of date. If a reply makes the contract unusable during a shared download with an update, returning `'unchanged'` or a document that
names the held version leaves it unusable. If it is still unusable when the update finishes, the update fails and the next read that
needs the contract discovers again.

Each read still checks its reply against the contract. Everything the session holds is in memory, so a new session starts empty.

### What you ask for

- **Each requested output names a `scope`,** a condition the publisher declares, such as `Observed`. Use `scope: null` to ask
  for an output that declares none. Leaving `scope` out is refused as `invalid_request`.
- **A condition that you choose, such as a station, is an input.** Cladogen does not check that the publisher honored it. See
  [the rule](decisions/2026-12-25-read-outputs-that-declare-no-scope.md).
- **You supply trusted contracts and adapters.** Cladogen does not authenticate publishers.
- **`validate()` reports how each output matched** in `proof.outputs`, keyed by your name for the output. For example, one read can
  match observed rainfall by ID and a forecast by label. The basis is `label`, `earlier` for a
  [listed earlier label](publisher-contract.md#earlier-labels), `id`, or `catalog`.

### What can be read

The read methods accept plain JSON in a narrow OpenAPI subset:

- **Inputs:** string path and query parameters.
- **Outputs:** finite numbers, integers or a declared null, [text that lists its values](#read-text-that-lists-its-values), and
  [whole lists](#read-a-whole-list) of either, inside JSON objects. A list
  [doesn't block](publisher-contract.md#a-list-with-the-label-of-a-single-value) a single value that has its label.
- **References:** Cladogen [follows each `$ref`](publisher-contract.md#a-shared-definition) to a definition in the same document,
  in a reply, in a parameter or in place of a path. If you use several files, combine them first.
- **The rest of a document can stay in place.** Cladogen [skips it](publisher-contract.md#everything-else-in-the-document).

### What a session remembers

- **Use a session per trust boundary.** Each provider name identifies one trusted publisher. It must publish a new contract version
  with every contract change and name it in each reply. See [what a publisher must provide](publisher-contract.md).
- **A successful decode teaches** provider-local identities, meaning versions, scopes and approved labels. Revoking an alias removes
  its authority. An incompatible version can block a label match. One known ID settles a tie with unknown candidates. If several
  known IDs fit, the read is refused.
- **Each selection has its own cache entry,** keyed on the full caller context except input values. One binding serves every station
  and interval, and each read validates and sends its own values.
- **Entries grow** with each distinct permission list, label, alias, context, scope, unit, list of values or output name. There is no
  persistence or size bound, so do not generate those per read. A session given a custom proposer also keys on input values,
  because the proposer may depend on them. Keep it short-lived.

### When the contract changes

Each read validates the assembled binding and requests fresh values. When `read` gets a reply that names another contract version,
or none, it discovers the contract again, once, and revalidates entries. It then [reads that reply](decisions/2026-12-30-read-a-reply-after-the-contract-changed.md)
only if all of these are true:

- The reply and the new contract name the same version.
- The new contract leads to exactly the same request, input values included.
- Every output that you asked for still matches. One that moved is read from its new place.
- The reply has a body.

Otherwise it discards the reply and refuses the read as `stale_reply`. The caller decides whether to try another read. Failed
discovery leaves old entries unavailable. There is no automatic retry.

[`readAsync`](#when-the-request-is-asynchronous) can also use a matching contract that another read installed while it waited.

### Use a publisher's alias catalog

A cooperating publisher may supply a local alias catalog. Pass `symbolic(requirement)` to the catalog, then pass its binding and facts
to `validate` with the original requirement and provider-specific history. Only use trusted facts. See
[catalog controls](../tests/catalog.test.ts). It cannot find text or a series, and session reads never consult it.

## Send every value you rely on

A publisher can change the default of an input that you leave out. Your unchanged request then returns something else, and
Cladogen doesn't tell you. If your app relies on how amounts are rounded, send that, even though the parameter is optional:

```ts
const wanted = {
  ...requirement,
  inputs: {
    ...requirement.inputs,
    rounding: { label: 'Rounding', type: 'string', value: 'nearest' },
  },
};
```

- **This can't cover an input that didn't exist when your app was built.** If the service adds a `basis` input that defaults to
  `forecast`, your app shows the forecast as observed rainfall. Only
  [the publisher's check](publisher-contract.md#checking-the-inputs-before-each-release) can prevent that.
- **It has a cost.** If the publisher removes the parameter, the read is refused as `no_match`.
- **It applies to [a call you make yourself](#when-the-host-makes-the-call) too,** in its parameters or its body.

## Read text that lists its values

Some values are words, such as whether an amount of rain was corrected for wind. List the ones your app can handle, in
`values`, where a number has a `unit`:

```ts
const wanted = {
  ...requirement,
  outputs: [
    {
      name: 'amount',
      label: 'Precipitation amount',
      scope: 'Observed',
      type: 'number',
      unit: 'mm',
    },
    {
      name: 'correction',
      label: 'Precipitation correction',
      scope: 'Observed',
      type: 'string',
      values: ['as_measured'],
    },
  ],
};
const { amount, correction } = client.read('A', source, wanted); // 13 and 'as_measured'
```

The publisher must [list the values too](publisher-contract.md#text-that-lists-its-values). Values are compared exactly.

| Situation                                                       | Result                                     |
| --------------------------------------------------------------- | ------------------------------------------ |
| The reply holds a value on both lists                           | The value                                  |
| The publisher lists none of your values, or has no usable list  | `incompatible_definition`, before the call |
| Two text fields have the label and scope, whatever they list    | `ambiguous_match`, before the call         |
| The reply holds a value that only the publisher lists           | `incompatible_definition`, after the reply |
| The reply holds a value the publisher does not list, or no text | `invalid_reply`                            |

- **Each refusal covers the whole read,** so an amount is never shown without the word that qualifies it. If you ask for the
  amount alone, nothing checks the word.
- **Nothing links the two outputs.** Cladogen finds each by its own label, and cannot tell that the word describes another
  amount.
- **A read that asks for any text returns `number | string | null` for each output,** so check which you have. One that asks
  only for numbers keeps its type. The type for a request with text is `MixedRequirement`, or `HeldMixedRequirement` if you
  make the call.
- **A custom proposer is asked for text too.** Such an output has `values` and no `unit`. The types of `propose` and of a
  custom proposer name only numbers, so that existing proposers still compile. To call `propose` yourself for text, cast the
  request to `Requirement`.

## Read a whole list

A chart needs every row of a list, such as the rain in each month:

```json
{ "median": [{ "month": 1, "amount": 13 }, { "month": 2, "amount": 20 }] }
```

Ask for a series. Name the columns that you want, and in `key` the one that tells the rows apart:

```ts
const wanted = {
  ...requirement,
  operation: 'Rainfall by month',
  outputs: [{
    name: 'median',
    key: 'month',
    columns: [
      { name: 'month', label: 'Month', scope: null, type: 'number', unit: 'months' },
      { name: 'rain', label: 'Rainfall (median)', scope: null, type: 'number', unit: 'mm' },
    ],
  }],
};
const { median } = client.read('A', source, wanted);
// [{ month: 1, rain: 13 }, { month: 2, rain: 20 }]
```

If you [make the call yourself](#when-the-host-makes-the-call), pass the same `outputs` to `checkOutputs` and `readReply`. They
give the same rows, or the same refusal. If several outputs are at fault, the refusal can name another one of them.

A column is asked for like any other output, as a number or as listed text. The values in a row always come from one row of
the reply.

If a station's [report can be null](publisher-contract.md#an-object-that-can-be-null), ask for the numbers
inside it by their usual labels and units. For a station that sends `"report": null`, you still get the row and its station
number. Only the columns from that report come back null. Leaving out `report` refuses the read.

| The reply holds                                                                                | Result                                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Rows in any order, or with a month missing                                                     | The rows, as they are                            |
| An empty list                                                                                  | `[]`                                             |
| Two rows with one key, or a row whose key is null                                              | `invalid_reply`                                  |
| A row with a column missing or of the wrong type, or something that is not a list in its place | `invalid_reply`                                  |
| A word that the publisher lists and you do not                                                 | `incompatible_definition`, as for a single value |

- **One bad row refuses the read,** because a chart with a row missing looks complete. Ask again without that series, or, if you
  made the call, read the same reply again without it. `target` names the series, and `target.column` the column if there is one
  to blame.
- **Join two series by the key, never by position.** Row 5 of one list can be another month than row 5 of the other. If the order
  matters, sort by the key.
- **Look for gaps yourself.** Cladogen doesn't know which months to expect.
- **`key: null` accepts rows that nothing tells apart,** such as amounts that you only add up. Leaving `key` out is
  `invalid_request`.
- **Each column except the key must match in one list only.** The key is looked for in that list, so every list can call its key
  "Month". If two lists have the same labels, tell them apart by name, with `contexts: { Typical: ['median'] }` and the scope
  `Typical` on each column.
- **Ask for each list once,** with all the columns that you want. To read another list too, add another output.
- **A request for a series has its own type:** `SeriesRequirement`, or `HeldSeriesRequirement` if you make the call. Each output
  of its result can then be `Row[]`, so check which you have. The types of other requests stay as they are.
- **`validate()` reports how each column matched,** such as `{ median: { month: 'label', rain: 'id' } }` in `proof.outputs`.
- **A custom proposer is asked for a series too.** It answers with the path of the list, and the path of each column from the row:
  `{ name: 'median', list: ['median'], columns: [{ name: 'rain', scope: null, path: ['amount'] }, …] }`. Each column that was
  asked for must be there once, and nothing else. Any other answer is `invalid_proposal`. The type is `SeriesBinding`.

[What a publisher must do](publisher-contract.md#a-list-that-can-be-read) is listed separately.

## When the host makes the call

Some hosts have to make the call themselves, for example because it is a POST. They can still use Cladogen to find the
values in the reply:

```ts
const wanted = {
  operationId: 'estimateRain',
  outputs: [{
    name: 'amount',
    label: 'Precipitation amount',
    scope: null,
    type: 'number',
    unit: 'mm',
  }],
};
client.checkOutputs('A', contract, wanted); // Optional. Throws if this contract cannot supply the outputs.
const response = await estimate(station); // The host's own call.
const { amount } = client.readReply('A', contract, wanted, {
  contractVersion: response.contractVersion,
  body: response.body,
});
```

`contract` is the publisher's whole OpenAPI document, already parsed. `'A'` is the provider's name, which must be the
document's `info.title`. The operation can use any method, and its inputs can take any form.

- **The outputs get the same checks as in a read,** and what they teach is shared with the session's reads. Making the check
  before the call teaches nothing, and `readReply` checks again.
- **The reply must name its contract version.** If it names another one, or none, the refusal is `stale_reply`. For another
  one, get the document for that version, and read the same reply with it. If the response names none anywhere, its reply
  cannot be read. Never pass the version of the document you hold instead, because that turns the check off.
- **A refusal never means that you should call again.** You can read one reply any number of times. If a refusal names one
  output, read the same reply without it. That includes an output that [was removed](#when-something-was-removed) while the
  call ran.
- **[Listed text](#read-text-that-lists-its-values) works the same way.** Add an output with `type: 'string'` and `values`.
- **So does [a whole list](#read-a-whole-list).**
- **You are responsible for the call.** Cladogen does not see the inputs. It cannot tell whether you sent the right ones,
  or called the operation that `operationId` names. It does refuse an operation whose meaning version changed.
- **A required request body is not refused here.** Cladogen sends none, so `read` refuses such an operation as
  `incompatible_definition`. A call you make can send one.
- **Only a `200` JSON reply can be read.** Do not pass the body of any other. An operation that
  declares its outputs only under another status, such as `201`, is refused.
- A custom proposer given to `session` is not used here.

## List what a reply holds

Call `describeReply(contract, operationId)` on the publisher's parsed OpenAPI document. It works
with any operation method and uses the `200` JSON schema. It needs no session, sends nothing and learns
nothing. It throws the `ReadError` that `checkOutputs` would if there is no such operation, two have the
ID, the publisher removed it or it has no JSON reply. It also throws if a reference on the way to the
schema cannot be followed. If the schema itself is such a reference, the result is one `unknown` entry.

```ts
const { entries, complete } = describeReply(contract, 'getStationReport');
const choices = entries.filter(entry => entry.canRead);
```

The entries are in breadth-first document order. A reply and each list's items have an empty
`path`. For a field inside a list, `lists` gives the path to each enclosing list in order,
starting from the reply. Each later path starts from the preceding list's row, and `path`
starts from the innermost row. A `nullable` flag describes that value or an object along
`path`. Lists and rows carry their own nullability on their own entries. The type decides, so
OpenAPI 3.0's own `nullable` keyword [counts for nothing](publisher-contract.md#always-required), as in a read.

A field can carry a `label`, `description`, `scope`, `unit`, `format`, and the `values`
of listed text. Each is the nearest one stated, and is absent if there is none. The exceptions are the
unit, which is also absent if several are stated, and the scope. A number, an integer or text that lists its values has
`scope: null` if it states no scope, and no `scope` if its scopes disagree. An entry does not say whether the field can be missing from a
reply. `values` holds the text that `enum` and `const` leave, even if [a read refuses](publisher-contract.md#always-required) how they are written. If
they leave none, `values` is absent and `complete` is false. Objects and lists have entries too. Their labels can name groups in an app, but cannot be used to ask for a value.
Every entry has an `extra` object with the publisher's [extension keys](publisher-contract.md#reply-extension-keys).

`canRead` says whether [`checkOutputs`](#when-the-host-makes-the-call) in a fresh session would
select this very place, using a request for this field alone with its label, scope and unit or
values, and no contexts. Use `type: 'number'` for integers and a series with `key: null` and one
column for a field in a list. Fields inside two or more lists have `canRead: false`. Objects and
lists omit the flag. Check the resulting choices together when building a multi-output request,
and use the normal reply checks before displaying a read. A session that has learned from
earlier reads can reach a different result.

When `complete` is false, the list leaves something out. An `unknown` entry marks a place that is not opened:

- a definition inside itself, or a reference that cannot be followed
- a map, or an object whose `properties` is missing or empty, unless `additionalProperties` is false
- a schema with only a combination, such as `allOf`, `oneOf`, `if` or an `anyOf` of more than one schema besides null
- more than one type besides null
- the items of a list that uses `prefixItems`, because its first items can have another shape
- anything else that says too little, such as an empty schema

A schema that states its own type or fields beside a combination or a map is listed by what it states. The rest is left
out, so `complete` is false. The same goes for the items of a schema that has fields and `items` or `prefixItems` but no `type`. `complete` covers what the contract declares. A reply can still hold a field that the contract does not mention,
unless `additionalProperties` is false.

The walk visits at most 10,000 places. Cladogen still compares the whole reply for ties and broken
references when it checks whether a field can be read. The call is synchronous, and that comparison is made once for each
different request, so the time grows with the square of the number of fields that have their own label. On a desktop,
[1,000 such fields took 0.45 s and 3,000 took 3.5 s](research/2026-12-30-reply-inventory-size.md#many-different-labels). Keep the result for each
contract version if a reply has that many.

Save a choice by its request (label, scope, type, and unit or values) and look it up again when
the contract version changes. Paths apply to a single version. If an app follows a path itself
for display, it must check the value's type and the reply's contract version itself.

## List what a calculation needs

Call `describeInputs(contract, operationId)` with the publisher's parsed OpenAPI document. It
works with any operation method and can list an operation that has no JSON reply. The call returns
`{ entries, complete }`, sends nothing and needs no session. The host makes the request.

```ts
const { entries, complete } = describeInputs(contract, 'estimateWatering');
```

The roots are the path's parameters in document order, the operation's additional parameters in
document order, then its body. An operation parameter replaces a path-level parameter with the
same name and location in that position. Descendants follow in breadth-first document order.
`in` is `path`, `query`, `header`, `cookie` or `body`. A parameter's `path` starts with its
name. The body starts at an empty `path`. For list items, `lists` and `path` work as in
[the reply list](#list-what-a-reply-holds).

- `required` is relative to the enclosing object. For example, a required day inside an optional
  schedule must be sent if the schedule is sent. List items omit `required`.
- `type` and `format` give the shape the walk can describe. `nullable` applies to that entry's
  value. An object with no declared fields still has type `object`.
- `label`, `description`, `unit` and each extension in `extra` take the nearest declaration.
  For parameters, the parameter comes before its schema. For the body, the request body comes
  before its `application/json` media entry, then its schema.
- `values` gives the values declared by `enum` or `const`, and `default` can be null. `limits`
  gives stated numeric, string and list limits in their OpenAPI form. Conflicting declarations
  leave the affected value, default or limit out and make the entry `partial`. So does a limit of the wrong type,
  such as a number for `pattern`. An `enum` that allows nothing makes the entry `partial` too.

`complete` is false if any entry is `partial`. A `partial` entry means the list leaves
something out at that place. The [reply walk's rules](#list-what-a-reply-holds) also apply here.
An object with no declared fields is partial unless it closes itself with `additionalProperties: false`.
Rules that link inputs, such as `dependentRequired`, `discriminator` or a required field without a property definition,
are also partial. `describeInputs` cannot detect a rule stated only in a description, such as
"give one of these two". A non-scalar parameter or one with `style`, `explode`, `allowReserved` or
`content` leaves its serialization out. The walk keeps every root when it reaches 10,000 places
and marks the entries whose children it leaves out. Request-body properties marked `readOnly` and
headers named `Accept`, `Content-Type` or `Authorization` in any letter case are omitted. OpenAPI 3.0 ignores whatever
is beside a `$ref`, so there a `readOnly` beside one omits nothing, and a limit beside one makes the entry `partial`.

Missing, duplicate or removed operations produce the same `ReadError` as `describeReply`.
An unresolved parameter or request-body reference also causes a refusal. So does one list that declares the same parameter twice. A required body
without `application/json` is refused. An optional body without it has one `unknown`, `partial`
entry. An operation with no inputs gives an empty, complete list.

### Decide which calculations to offer

- Fill an input only if the app knows its [publisher mark](publisher-contract.md#describing-inputs-for-a-host)
  and the type and format fit. For example, a gardening app can use a garden it already holds
  for a `garden` mark and today's date for a `calculation-day` mark. A planting date that happens
  to use the same format needs its own value.
- Ask when two inputs have the same kind and let the person see which values were filled in.
- Leave an unchosen optional input out unless the app relies on its value. A published default
  says what the service should use, but doesn't guarantee it.
- Offer the calculation only if the app can supply every required input. A partial body value
  is safe to supply whole if its mark promises the agreed form. The app can skip checking the
  entries inside that value. For partial parameters it also needs to know how to serialize
  them. Any other partial entry the app would send, including an object around a field it sends,
  can hide a required input. The contents of an optional input it leaves out do not matter.

## When a read fails

A refusal is a `ReadError`. `read` throws it and `readAsync` rejects with it. Branch on `code`, which is stable. Messages are for people and can
change. `stage` says where the read stopped, `target` names the affected operation, input role,
output or column, `dispatched` says whether Cladogen attempted a request, and `action` describes the remedy. For
[a call the host made](#when-the-host-makes-the-call), `dispatched` is always false. It does not mean that nothing was called.

| `code`                    | What the host does                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `permission_denied`       | Obtain explicit authorization for the provider                                                                                                                                                       |
| `invalid_request`         | Correct the caller's requirement                                                                                                                                                                     |
| `invalid_publication`     | Report the contract to its publisher                                                                                                                                                                 |
| `removed`                 | [Do without it, or use a fallback](#when-something-was-removed). `target` names the operation or the output                                                                                          |
| `no_match`                | Supply missing evidence, such as an accepted label                                                                                                                                                   |
| `ambiguous_match`         | Supply evidence that selects one candidate                                                                                                                                                           |
| `incompatible_definition` | Require a definition with a compatible scope, unit, format, list of values and meaning version. At stage `decode` or `reply`, the reply holds a word you did not list: accept it, or read without it |
| `invalid_proposal`        | Discard the binding and correct whatever proposed it                                                                                                                                                 |
| `stale_binding`           | Rebuild the binding, and any catalog facts, against the current contract version                                                                                                                     |
| `stale_reply`             | Read again if the value is still wanted. If the host called, read the same reply with the contract version it names                                                                                  |
| `invalid_reply`           | Show no value and investigate the provider's response                                                                                                                                                |
| `provider_failed`         | Apply the host's own retry policy. `cause` holds the provider's error                                                                                                                                |

- A failure at stage `refresh` means that a reply carried an unexpected version or omitted it, and rediscovery failed. The next read
  that needs the contract discovers again.
- Public fields contain only fixed text and names the caller chose. They omit input values, replies
  and publication prose. `cause` is the provider's own error and can contain any of them, so redact
  it before logging.
- Any other exception is a fault in the library, a custom proposer or a malformed requirement. It
  propagates unchanged and has no `dispatched` field. To learn whether `read` attempted a request, compare
  `counts.dispatches` before and after it. That doesn't work for `readAsync`, because other reads can add to the count while it waits.
  Note the request in the `dispatch` that you pass for that read instead.
- `catalog` returns null when it has no usable evidence. That authorizes nothing.

### When something was removed

A publisher can [declare that it removed](publisher-contract.md#removing-something-on-purpose) an operation or an
output. A read that asks for it is refused as `removed`, before any request is sent. `checkOutputs` reports it before the
host's own call.

```ts
try {
  return client.read('A', source, wanted);
} catch (error) {
  if (!(error instanceof ReadError) || error.code !== 'removed') throw error;
  // { kind: 'operation' }, or { kind: 'output', name: 'wind' } with the name you gave the output.
  return withoutRemoved(error.target);
}
```

- **If `target` is an output,** ask again without it. Each refusal names one, so repeat until the read succeeds or nothing is
  left. The request must change: repeating the same one is refused again, and downloads the contract each time.
- **If `target` is the operation,** every output of that read is gone. There is nothing to ask again.
- **Do not ask again for what was removed until the next session.**

Cladogen says what is gone, and you [decide what to do](decisions/2026-12-25-leave-the-response-to-a-removal-to-the-host.md).
Choose in advance for every output you ask for:

| Your choice          | When `removed` names that output                                                  |
| -------------------- | --------------------------------------------------------------------------------- |
| Hide it              | Read again without it, and leave the figure out                                   |
| Say so               | Read again without it, and show that the value is no longer available             |
| Use a known fallback | Read again asking for the fallback, which is a requirement of its own             |
| Close the feature    | If the feature means nothing without it, say that the service no longer offers it |

Do not tell people to update the app. An update may not exist, and may not be needed. To test your choices, add a notice for each
output in turn to a copy of the contract, and check that the app still works.
