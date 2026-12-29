---
created: 2026-12-29
status: accepted
convention: ../publisher-contract.md
---

# Refuse a required request body on a GET, whatever the version of OpenAPI

## Context

Cladogen sends no request body. It used to skip the body of a GET, so it sent the request even when the contract required one.

OpenAPI 3.0 says that a `requestBody` on a GET
["SHALL be ignored by consumers"](https://spec.openapis.org/oas/v3.0.4.html#operation-object). From 3.1 on, it is
["permitted but does not have well-defined semantics"](https://spec.openapis.org/oas/v3.1.1.html#operation-object).
A publisher that writes `required: true` there still meant something by it.

## Decision

In every version, `read` refuses an operation whose request body is required, before it sends anything. It also refuses one
whose body or `required` is malformed, or whose body is a reference that can't be followed, because the body could be required.
A body that is optional, or doesn't say, is read without one. A call that the host makes is not refused.

## Consequences

- Good, because Cladogen never sends a request that the contract says is incomplete.
- Good, because only the operation with the body is refused, and its publisher can fix it in the contract.
- Bad, because a 3.0 publisher loses a read that the specification says should work.
- Bad, because a malformed body stops reads from a service that accepts a request without one.

## Revisit when

- Cladogen can send a request body ([issue 24](https://github.com/bestdan/cladogen/issues/24)).
- A publisher has a required body on a 3.0 GET that its service ignores, and can't correct the contract.

## Confirmation

`tests/request-body.test.ts` reads each refusal, including a required body in a 3.0 document.

## Alternatives

- **Ignore the body in 3.0, as it says:** the request could fail, or be answered with a default that means something else.
- **Refuse only a body that is certainly required:** treats "can't tell" as "not required".
- **Keep skipping request bodies:** ignores what the contract states.
