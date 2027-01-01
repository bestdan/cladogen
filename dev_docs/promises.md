# What Cladogen promises

The owner asks to be consulted before any of these promises changes. A pull request that breaks one must change or remove its
entry here, and the owner then answers a question about it. [How that works](verification.md#promises-that-only-the-owner-can-drop).

Each entry is a promise under a short ID that never changes, and then the planted bugs that break it. Only the words of the entry
count as the promise. Everything else in the documents is a detail, which a pull request can change without asking.

## get-only

Cladogen only builds GET requests.

Planted bugs:

- a request with a query is sent as a POST

## permitted-providers

Cladogen never uses a provider that the caller hasn't permitted. If your app makes the call itself, your app chooses the
provider.

Planted bugs:

- permission is checked only when the read starts
- validation skips the provider permission

## same-measure

Cladogen never returns a different measure from the one that the caller asked for, even if the name looks right. The unit and scope
must match too. It takes the publisher's contract as true, so it can't detect a mistake there.

Planted bugs:

- an output with another scope is accepted
- a wrong unit is accepted

## follow-changes

When an API changes, Cladogen follows a field that moved or was renamed if the evidence shows that it is the same measure. If the
evidence doesn't show that, it refuses. The evidence is a matching unit and scope, with either a label that the caller accepts,
whether the field has it now or the publisher lists it as an earlier one, or an ID that this session has already learned. The field must still be one that Cladogen can read. Nothing learned is kept after a restart.

Planted bugs:

- a moved field is looked for only in its old place
- a known ID does not find a renamed field
- a listed label is ignored
- a current label wins a tie with an earlier one
- a list on a replaced title selects

## no-guessing

If two outputs fit equally well, Cladogen refuses instead of guessing.

Planted bugs:

- any tie takes the proposed candidate

## changed-meaning

If the contract says that the meaning of a known ID changed, Cladogen refuses.

Planted bugs:

- a changed meaning version is accepted

## separate-providers

Cladogen never trusts what it learned from one provider when it reads another.

Planted bugs:

- every provider shares one history

## expected-version

Cladogen only reads a reply with the contract version that the reply names. If the request was built from another version, Cladogen
downloads the contract at most once. It then reads the reply only if the contract it now holds has the version that the reply names, and
leads to exactly the same request.

Planted bugs:

- any reply that names a contract version is accepted
- a held reply that names no contract version is read
- a reply is read with a downloaded contract of another version
- a reply is read although the downloaded contract leads to another request

## learn-from-success

Cladogen learns only from replies that it read successfully.

Planted bugs:

- history is updated before the reply decodes
- a held reply teaches before it decodes

## whole-series

One bad row refuses the whole read, so Cladogen never leaves out a row unnoticed.

Planted bugs:

- a bad row is left out
- an absent row is skipped

## no-retry

Cladogen never retries by itself.

Planted bugs:

- a read with a stale reply is sent again
- a request that failed is sent again

## private-errors

Cladogen's refusals never include the caller's input values or the reply's contents. The provider's own error can hold either, so it is
only in `cause`.

Planted bugs:

- a refusal repeats the request that failed
- a refusal repeats a value from the reply
