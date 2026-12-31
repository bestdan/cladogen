---
checks:
  - lost-checks
  - test-integrity
artifacts:
  - lost-checks
  - test-integrity
setup: pnpm install --frozen-lockfile
# The script comes from the base branch, so that a pull request cannot change its own judge. That copy has no packages of its own.
judge: ln -sfn "$PWD/node_modules" "$TEST_REVIEW_BASE/node_modules" && node "$TEST_REVIEW_BASE/scripts/test-review.mjs" "$TEST_REVIEW_RESULT" --base-branch "$TEST_REVIEW_BASE_BRANCH" --lost-checks "$TEST_REVIEW_FILES/lost-checks/lost-checks.json" --lost-checks-result "$TEST_REVIEW_CHECK_LOST_CHECKS" --test-integrity "$TEST_REVIEW_FILES/test-integrity/test-integrity.json" --test-integrity-result "$TEST_REVIEW_CHECK_TEST_INTEGRITY"
wait_minutes: 30
review_minutes: 30
judge_minutes: 10
---

# Reviewing a change to the tests

Find what the old tests would have noticed and the new ones would not. Nobody else reads this change to the tests, so what
you miss is lost.

"Test review" in `dev_docs/verification.md` of the old version defines the result, which is one JSON object and nothing else.
Read that section first. The saved files are `lost-checks.json` and `test-integrity.json`.

## What to hunt for

`lost-checks` has already tried many small bugs in `src`. Look for what those cannot show:

- An assertion that is gone, or that accepts more than it did: a value that became a type, an error whose code, `stage`,
  `target` or `cause` is no longer checked, or a list that is checked only by its length.
- A case that is gone from a table, or an input that became easier.
- Shared code or data in `tests` that now hides a mistake, such as an expected answer worked out by the code under test.
- A random test that no longer tries some kind of input, or tries it much less often. [Look for this](#when-a-random-test-changes)
  whenever a random test changed.
- A check on `fixtures` or on another tool or data. No mutant covers those.
- An old test that `lost-checks` could not compare, because it no longer passes on the new `src`.

## What counts as proof

**A lost check blocks only with a bug that shows it:** an old test fails with the bug, and no new test does. Give each one in
`bugs`, and run it yourself first. If the old test no longer passes on the new `src`, fit it in `fittedTests`.

- Make each bug a mistake that a later change could really make. A difference that breaks nothing a document promises and
  nothing a caller could notice is not a loss.
- Give a bug that breaks each new test that no mutant breaks. If you find none, leave `bug` out. The author must then change
  that test.
- **Leave out a suspicion that you could not prove.** It does not block.

## When a random test changes

Skip this if every random test still makes the same inputs, uses them in the same way and runs as many cases. Otherwise, spend at
most ten minutes on it.

1. **Look for input that the new test never tries, or tries less than half as often as the old one** in a whole run. Read the whole
   test, not only what generates the inputs. An addition can do this too: if every case now has a new option, no case goes without
   it. Leave out a smaller drop. If you find no such input, stop here.
2. **Plant about five bugs in all that affect only such input,** at different steps of the code that handles it. A bug can have a
   condition that limits it to that input, if a later change could treat that input differently. Fixed examples catch the obvious
   bugs, so also combine the input with other things that the test varies.
3. **Run the old and new tests with each bug and the default seed,** which is the only one that CI uses. If no old test fails, or a
   new one does, the bug proves nothing.
4. **If the new test still tries that input, rule out luck.** Run the old version of that test with the bug on ten other seeds, and
   then the new version on the same seeds. Give the bug only if the old one fails on all ten and the new one passes on at least one.

One bug that passes step 3, and step 4 where it applies, is enough.

## Which tests to run

- **Don't run all the tests of the new version with no bug.** The `verify` check does that on the pull request merged into its base
  branch, and must pass before a merge. Do run one with no bug if you need to know that its failure comes from your bug.
- **Try each bug on the other files of the new version before the slow files,** `tests/reuse-default.test.ts` and
  `tests/reuse-wrapped.test.ts`, which are by far the slowest. If one of them has a test that fails, the check is not lost. Run
  the new version of the slow files for these, and only these:
  - **A bug that every other file misses.** Always try it on both slow files before you drop it or report it. It shows a lost
    check only if every test in them passes with it too.
  - **A bug that must break a test that this change adds or edits in a slow file.** Run that test, even if other files notice
    the bug.
- **If the change removes or edits a test in a slow file, or the code in `tests/reuse.ts` that both share, run its old version
  on the new `src`.** CI does not. Run it once with no bug, to see whether it still passes, and then only with a bug that no
  other file of the new version notices.
- **One failing test is enough** to show that the slow files notice a bug, so you can pick one with `-t`. To show that it misses a
  bug, run all the tests in both. Never lower `PROPERTY_RUNS`, or the number of cases of another random test: they then miss
  more, and can fail with no bug.

## What else to account for

- **Each old test that is gone or could not be compared,** by name. Name the test that replaces it only if that test checks as
  much. Say `not needed` only if the new `src` no longer does this and no document promises it.
- **Each new or changed expected answer.** Compare it with the README and the documents in `dev_docs` of the old version, and
  quote their exact words. If they say something else, that is `contradict`, even if the code agrees with the test. If no
  document settles it, that is `do not say`. It is noted, and does not block.
- **Each promise in `dev_docs/promises.md` of the base branch as it is now,** one by one, even if nothing seems to touch it. Say
  `broken` if the new version no longer keeps the promise, no longer checks it or says something else in a document. Otherwise say
  `kept`. Give your `reason` in a sentence that needs no reading of code. Judge what the change does, whatever it does to
  the entry in that file. The command finds which entries changed, and writes the questions for the owner.
- **Each other detail of a document that the change drops,** even when no test changes. Compare the README and the other documents
  too. If it belongs to one of those promises, it is not a detail, and the promise is `broken`. A detail blocks while its document
  still says it. If the new version keeps the words but adds others that make the passage true, such as an exception right after
  them, quote what it adds in `limitedBy`. Read the passage as a user would. If it still promises the old behaviour, leave
  `limitedBy` out, so that the author must correct it.

## Before you finish

Try a draft early. One that is not JSON makes the command list the tests that need an entry. Correct everything that it lists
for the reviewing agent. What it lists for the author is for the author, so leave it. So are the questions for the owner.
