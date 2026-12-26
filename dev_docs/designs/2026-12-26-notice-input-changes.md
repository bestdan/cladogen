---
created: 2026-12-26
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/59
---

# Notice new inputs and changed defaults

When a weather service adds an optional `basis` input that defaults to `forecast`, an installed app's unchanged request
can start to return a forecast, and nothing tells the app. This design adds one session method that compares a contract's inputs
with a list shipped in the app, and returns the ones that are new or changed. The app keeps showing its value. It can also show the
person "Basis: forecast" and let them choose `observed`, which it then sends. Cladogen can't tell whether a
change matters, so the method catches no wrong value by itself. The publisher's own release check would catch more, so it comes first.

## What is true today

These results come from running `main` at `dbd15e6` on changed copies of the weather contract.

| What the publisher does                                | `read`                                                         | `checkOutputs` and `readReply` |
| ------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------ |
| Adds an optional `basis`                               | Same request, and the value                                    | The value                      |
| Changes the default of an optional `round`             | Same request, and the value                                    | The value                      |
| Makes `basis` required                                 | `incompatible_definition`, which doesn't say which input it is | The value                      |
| Puts a `$ref` where an optional parameter's schema was | Same request, and the value                                    | The value                      |
| Puts a `$ref` where a parameter was                    | `invalid_publication`                                          | The value                      |

A running session and a new one give the same results. The host's own call would probably fail if it left out a required input,
but `checkOutputs` doesn't warn it first.

### How often it happens

A [script](../research/experiments/input-changes/count.mjs) compares the documents of GitHub, Stripe and Twilio from December 2024
with the newer ones [pinned here](../research/experiments/public-apis/documents.json). 848 GET operations are in both. The counts follow
references unless they say otherwise.

| Change to an optional input  | Inputs | What it did                                                                                                          |
| ---------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| Added                        | 86     | Reading each description, none says that a request without it now returns something else                             |
| `default` changed            | 1      | GitHub now says that a page of events holds 15, not 30                                                               |
| Only the description changed | 64     | One describes a changed result: Twilio now says that its list of conferences holds only those in progress by default |

- **New inputs are common and look harmless.** Refusing them would have stopped reads for nothing.
- **The change that mattered most was only in prose.** The new description of Twilio's `Status` says "Starting from September
  30th, 2026, the default is `in-progress`". It has no `default`, and `info.version` is `1.0.0` in both documents.
- **Most defaults aren't stated where a program can read them.** GitHub gives a `default` for 681 of its 1,096 optional GET
  inputs, and 576 of those are on a parameter that is a `$ref`. Stripe and Twilio give none for their 1,384.

These are three large public APIs, and one reader judged the descriptions. They show what can happen, not how often a small
publisher does it.

## What a host and a publisher can do now

None of this needs a build.

- **Send every value you rely on.** An input fills an optional parameter, so an app that sends `round=1` isn't affected when the
  default changes. This works today for an integer too, given as text, though the README promises only string parameters.
  It has two limits: the read is refused as `no_match` if the publisher removes `round`, and an app can't name an input that
  didn't exist when it was built.
- **Check at release.** The publisher compares the new contract with the last one. For each optional input that is new, or has another
  default or description, a person confirms that a request without it still means the same. This is the only
  check here that can stop a wrong value before anyone sees it, and it protects every installed app at once.
- **Compare the contracts in the host.** The host already has the document. For its own calls it also knows the `operationId`.
  For a `read` it can find the operation with `propose`, but only by label. A session that followed a renamed operation by its
  ID doesn't share what it learned.

## Proposal

### 1. Ask publishers to check their inputs at release

The [publisher contract](../publisher-contract.md) already forbids a default that changes a meaning. Add the release check above to it,
and ask publishers to state each default in `default`. Add "send every value you rely on" to the README.

### 2. Add a method that lists what changed

```ts
const { inputs, unseen } = client.newInputs('A', contract, wanted, known);
```

- **`wanted`** is what the host passes to `read` or to `readReply`.
- **`known`** is the `inputs` list from an earlier call. Without one, every input is new. The app's build calls the method once
  without `known`, and ships that `inputs` list as a JSON file.
- **`inputs`** holds each input that isn't in `known` exactly as it is now. For a `read`, it leaves out those that the request fills.
- **`unseen`** holds each part Cladogen can't look into. It is returned every time, even if it is in `known`, so an empty
  `inputs` never looks like a full check. An entry can be in both lists.

It sends nothing, teaches the session nothing and never changes what a read does. For the new `basis`, `inputs` is:

```json
[{
  "in": "query",
  "path": ["basis"],
  "label": "Basis",
  "required": false,
  "default": "forecast",
  "values": ["observed", "forecast"]
}]
```

An input counts as changed if its place, name, label, default or `required` differs. A new allowed value alone doesn't count,
because a request that leaves the input out isn't affected.

A throwaway prototype took about 70 lines and passed all 617 tests with none edited. The results below come from it.

### What an app does with it

A small app can do three useful things:

1. **Show it.** Beside the rainfall: "The weather service added a setting. Basis: forecast". The app doesn't
   understand those words, but the person reading them may.
2. **Offer the choice.** The person picks `observed` from `values`. The app saves that and adds an input labelled `Basis` to its
   request. Today's `read` then sends `basis=observed`, with no app update. If the publisher later removes or relabels `basis`, the
   read is refused as `no_match` and names that input. The app should then tell the person and ask again, because dropping the
   choice silently could bring the forecast back.
3. **Repair a refused read.** If `basis` became required, the read is refused and names no input. The method names it, and the
   same choice makes the read work again.

If the person dismisses the notice, the app adds the entry to its own copy of `known`. An app with nobody looking, such as
a background job, can only log it. If that is the only kind of app, this method isn't worth building.

### The weather example

The app shipped with a `known` list that holds `round`, with a default of 1.

| What happens                                   | The value         | `inputs`                                                         |
| ---------------------------------------------- | ----------------- | ---------------------------------------------------------------- |
| Nothing about the inputs changes               | Shown             | Empty                                                            |
| `basis` is added, and defaults to `forecast`   | Shown             | `basis`                                                          |
| `basis` is added, and defaults to `observed`   | Shown             | `basis`, though nothing is wrong                                 |
| The default of `round` becomes 0               | Shown             | `round`                                                          |
| The app restarts, or is opened after two years | As above          | As above, because `known` comes with the app and not the session |
| The person picked `observed`                   | Shown             | Empty, because the request now fills `basis`                     |
| `basis` becomes required, and nobody picked    | Refused, as today | `basis`, with `required: true`                                   |

### Calls that the host makes

Cladogen lists every input of the operation that `operationId` names: the parameters of the path and the operation, and the
properties of the `application/json` request body, including those of objects inside it. A property's `title` is its label, as
[#24](https://github.com/bestdan/cladogen/issues/24) suggests for a body that Cladogen would send.

**The host doesn't have to say what it sent.** Its `known` list already covers the inputs it fills and those it leaves out. The cost
is an unneeded notice when the default changes for an input it always sends. The host can ignore that one by name.

This doesn't depend on #24. If Cladogen later sends a body, it will know what it filled, and can leave that out as it does for a `read`.

### Contracts that say less

| The contract                                                      | What the method returns                                                                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Gives an input no label                                           | The entry with no `label`. The app can show its name from `path`, but can't offer the choice, because a `read` finds an input by its label |
| States no default                                                 | The entry with no `default`, so the app can say that there is a new setting but not its value                                              |
| States the default in a parameter's description                   | The entry, whenever the description changes, because a parameter's description is its label                                                |
| Has a `$ref` as an input's schema                                 | The entry in `unseen` every time, and in `inputs` if it is new or its name, label or `required` changed. It has no `default` or `values`   |
| Has a `$ref` as its body, or a body that isn't `application/json` | The body in `unseen`                                                                                                                       |
| Has a `$ref` in place of a parameter                              | For a `read`, the refusal it gets today. For the host's own call, an entry in `unseen`                                                     |
| Has a list, a map or an `anyOf` in a body                         | The entry in `unseen`                                                                                                                      |

Whatever [#57](https://github.com/bestdan/cladogen/issues/57) decides to follow moves from `unseen` to `inputs`. 47 of GitHub's 382
request bodies are a `$ref`, and 315 are written in place, so bodies are worth covering first.

## What it catches

It catches no wrong value by itself. It shows the person a change that may have caused one.

Offering the choice can also cause one. If the person picks `forecast`, Cladogen still returns the reply under the scope that the
contract states, `Observed`. So the app should show the choice beside the value.

| Change                                                                                             | Noticed                                |
| -------------------------------------------------------------------------------------------------- | -------------------------------------- |
| An input that is new, renamed or newly required                                                    | Yes                                    |
| A changed `default`                                                                                | Yes                                    |
| A changed default that only a parameter's description states, as at Twilio                         | Yes, as new wording                    |
| Any of these with the same contract version                                                        | Yes, if the host passes a new document |
| A `default` such as `best_estimate` that keeps its name and changes method                         | **No**                                 |
| A change behind a `$ref`, or in a list, a map or an `anyOf`                                        | **No**, but `unseen` says where        |
| A default stated only in a body property's description, the operation's description or a changelog | **No**                                 |
| An optional input that was removed, with its default                                               | **No**                                 |
| A service that changes what it does and not its contract                                           | **No**                                 |

It will also show harmless changes. On the three APIs, 51 of the 848 operations would have given at least one notice in about two
years. Twilio's change is one of them. The one changed `default`, at GitHub, isn't, because its parameter is a `$ref`. If #57 lets
Cladogen follow references, that one is noticed too, and 51 becomes 76.

## Decisions

### Build the method, and not only the advice

[The decision to leave out optional parameters](../decisions/2026-12-25-leave-out-optional-parameters.md) rejected two close ideas.

- **"The host knows no more than Cladogen about what a default means."** This still stands for the app's code, so nothing here
  lets code decide that a value is wrong. But the objection leaves out two things. The host knows what it was built with, so
  it can tell what is new. And the person using the app can read "Basis: forecast".
- **"A running app would stop where a restarted one carried on, and a changed default on an old parameter would still go
  unnoticed."** The first half still stands against comparing with the session's last read. A list shipped with the app gives the
  same answer before and after a restart. It holds the old defaults too, so it also answers the second half.

The rule itself stays: Cladogen still leaves the parameter out and returns the value.

- **Rejected: only give the advice.** This is the strongest alternative. It costs nothing, the release check prevents the wrong
  value, and no app has asked for the method yet. But an app that wants to offer the choice would then have to find the
  operation and read its inputs itself, beside a library that already does both. The north star says that Cladogen lists what a
  contract offers and the person chooses.
- **Rejected: wait for a method that lists everything a contract offers.** No issue covers that yet, and it answers another
  question. It would list fields to add, and this looks at a read that the app already has.

### Tell the host, and never refuse

A refusal would have hidden a value for each of the 86 added inputs, and probably every one was still right. A host that must be
strict can call the method first and withhold the value itself.

- **Rejected: an option that refuses.** It saves the host one `if`, and invites a choice that is nearly always wrong.

### Compare with a list that comes with the app

- **Rejected: remember the last contract in the session.** A restarted app would have nothing to compare with.
- **Rejected: save the list on the first run.** An app installed after the change would accept it without a word. An app
  can still do this if it has no build step.
- **It isn't a mapping file that someone maintains.** No one writes it. The build makes it again for each release, and its
  diff shows the developer what changed. A stale list only causes extra notices.

This doesn't depend on saving a session. No open issue covers that: [#15](https://github.com/bestdan/cladogen/issues/15) and
[#29](https://github.com/bestdan/cladogen/issues/29) are about published IDs.

### Return it from its own method

- **Rejected: put it in the result of `read`.** It would change what every caller gets, and a refused read has no result.
- **Rejected: return every input, and let the host compare.** Each host would write the same comparison.

The host calls it whenever it gets a new document. The [contract-update operation](https://github.com/bestdan/cladogen/issues/27)
would be a natural time.

### Count new wording as a change

Without this, the Twilio change goes unnoticed. It raises the operations with a notice from 30 to 51 of the 848.

- **Rejected: look for the word "default".** "Lists those in progress if you leave it out" says the same without it.

### Don't choose a value for the person

An agent might see `observed` in `values`, match it to the scope the app asked for, and send it.

- **Rejected.** Nothing in the contract says that the two words mean the same, so this would be a guess.

## What needs the maintainer's decision

1. **Is the method worth building?** It is, if an app will show the change to a person or offer them the choice. If not, only the
   advice in step 1 should go ahead.

The other choices above can still change cheaply before the method is built.

## Not decided here

- How references are followed, which #57 covers.
- Whether Cladogen sends a body, which #24 covers.
- Noticing an optional input that was removed.
- Changes to the outputs a contract offers.
- How an app words or places the notice.

## Graduation

1. **PR 1, documents only:** the release check and stated defaults in the publisher contract, and the advice in the README.
2. **PR 2:** `newInputs` for a `read`.
3. **PR 3:** `newInputs` for the host's own calls, with bodies.

- Decision records: tell the host about changed inputs and never refuse, which replaces the "Report the parameters left out"
  alternative in the decision above; compare with a list that comes with the app; count new wording as a change.
- Conventions: the [publisher contract](../publisher-contract.md) and the [README](../../README.md).
