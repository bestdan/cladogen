---
created: 2026-12-26
status: proposed
tracks: https://github.com/bestdan/cladogen/issues/59
---

# Let publishers check new inputs and changed defaults

When a weather service adds an optional `basis` input that defaults to `forecast`, an installed app's unchanged request can start
to return a forecast, and nothing tells the app. This proposal builds nothing in Cladogen. It asks publishers to compare each new
contract with the last one before they release it, which an existing tool can do, and asks apps to send every value they rely on.
Only the publisher's check covers `basis`, because the app was built before that input existed. If a publisher skips the check,
the app still shows the forecast. A session method that tells the app is described below, for when an app needs one.

## What is true today

These results come from running `main` at `dbd15e6` on changed copies of the weather contract. `tests/session.test.ts` and
`tests/unmodelled.test.ts` already cover most of the `read` column.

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
with the newer ones [pinned here](../research/experiments/public-apis/documents.json). 848 GET operations are in both.

| Change to an optional input  | Inputs | What it did                                                                              |
| ---------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| Added                        | 86     | Reading each description, none says that a request without it now returns something else |
| `default` changed            | 1      | GitHub now says that a page of events holds 15, not 30                                   |
| Only the description changed | 64     | One describes a changed result, at Twilio                                                |

By operation, 54 of the 848 have a new input or `default`, and 76 have any of these changes. Counting only what is written in
place, which is all that Cladogen reads today, the figures are 30 and 51. The script prints all four for each API.

- **New inputs are common and look harmless.** Refusing them would have stopped reads for nothing.
- **The change that mattered most was only in prose.** Twilio's list of conferences has a `Status` input, and its new description
  says "Starting from September 30th, 2026, the default is `in-progress`". It has no `default`, and `info.version` is `1.0.0` in
  both documents.

These are three large public APIs, and one reader judged the descriptions. They show what can happen, not how often a small
publisher does it.

## Proposal

### 1. Publishers compare the contracts before each release

The [publisher contract](../publisher-contract.md) already forbids a default that changes a meaning. Add how to check it:

- **Compare the new contract with the last one.** For each optional input that is new, or has another default or description, a
  person confirms that a request without it still means the same. If it doesn't, the publisher keeps the old meaning as the
  default, or gives the output a new label, scope or unit.
- **Check each input that is now required.** One that is new or was optional makes Cladogen refuse the read in every installed app
  that doesn't send it. The publisher keeps it optional, or confirms that every app already sends it.
- **State each default in `default`**, and not only in the description, so that a tool can find a change.

A publisher doesn't need a new tool for this. [oasdiff](https://github.com/oasdiff/oasdiff) 1.46.0 found each of these in changed
copies of a small weather contract:

| Change                                   | `oasdiff changelog` | `oasdiff diff` |
| ---------------------------------------- | ------------------- | -------------- |
| A new optional parameter                 | Yes                 | Yes            |
| A parameter that is now required         | Yes                 | Yes            |
| A changed `default`, also behind `$ref`  | Yes                 | Yes            |
| A new body property, or its new default  | Yes                 | Yes            |
| A default that only a description states | **No**              | Yes            |

By default, `changelog` exits with 0 for all of these. `--fail-on INFO` makes a release check stop at them, and at every other
change it lists. On the public documents it found the same 86 new inputs and the same changed `default` as the script.

### 2. Apps send every value they rely on

Add this to the README. An input fills an optional parameter, so an app that sends `round=1` isn't affected when the default of
`round` changes. The same holds for a call that the host makes itself, in its parameters or its body.

- **It doesn't help with `basis`.** An app can't name an input that didn't exist when it was built.
- **It has a cost.** If the publisher removes `round`, the read is refused as `no_match`.
- **It works for an integer too**, given as text, though the README promises only string parameters. So the README's example
  should use a string.

### 3. The list of what a contract offers includes its inputs

The [north star](../direction.md#the-north-star) says that Cladogen lists what a contract offers and the person chooses. No issue
covers that list yet. When it is designed, it should include each operation's optional inputs, with their labels, defaults and
allowed values. An app could then show "Basis: forecast" and let the person pick `observed`. Today's `read` can already send that
choice.

## The weather example

| What happens                                 | What the app shows                     | What can catch it                                                                                            |
| -------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `basis` is added, and defaults to `observed` | The observed rainfall                  | Nothing is wrong                                                                                             |
| `basis` is added, and defaults to `forecast` | **The forecast, as observed rainfall** | Only the publisher's check                                                                                   |
| The default of `round` changes from 1 to 0   | Rainfall rounded in another way        | The publisher's check, or an app that sends `round`                                                          |
| `basis` becomes required                     | No value, because the read is refused  | The publisher's check. Afterwards, the publisher can make `basis` optional again, or the app needs an update |
| The app restarts after any of these          | The same as before                     | The same as before                                                                                           |

## What stays unnoticed

- **Any of these changes, if the publisher skips the check.** This is the main cost of building nothing. A wrong value gets
  through, and neither Cladogen nor the app can tell that it is wrong. A new contract version shows that something changed, but
  not what, and GitHub and Twilio each kept the same `info.version` in both documents.
- **A `default` such as `best_estimate` that keeps its name and changes its method.** No comparison of contracts shows it.
- **A service that changes what it does and not its contract.**

## Decisions

### Give advice, and don't build a method yet

The alternative is a method that compares the contract with a list of inputs that the app ships, and returns those that are new or
changed.

- **For the method:** it is the only option that could tell an installed app after a publisher slips. It uses what the contract
  already says, and the person could pick `observed` with no app update.
- **Against it:** it can't tell a harmless change from a harmful one. On the three APIs it would have reported a new or changed
  input on 51 of the 848 operations, and one of those describes a changed result. It would not have reported the one changed
  `default`, because that parameter is a `$ref`, which it can't look into. An app that nobody is looking at could only log a
  notice, and no app has asked for one.

The publisher knows whether a change is harmless, and can fix it before any app sees it. That suits the first users, who own both
the server and the app. The maintainer chose this on 2026-12-26.

**Revisit when** an app has a screen where someone would see the notice and act on it, or when the list of what a contract offers
is designed.

### Keep the rule that leaves the parameter out

[The decision to leave out optional parameters](../decisions/2026-12-25-leave-out-optional-parameters.md) stays as it is. It
rejected two ideas close to the method, and each objection still partly stands:

- **"The host knows no more than Cladogen about what a default means."** This holds for the app's code. It leaves out that the
  host knows which inputs it was built with, and that a person can read "Basis: forecast". So a notice could help a person, but no
  code could act on it safely.
- **"A running app would stop where a restarted one carried on, and a changed default on an old parameter would still go
  unnoticed."** This holds for a comparison with the session's last read. A list shipped with the app would answer both halves. It
  isn't what decided against the method.

### Never refuse a read because an input is new

A refusal would have hidden a value for each of the 86 added inputs, and probably every one was still right.

### Don't choose a value for the person

Something might see `observed` among the allowed values, match it to the scope that the app asked for, and send it. Nothing in the
contract says that the two words mean the same, so this would be a guess.

## If an app needs the method

A throwaway prototype took about 70 lines and passed all 617 tests with none edited. What it settled:

- **It is its own call.** `client.newInputs('A', contract, wanted, known)` never changes a read. `wanted` is what the host passes
  to `read` or `readReply`.
- **`known` ships with the app.** The build calls the method once without it and saves the result. A session has no memory
  after a restart, and a list saved on the first run would accept a change made before the app was installed.
- **New wording counts as a change.** Without that, Twilio's change goes unnoticed. It raises the operations with a notice from 30
  to 51.
- **It returns what it can't look into every time**, such as a `$ref`, a list or a body that isn't JSON. An empty result then
  never looks like a full check. These come back apart from the new and changed inputs, and 30, 51 and 76 don't count them. If
  [#57](https://github.com/bestdan/cladogen/issues/57) lets Cladogen follow references, 51 becomes 76.
- **An input with no label can be shown by its name, but not offered as a choice**, because a `read` finds an input by its label.
  One with no `default` can be shown as a new setting whose value isn't known.
- **It covers the host's own calls** by listing the operation's parameters and the properties of its body. The host doesn't have
  to say what it sent. So this doesn't depend on [#24](https://github.com/bestdan/cladogen/issues/24), where Cladogen would send
  the body.
- **The app shows the choice beside the value.** If the person picks `forecast`, Cladogen still returns the reply under the scope
  that the contract states, `Observed`.

It doesn't depend on published IDs ([#15](https://github.com/bestdan/cladogen/issues/15),
[#29](https://github.com/bestdan/cladogen/issues/29)) or on saving a session.

## What needs the maintainer's decision

Nothing is still open. Merging this agrees to the documents in steps 1 and 2. Building the method or the list needs its own
approval.

## Not decided here

- How the list of what a contract offers works.
- How references are followed, which #57 covers.
- Whether the refusal should name an input that became required.
- Changes to the outputs a contract offers.

## Graduation

One PR, documents only:

- Conventions: the comparison and stated defaults in the [publisher contract](../publisher-contract.md), and "send every value you
  rely on" in the [README](../../README.md).
- Decision record: give advice and don't build a method yet, with the reasons and what the prototype settled. It adds to the
  decision above and doesn't replace it.
