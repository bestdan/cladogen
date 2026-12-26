---
created: 2026-12-26
status: accepted
convention: ../publisher-contract.md
---

# Give advice on new inputs and changed defaults, and don't build a method yet

## Context

[Cladogen leaves out an optional parameter that no input names](2026-12-25-leave-out-optional-parameters.md), so the reply uses
the publisher's default. If a weather service adds a `basis` input that defaults to `forecast`, an installed app shows a forecast
as observed rainfall, and nothing tells it. A method could compare the contract with a list of inputs that ships with the app,
and return those that are new or changed.

A [script](../research/experiments/input-changes/count.mjs) compared documents of GitHub, Stripe and Twilio from December 2024
with newer ones. Of the 848 GET operations in both, the method would have reported 51: 30 with a new input, and 21 where only a
description changed. One of those descriptions says that the result changes. The method would have missed the only changed
`default`, because that parameter is a `$ref`, which Cladogen doesn't follow. These are three large APIs, and one reader judged
the descriptions.

## Decision

Cladogen gives advice and builds nothing. Publishers
[compare the inputs before each release](../publisher-contract.md#checking-the-inputs-before-each-release), and apps
[send every value they rely on](../../README.md#send-every-value-you-rely-on). This adds to the decision to leave out optional
parameters, which stays as it is.

When the [list of what a contract offers](../direction.md#the-north-star) is designed, it should include each operation's optional
inputs, with their labels, defaults and allowed values. An app could then show "Basis: forecast" and let the person pick
`observed`, which `read` can already send.

## Consequences

- Good, because the publisher knows whether a change is harmless, and can fix it before any app sees it. The first users own
  both the server and the app.
- Good, because an existing tool can make the comparison.
- Bad, because a wrong value gets through if the publisher skips the check. For an input that is newer than the app, nothing
  else can catch it.
- Bad, because an app that sends a value is refused if the publisher removes that input.

## Revisit when

- An app has a screen where someone would see a notice about an input and act on it.
- The list of what a contract offers is designed.

A throwaway prototype settled how the method would work.
[The proposal](https://github.com/bestdan/cladogen/blob/a85949edd5c71f8cb027ce377ada8c1ce963cce9/dev_docs/designs/2026-12-26-notice-input-changes.md#if-an-app-needs-the-method)
has the details:

- It is a call of its own, and never changes a read. It also covers calls that the host makes.
- The list of known inputs ships with the app. One saved on the first run would accept a change made before the app was installed.
- A changed description counts as a change, because a new default may be stated only there.
- It returns what it can't look into, such as a `$ref`, apart from the changes. An empty result then never looks like a full check.

## Confirmation

Nothing. This adds no rule to the library, and no test can check that a publisher made the comparison.

## Alternatives

- **Build the method now:** it is the only option that could tell an installed app after a publisher slips. But it can't tell a
  harmless change from a harmful one, and no app has asked for it.
- **Refuse a read because an input is new:** those documents added 86 optional inputs. Refusing would have hidden the
  values of every operation that gained one, and probably every value was still right.
- **Choose a value for the person,** such as `observed` because the app asked for that scope: nothing in the contract says that the
  two words mean the same, so this would be a guess.
