---
created: 2026-12-29
status: accepted
convention: ../verification.md
---

# Ask the owner only about the promises in a short file

## Context

`test-review` listed every promise in any document that a pull request dropped. It stayed red until it found the owner's agreement in a
design on `main`, or in a comment, issue or review that the owner wrote on GitHub.

On pull requests 112, 113 and 114, that meant asking the owner about small details. There was no good way to answer, because the owner
did not want to post on GitHub to approve them.

## Decision

[`promises.md`](../promises.md) lists the few promises that the owner wants to be asked about, and names planted bugs that break each
one. A pull request that breaks one must change its entry. A script then prints a question for each entry that differs, and approving
the merge is the answer. For any other detail, the author updates the document and nobody is asked.

This replaces the search for the owner's agreement, and "When the owner is asked" in the
design `2026-12-26-check-tests-with-mutations`, deleted on graduation.

## Consequences

- Good, because the owner sees only questions about what they chose to protect.
- Good, because the job no longer waits for something that the owner has to write on GitHub.
- Good, because a test fails when a bug behind a promise is planted.
- Bad, because a detail that should have been a promise can go with only a note in the log.
- Bad, because CI can't show that the owner read a question. That rests on the agent that asks for approval.

## Revisit when

- A pull request drops a detail that the owner would have wanted to be asked about. Add it to the file first.
- The owner approves a merge without having seen a question that the job printed.

## Confirmation

`test-integrity` fails if a promise has no planted bug that exists, or if no test notices one. `scripts/test-review.test.mjs` tries the
ways to break a promise without changing its entry. Nothing checks that the question reached the owner.

## Alternatives

- **Keep looking for the owner's words on GitHub:** the owner rejected posting there.
- **Ask about every documented detail:** this is what sent small questions to the owner.
- **Let the reviewing agent say which entries changed:** it could miss one, and a script can't.
