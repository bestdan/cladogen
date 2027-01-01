---
created: 2027-01-01
status: accepted
convention: ../usage.md#decide-which-calculations-to-offer
---

# Leave the decision to offer a calculation with the app

## Context

A publisher can describe what a calculation takes. An app knows the values it holds, the values it
can ask a person for and the calls it is authorized to make.

## Decision

Cladogen lists the declared inputs. The app checks the required inputs and incomplete places against
what it can supply, and decides if it can offer the calculation.

## Consequences

An app can offer more calculations as it learns to ask for more kinds of value. The publisher and
Cladogen can use the same contract throughout.

## Revisit when

Several apps need the same policy for offering calculations and can express it without app-specific data.

## Alternatives

Cladogen could take the kinds that an app holds and return the operations that it can call. An app can do this in
a few lines from `required`, `partial` and its own list, and may have other reasons not to offer a calculation.

## Confirmation

The [input tests](../../tests/describe-inputs.test.ts) include a gardening app that can supply one garden
form but does not offer a calculation requiring a soil zone.
