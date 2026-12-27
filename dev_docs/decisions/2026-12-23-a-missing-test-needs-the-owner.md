---
created: 2026-12-23
status: accepted
convention: ../verification.md
---

# A pull request that loses a test waits for the owner

> [!NOTE]
> 2026-12-27: For now every test change waits for the owner, not only one that loses a test. The note in
> [planted bugs](2026-12-23-judge-test-changes-by-planted-bugs.md) says why.

## Context

[Planted bugs](2026-12-23-judge-test-changes-by-planted-bugs.md) protect only the behaviour someone listed.
Deleting the only test of anything else would pass. Coverage would often pass too, because many tests run
the same code.

## Decision

The same CI check compares the names of the tests that passed on the base with those that pass on the pull
request, counting repeated names. It fails if any is missing. Each row of a table of cases has its own
name. The file a test lives in does not matter. When `src` changes, missing tests are listed and the check
does not fail on them.

A red check holds an automatic landing. When a removal is right, the owner merges by hand.

## Consequences

- Good, because no test disappears unseen, with no list to maintain.
- Good, because adding, editing and moving tests stay free.
- Bad, because renaming or merging tests also waits for the owner, even to fix a typo.

## Revisit when

- Renames hold up more pull requests than removals do.

## Confirmation

Nothing tests the check itself. Before it was adopted it was seen to fail on a deleted table row and a
renamed test.

## Alternatives

- **Allowing a removal when every planted bug is still noticed:** lets unlisted behaviour lose its only test.
- **Pairing a missing name with a similar new one:** cannot tell a rename from a replacement that checks less.
- **A label that skips the check:** an agent can add a label.
