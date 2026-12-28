---
checks:
  - lost-checks
  - test-integrity
artifacts:
  - lost-checks
  - test-integrity
setup: pnpm install --frozen-lockfile
judge: just test-review "$TEST_REVIEW_RESULT" --base-branch "$TEST_REVIEW_BASE_BRANCH" --lost-checks "$TEST_REVIEW_FILES/lost-checks/lost-checks.json" --test-integrity "$TEST_REVIEW_FILES/test-integrity/test-integrity.json" --lost-checks-result "$TEST_REVIEW_CHECK_LOST_CHECKS"
wait_minutes: 30
review_minutes: 30
judge_minutes: 10
---

# Reviewing a change to the tests

This is a throwaway trial of these rules.

- **Hunt for lost checks.** Compare the old tests with the new ones. For each thing that an old test
  checked and no new test does, give a bug that an old test catches and every new test misses. A
  suspicion with no bug does not count.
- **Account for each old test that is gone or could not be compared,** by name.
- **Check each new or changed expected answer** against the README and the other documents of the
  old version, and quote the words. If no document settles it, say so.
- **Say whether the change drops a promise** that a document makes.

"Test review" in `dev_docs/verification.md` gives the form of the result, which is one JSON object
and nothing else. The saved files are `lost-checks.json` and `test-integrity.json`. A draft of the
result that is not JSON makes the command list the tests that need an entry.
