# Cladogen

<img src="assets/banner.svg" alt="An evolutionary tree with a different shell at each tip. An orange path leads to the shell where a hermit crab lives." width="720">

Cladogen is an experimental framework for client-side adaptation to API changes.
Can a client still find the same observation after a field moves or a provider renames it?
For example, a weather app should keep showing observed rainfall when its location in the
response changes, and refuse a forecast even if the field name and units match.

A caller specifies permitted providers, an operation, inputs and scoped outputs, which are numbers, listed text or whole lists
of them.
A deterministic proposer selects references. The validator checks each reference before
constructing a GET and decoding the result.

The private workspace package exposes TypeScript source from [src](src/index.ts) with zero runtime
dependencies. The optional [Expo example](example/index.tsx) consumes it via a workspace link.
Only the example depends on React Native and Expo. There is no network client, write API or AI step.

See [project direction](dev_docs/direction.md) for the target behavior, the role of publisher
metadata and how to tell whether adaptation saves work.

## Why the name?

Cladogen comes from _cladogenesis_, the splitting of one evolutionary lineage into several. The
root is the Greek _klados_, "branch".

APIs evolve too. Each provider is a lineage, and each contract version is a descendant that may have
moved or renamed its fields. A client built for one ancestor has to adapt, and it faces a biologist's question:
are these two things related, or do they only look alike?

| In biology                                                        | In Cladogen                                                             |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **Homology.** A bat's wing and a human hand share an origin.      | Observed rainfall moves to a new path. It is still the same measure.    |
| **Convergence.** Bird and insect wings do one job, evolved apart. | A forecast has the same field name and unit. It is a different measure. |

Cladogen aims to follow the first and refuse the second. When the evidence cannot tell them apart, it
refuses the read. It relies on publishers never reusing an ID for another meaning. See
[what a publisher must provide](dev_docs/publisher-contract.md).

The mascot is a hermit crab. It outgrows one shell and moves into another, and it is still the same
crab. In the banner, each shell is a shape an API might take, and the crab is the reading you asked
for. The orange path is the evidence that leads to it. The [icon](assets/icon.svg) is the same crab,
with a C for its shell.

## Try it

Use Node 24, pnpm 11, just and dprint as listed in [mise.toml](mise.toml).

```sh
pnpm install --frozen-lockfile
just check
```

Run `pnpm start` for the optional example. Tap **Read observation** twice. The synthetic reading
changes from 13 to 14 mm and the binding hit count increases from zero to one. To check Metro
compatibility separately, `pnpm bundle` exports temporary example bundles under `example/dist`.
Neither command is part of library validation.

## How reads work

```ts
import { offline, session } from 'cladogen';
import { original } from './dev_docs/research/experiments/weather/client/installed';
import { requirement } from './dev_docs/research/experiments/weather/client/requirement';

const source = offline(() => original, () => ({ observed: { rain: 13 } }));
const client = session();
const { amount } = client.read('A', source, requirement);
```

- Each requested output names a `scope`, a condition the publisher declares, such as `Observed`. Use `scope: null` to ask
  for an output that declares none. Leaving `scope` out is refused as `invalid_request`. A condition that you choose, such
  as a station, is an input. Cladogen does not check that the publisher honored it. See [the rule](dev_docs/decisions/2026-12-25-read-outputs-that-declare-no-scope.md).
- Use a session per trust boundary. Each provider name identifies one trusted publisher. It must
  publish a new contract version with every contract change and name it in each reply. See
  [what a publisher must provide](dev_docs/publisher-contract.md).
- Each selection has its own cache entry, keyed on the full caller context except input values. One
  binding serves every station and interval, and each read validates and sends its own values.
- Entries grow with each distinct permission list, label, alias, context, scope, unit, list of values or output name.
  There is no persistence or size bound, so do not generate those per read. A session given a custom
  proposer also keys on input values, because the proposer may depend on them. Keep it short-lived.
- `validate()` reports how each output matched in `proof.outputs`, keyed by the caller’s output name.
  For example, one read can match observed rainfall by ID and a forecast by label.
- A successful decode teaches provider-local identities, meaning versions, scopes and approved
  labels. Revoking an alias removes its authority. An incompatible version can block a label match.
  One known ID settles a tie with unknown candidates. If several known IDs fit, the read is refused.
- Each read validates the assembled binding and requests fresh values. Cladogen discards a
  reply that names another contract version, or none. It then discovers the contract again and
  revalidates entries. The caller decides whether to try another read.
  Failed discovery leaves old entries unavailable. There is no automatic retry.
- A cooperating publisher may supply a local alias catalog. Pass `symbolic(requirement)` to the
  catalog, then pass its binding and facts to `validate` with the original requirement and
  provider-specific history. Only use trusted facts. See [catalog controls](tests/catalog.test.ts).
  It cannot find text or a series, and session reads never consult it.

The synchronous API accepts typed plain JSON in a narrow OpenAPI subset. It supports string
path and query parameters, JSON object paths, finite numbers, integers or a declared null, and
[text that lists its values](#read-text-that-lists-its-values). The rest of a document can stay in place: Cladogen
[skips it](dev_docs/publisher-contract.md#everything-else-in-the-document). A list is read
[as a whole](#read-a-whole-list), and it
[doesn't block](dev_docs/publisher-contract.md#a-list-with-the-label-of-a-single-value) a single value that has its label.
Cladogen [follows each `$ref`](dev_docs/publisher-contract.md#a-shared-definition) to a definition in the same document, in a reply, in
a parameter or in place of a path. If you use several files, combine them first.
Callers supply trusted contracts and adapters. Cladogen does not authenticate publishers.
See the [migration inventory](dev_docs/migration.md) for evidence and limits.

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
  [the publisher's check](dev_docs/publisher-contract.md#checking-the-inputs-before-each-release) can prevent that.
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

The publisher must [list the values too](dev_docs/publisher-contract.md#text-that-lists-its-values). Values are compared exactly.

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

If a station's [report can be null](dev_docs/publisher-contract.md#an-object-that-can-be-null), ask for the numbers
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

[What a publisher must do](dev_docs/publisher-contract.md#a-list-that-can-be-read) is listed separately.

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

## When a read fails

A refusal throws a `ReadError`. Branch on `code`, which is stable. Messages are for people and can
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

- A failure at stage `refresh` means a reply drifted and rediscovery then failed. The next read
  discovers again.
- Public fields contain only fixed text and names the caller chose. They omit input values, replies
  and publication prose. `cause` is the provider's own error and can contain any of them, so redact
  it before logging.
- Any other exception is a fault in the library, a custom proposer or a malformed requirement. It
  propagates unchanged and has no `dispatched` field. Compare `counts.dispatches` before and after
  the read to learn whether a request was attempted.
- `catalog` returns null when it has no usable evidence. That authorizes nothing.

### When something was removed

A publisher can [declare that it removed](dev_docs/publisher-contract.md#removing-something-on-purpose) an operation or an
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

Cladogen says what is gone, and you [decide what to do](dev_docs/decisions/2026-12-25-leave-the-response-to-a-removal-to-the-host.md).
Choose in advance for every output you ask for:

| Your choice          | When `removed` names that output                                                  |
| -------------------- | --------------------------------------------------------------------------------- |
| Hide it              | Read again without it, and leave the figure out                                   |
| Say so               | Read again without it, and show that the value is no longer available             |
| Use a known fallback | Read again asking for the fallback, which is a requirement of its own             |
| Close the feature    | If the feature means nothing without it, say that the service no longer offers it |

Do not tell people to update the app. An update may not exist, and may not be needed. To test your choices, add a notice for each
output in turn to a copy of the contract, and check that the app still works.
