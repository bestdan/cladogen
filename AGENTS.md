# Contributing

Follow agent-guidance for writing, testing and review. Start with the
[developer documentation](dev_docs/README.md) for project conventions and the research index.

Keep the runtime in `src` independent of Node, Expo, app code and fixtures. Keep reads
deterministic and GET-only. Put experiments in `dev_docs/research/experiments`
and independent expectations in `tests`. Never import external proof-of-concept code,
credentials or frozen execution tools.

Use pnpm with the committed lockfile. Run `just fmt`, then `just check` (locally `dli -- check`). After changing
`src` or `tests`, also run `just test-integrity`. A change to how documents or labels are read needs
two more checks by hand: [a longer search](dev_docs/verification.md#search-further) and
[real documents](dev_docs/verification.md#check-real-documents).
Keep proposals in `dev_docs/designs` and dated evidence in `dev_docs/research`. Record
limitations and distinguish exposed regression tests from independent evaluation.
