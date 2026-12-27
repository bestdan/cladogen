---
created: 2026-12-25
status: accepted
convention: ../publisher-contract.md
---

# Leave out an optional parameter that the caller did not ask for

> [!NOTE]
> 2026-12-27: A `$ref` in place of a parameter or its schema is [followed](2026-12-27-read-a-shared-parameter-by-its-nearest-description.md).
> The rule below now covers only one that can't be.

## Context

A read was refused unless the caller filled every parameter that the operation listed. When a weather service added an
optional `round` parameter, every installed app stopped getting rainfall, although the same request still returned the same
value. A parameter that changed from required to optional stopped the read too, because an input could fill only a required one.

Leaving a parameter out takes the publisher's default. If the publisher adds `basis` and makes forecasts the default, the
same request returns something else, and nothing in the reply says so. Cladogen cannot tell the two cases apart.

## Decision

Cladogen leaves out an optional parameter that no input names, and the publisher promises that doing so
[keeps the meaning](../publisher-contract.md#always-required) of every output. A default that changes the meaning needs a new
label, scope or unit.

- **Optional** means that `required` is false or absent on a parameter in the query, a header or a cookie. A path parameter,
  a `required` that is not a boolean and an unknown place all count as required. A required parameter that no input
  fills refuses the read.
- **An input can fill an optional parameter.** Its label or ID still says what it means, and the value is always sent.
- **An optional parameter that an input names is never left out.** If it shares the input's label, or an ID that the session
  or a catalog ties to the input, the read is refused as `ambiguous_match`. Its place, type and format make no
  difference. As elsewhere, one known ID settles a tie with parameters that the session does not know.
- **A shared ID or query name refuses the read** as `invalid_publication`. One name in the query would fill both parameters.
- **A `$ref` in place of a parameter refuses the read.** What it hides could be required, or be what an input names. A
  `$ref` for only the schema of an optional parameter is skipped, because the label, ID and name can still be compared.

## Consequences

- Good, because adding an optional parameter, or making one optional, no longer stops an installed app.
- Good, because a header or cookie, or a list or object, no longer stops a read that does not need it.
- Good, because the publisher can fix each refusal, with a different label, a corrected contract or a parameter written in
  place.
- Bad, because a default that changes the meaning now returns a wrong value. The read used to be refused. Only the publisher
  can prevent this.
- Bad, because an optional parameter with an input's label but another type refuses the read in a new session, although only
  one of the two could carry the value.
- Bad, because an optional parameter with no label is left out, even if it means the same as an input.

## Revisit when

- A publisher changes a meaning through a default. Reading the parameter's `default`, or refusing one that appeared since the
  last read, might then be worth its cost.
- Publishers often give one label to parameters of different types.
- Cladogen resolves references.

## Confirmation

`tests/unmodelled.test.ts` covers each kind of parameter that is left out or refused. `tests/session.test.ts` checks the exact
request before and after each change, in a running session and a new one. `tests/reuse.test.ts` adds optional parameters to its
random publications. Nothing can check the publisher's promise.

## Alternatives

- **Keep refusing until the caller lists the parameter:** every addition would need an app update, although nothing the app uses
  has changed.
- **Refuse a parameter that appeared since the session's last read:** a running app would stop where a restarted one
  carried on, and a changed default on an old parameter would still go unnoticed.
- **Report the parameters left out, and let the host decide:** the host knows no more than Cladogen about what a default means.
- **Compare only parameters of the input's type and format:** it would refuse less, but the label says that both carry what the
  caller asked for. This is easy to relax later and hard to tighten.
