# Contributing

Keep the runtime in src independent of Node, Expo, app code and test fixtures. Keep reads
deterministic and GET-only. Put synthetic examples under experiments and independent expectations
under tests. Never import external proof-of-concept code, credentials or frozen execution tools.

Use pnpm with the committed lockfile. Run `just fmt`, then `just check` (locally `dli -- check`).
Keep future designs and milestone proposals in docs. Record limitations and distinguish exposed
regression tests from independent evaluation.
