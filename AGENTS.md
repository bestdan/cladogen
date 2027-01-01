# Contributing

Follow agent-guidance for writing, testing and review. Start with the
[developer documentation](dev_docs/README.md) for project conventions and the research index.

Keep the runtime in `src` independent of Node, Expo, app code and fixtures. Keep reads
deterministic and GET-only. Put experiments in `dev_docs/research/experiments`
and independent expectations in `tests`. Never import external proof-of-concept code,
credentials or frozen execution tools.

Use pnpm with the committed lockfile. Run `just fmt`, then `just check` (locally `dli -- check`). CI runs
`test-integrity`, so you need not run it before a push. A change to how documents or labels are read needs
two more checks by hand: [a longer search](dev_docs/verification.md#search-further) and
[real documents](dev_docs/verification.md#check-real-documents).
**Before you ask the owner to merge a pull request,** read the log of its `test-review` job for the commit that you want to
merge. Put each question under "FOR THE OWNER" to them in your own message, word for word, and wait for an answer to each. A link
to the log is not enough, because [nothing else shows that they saw it](dev_docs/verification.md#promises-that-only-the-owner-can-drop).
If `test-review` is off or did not finish, ask about each entry of [the promises](dev_docs/promises.md) that the pull request changes.

While you build a design, stop at the second wrong value of the same kind and
[go back to the design](dev_docs/designs/README.md#when-the-build-breaks-a-promise).

Keep proposals in `dev_docs/designs` and dated evidence in `dev_docs/research`. Record
limitations and distinguish exposed regression tests from independent evaluation.
