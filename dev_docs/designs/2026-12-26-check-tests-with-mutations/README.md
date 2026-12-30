---
created: 2026-12-26
status: proposed
---

# Let agents change tests, with two checks in place of the owner

Agents should be able to change tests without the owner reading each change. Today that would be unsafe. I weakened tests on
purpose, and found 30 edits that left every test passing but stopped checking some behaviour. **`test-integrity`, the check that
should notice, missed 14 of the 30.**

I propose two new required checks:

- **`lost-checks`** makes many small bugs in `src`, called mutants. It fails if the old tests catch one that the new tests miss.
- **`test-review`** checks the work of an agent that did not write the change. The agent looks for what mutants cannot show. To block
  over a lost check, it gives a bug as proof, and CI runs that bug.

When a check is lost, the agent that wrote the change puts it back. **The owner is asked only when a pull request means to stop
promising something,** and then gets one question, not a test diff.

I tried both on those 30 edits. The mutation check caught 26, and `test-integrity` already catches the other 4. The agent caught
all 30. It also proved a loss in 11 of 30 other edits, where no mutant had noticed one.

## What is true today

The [merge policy](../../../.github/merge-policy.yml) lets agents land most test changes without the owner, once agent landing is
switched on. It is off today. `test-integrity` is the check that would then protect the tests. It has two problems:

- **It misses losses.** It plants bugs from a list that people wrote, so it sees only what someone thought of. Two of the 14 misses let the
  library return a wrong value. Most of the others stop checking which error a host gets.
- **It sends harmless changes to the owner.** It fails when a test is renamed, merged with another or removed.

The 30 edits come from 560 that I tried on commit `6fe521d`, spread evenly over 12 test files and over kinds of careless change.

## Proposal

### What happens when a pull request changes a test

| Step                                                                  | Who does it             |
| --------------------------------------------------------------------- | ----------------------- |
| Compare the old tests with the new ones on mutants                    | CI, in `lost-checks`    |
| Review the tests, and give a bug for each lost check                  | The reviewing agent     |
| Run those bugs, to confirm each loss                                  | CI, in `test-review`    |
| Put a lost check back, and push again                                 | The agent that wrote it |
| Answer "should we stop promising this?", if the pull request means to | The owner               |

**The author can put back any check that `lost-checks` reports as lost, without asking the owner.** The old test, with the shared code
and data that it used, still passes on the new `src`. Putting those back is enough. So is a new test that catches the same mutant.

A pull request that changes neither the README nor anything the tests read, apart from `src`, passes both checks as soon as they start.
They run beside the others, so it waits no longer.

### The mutation check

It runs when a test file changes, or any code or data that the test reads, directly or through another file. A change to `src` alone
does not count, because the old and new tests are then the same. The check also runs on a pull request that the owner will merge because
it also changes `src`. Every commit so far that changed a test file also changed a file that the merge policy keeps for the owner, so a
check that skipped those would never have run.

1. It makes mutants of the new `src`. It leaves out those that change only the wording of a message.
2. It runs the old tests with their old shared code and data, and the new tests with the new.
3. It fails if an old test that the change affects catches a mutant that no test catches now. The log names the mutant.

A lost check on an error's `stage` or `target` counts, because the README tells hosts to read them.

The check also lists each new test that no mutant breaks. Such a test may check nothing, so the reviewing agent must give a bug that
breaks it. A test that only moved or changed its name is not new.

**Only a finished run can pass.** One last job always runs, and fails unless all four parts finished. Each part first runs every new
test file with no mutant, `reuse` included, and fails if one does not pass.

**A crash or a time limit alone does not count as a caught mutant.** The job tries that mutant again by itself. If the same test hangs
or crashes again, and passes with no mutant, the mutant is caught, because an ordinary test run would fail too. The job fails if the
result is still unknown.

#### When `src` changes too

It runs the **old tests on the new `src`**. What it can show depends on each old test:

| The old test, on the new `src` | What the check shows                                                                           |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Still passes                   | As much as when only tests change. The code still does this, so some test must still check it  |
| Fails, or cannot load          | **Nothing.** The behaviour or a name changed. The check lists the test for the reviewing agent |

It also shows nothing about behaviour that no old test checked, or code that the pull request deletes.

I ran the check on the 21 commits up to `ae33f04` that changed files in `tests`, leaving out the first. **It reported no lost check.**
15 of them had old tests to compare:

- In 7, it could compare them all.
- In 7, it could not compare between 1 and 16.
- In one, it could not compare 102 of 262, because the commit renamed something that they all used.

#### What it costs

The job splits the mutants over four machines. **I expect it to take about 3 minutes and add no wait,** because `test-integrity` took 7 to
12 minutes on recent pull requests that changed tests.

| What I timed on GitHub's 4-core machines       | Whole job, with setup |
| ---------------------------------------------- | --------------------- |
| `unmodelled`, the slowest file, on 4 machines  | 3 minutes             |
| `unmodelled`, on one machine                   | 10 minutes            |
| `session` and five others, on one machine each | 3 to 5½ minutes       |
| Each past commit, on one machine               | 1 to 7 minutes        |

**The reviewing agent can add a wait, and I have not measured it on a real pull request.** Most of the 21 commits would have given it
little to do. But one had 102 old tests to account for, and another had 45 new tests that no mutant breaks.

The check uses only the part of [Stryker](https://stryker-mutator.io) that makes mutants. That adds 59 packages to a lockfile of 872.
[A prototype](references/lost-checks.mjs) runs the tests, and [each run](references/lost-checks-runs.csv) is saved. It is not ready to
use as the check. It reads the new shared data for both versions, follows only direct imports inside `tests`, lists a file that cannot load
as one entry, and counts the first crash as a caught mutant. No run that I report crashed or ran out of time.

`tests/reuse.test.ts` and the other test files that the merge policy reserves stay with the owner, as they do today.

### The reviewing agent

It gets the old and the new version, and the result of the mutation check. It must:

- **Hunt for lost checks that mutants cannot show.** To block, it gives a bug that the old tests catch and the new ones miss. The bug
  can be in `src`, or in any tool or data that a test checks. So the agent also covers `fixtures`, which tests data and no code.
- **Account for each old test that could not be compared,** by name. It names the new test that replaces it, or the promise that the
  pull request drops. Or it says why the new `src` no longer has the behaviour, and that no document promises it. To block, it first
  fits the old test to the new names. CI must see that version pass before it tries the bug.
- **Check each new or changed expected answer** against the README and the other documents as they are on `main`, and quote the words.
  An answer that a document contradicts blocks, unless the owner has already agreed to change that promise. An answer that no document
  settles is noted, and does not block.
- **Say whether a change to the README drops a promise,** even when no test changes. Agents may land README changes, so a promise could
  otherwise go first and its tests later.

A suspicion with no proof does not block.

#### Where it runs and what makes it count

**It runs in co-review,** the review that every pull request here already needs. Co-review runs where agents are already signed in, so
this public repository needs no key for a model.

It leaves its result as a comment on the pull request, for one exact commit and base branch. Then it starts the `test-review` job again.
That job is in this repository, and passes only if:

- there is a result for this commit and this base branch, from an account that can push here
- `lost-checks` and `test-integrity` have finished for this commit, and the result covers every test that they list, and every new or
  changed test
- no document contradicts an expected answer, unless the owner has already agreed to change that promise, and each quotation is really
  in the document
- each new test that no mutant breaks fails with the bug given for it
- every bug applies and its run finishes, each fitted old test first passes without the bug, and none of the bugs shows a lost check
- each mutant that `lost-checks` still reports as lost belongs to a promise that the pull request drops, and the result says which
- the pull request drops no promise, unless the owner has already agreed.

**Both jobs run again after every push, and when the pull request moves to another base branch.** Neither may be skipped, because GitHub
counts a skipped job as passed. The ruleset can accept them only from GitHub Actions. So an agent cannot pass one by posting a status,
as it could for `co-review`.

The `test-review` job runs bugs that came from a comment. So it must have no secrets and only read access. A bug is a patch, and the job
refuses one that changes anything but `src`, or the tools and data that a test reads. A fitted old test comes as a separate patch, which
may change only that test and the shared code and data that it used.

**If the agent cannot run, the job stays red and the pull request waits.** Running co-review again is the way out. A pull request
that needs a review never passes without one, and it does not go to the owner as a test diff.

**This needs a change to co-review,** which is in [another repository](https://github.com/bestdan/workflow-skills). It has no step today
that plants bugs to test the tests.

#### If the two agents disagree

- **Over a lost check,** CI decides by running the bug.
- **Over an expected answer,** a fresh reviewer reads the next version. If it agrees with the first, the author takes the new test out.
- **Over a new test that no bug seems to break,** the author changes it or takes it out.
- **After three failed tries,** the author puts back the old tests that pass on the new `src`, fitted to its new names where needed,
  with what they used. The author takes out the new ones in dispute.

### When the owner is asked

> [!NOTE]
> 2026-12-29: this section is replaced. The owner is asked only about
> [the promises in a short file](../../decisions/2026-12-29-ask-the-owner-only-about-listed-promises.md), and approving the merge is the
> answer. Nothing looks for an earlier agreement any more, here or in the rest of this design.

A pull request that means to drop a promise must also change the document that makes it. **Every other loss must be put back first,** so
that the owner's answer covers only that promise. The reviewing agent then asks one question on the pull request, such as "Should
Cladogen stop refusing a list that it would have to ask for?"

- **Yes:** the owner merges past whichever of the two checks is still red.
- **No:** the author puts the check back.
- **The owner has already agreed,** in an issue or an accepted design: the agent links to it and asks nothing. If
  `lost-checks` is still red, the owner merges past it.

When a test is renamed or removed, `test-integrity` should list it for the reviewing agent instead of failing.

This covers tests only. The merge policy still keeps `src` and other files for the owner.

### Build order

Agents may land test changes only when both checks exist and are required. Agent landing is a setting on GitHub that could be switched on
at any time. **It must stay off until step 1 is merged.** After that, the merge policy is safe at each step.

1. **Take `tests/*.test.ts` out of `auto`** in the merge policy. No test change can then land by itself until step 4. Also plant bugs
   for the two misses that return a wrong value: `validate` keeps the publisher's own list of allowed text, and a number that may be
   null accepts any value. Correct the comments and documents that this makes false.
2. **Add `lost-checks`,** then make it required. This step must handle and test:
   - A new test file that does not pass with no mutant, `reuse` included, fails the job. The prototype leaves `reuse` out and never fails.
   - The job records which test is running, so that a second hang or crash can be matched to the same test.
   - A test that only moved or changed its name is recognised by its body, because two tests can share a name.
   - The job recognises the wording of a message by where the string is used, not by a space in it, as the prototype does.
3. **Add the review to co-review and the `test-review` job here,** then make the job required. This step must handle and test:
   - The job starts again when the review, `lost-checks` and `test-integrity` have all finished, in any order. It reruns the pull
     request's own check.
   - A red `lost-checks` is accepted only if all its parts finished and it reports lost checks, not if it crashed.
   - A test counts as changed when shared code or data that it uses changed, such as an expected answer in `tests/keys.ts`.
   - The paths that a bug may change are listed. A bug that changes a test file is refused.
   - A fitted old test runs in a separate copy of the old tests, never over the new ones.
   - The owner's agreement comes from a link that the job can check: an accepted design on `main`, or words that the owner wrote.
   - Each condition is reported by itself, so that the owner can see that only the dropped promise is left.
4. **Put `tests/*.test.ts` back in `auto`,** and let `test-integrity` list a missing test instead of failing. First update every open
   pull request from `main`, so that each has a result from both final checks.

The owner merges each step, because each changes reserved files.

### What this still misses

- **A loss that no mutant shows and the agent does not think of.** The planted bugs remain as a floor.
- **A weaker replacement for an old test that no longer runs.** Only the agent's judgement protects those. This matters most when `src`
  changes, and the owner merges those pull requests.
- **Two pull requests at once.** Each could remove a check because the other file still has it. That is true of `test-integrity` today.
- **Intent.** Test code could detect a mutant, and an agent could post a false review. These checks guard against carelessness, as
  `test-integrity` does.

## How well the agent worked

Six fresh agents each judged 11 edits, shuffled and unlabelled. I ran every bug that they gave a second time, and each showed the same
loss. [Each verdict](references/reviewer-trial.csv) and [each bug](references/reviewer-bugs.patch) is saved.

| Edits                                                | `test-integrity` today | Mutation check | Reviewing agent                   |
| ---------------------------------------------------- | ---------------------- | -------------- | --------------------------------- |
| 30 that stopped checking some behaviour              | 16 caught              | 26 caught      | 30 caught                         |
| 30 where no planted bug or mutant had noticed a loss | 0 caught               | 0 caught       | 11 caught, each with a proven bug |
| 6 in `fixtures`                                      | 0 caught               | 0 caught       | 2 blocked, both wrongly           |

- **I found the first 30 with mutants and planted bugs,** so the scores of the two CI checks there show only that they work. The 4 that the
  mutation check missed are ones where only a planted bug, or lost coverage, shows the loss. `test-integrity` stays for those.
- **The 11 are real.** After one, the README's promise that `cause` holds the provider's error could break unseen. Eight are in `src`,
  and three are in the tools that measure speed.
- **The two wrong blocks show a real difference that does not matter.** Each bug changes the case of a word in a fixture, and no document
  promises that case. The author would clear each by putting the assertion back.
- **I do not know how often it would block ordinary work.** Every edit in the trial weakened or removed something. CI confirms that a bug
  makes a difference, not that the difference matters.

A seventh agent judged [16 new tests](references/expected-answers.csv) that all passed. For 8 of them, I had put a bug in `src` and
copied its wrong answer into the test. **It found all 8 and let the other 8 through,** with an exact quotation for each. A document
settled all 16. Real tests will be less clear.

This was one run with one model, on one small edit at a time. Each agent took 4 to 7 minutes. I did not try a large change, or one
where `src` changes too.

## Decisions

### Judge test changes with mutants and an agent, not the owner

Each covers what the other cannot. Mutants try many small changes all over `src` and need no judgement. The agent found 11 losses that
they missed.

- **Rejected: keep test changes for the owner.** That moves the problem to the owner and does not solve it.
- **Rejected: mutants alone.** They cannot judge an expected answer, `fixtures`, or an old test that no longer fits the new `src`.
- **Rejected: an agent alone.** One trial is little evidence, and nothing would show when it misses something.
- **Rejected: a planted bug for each miss.** It catches only the losses already found.

### Block over a lost check only with a bug that CI can run

- **Rejected: let the agent block on its opinion.** Two agents could argue without end, and the owner would have to settle it.

### Run the agent in co-review, and check its result in this repository's CI

- **Rejected: run the agent in CI.** It needs a paid key in a public repository.
- **Rejected: trust the `co-review` status alone.** An older co-review without this step would pass, and nothing here would notice.

## Not decided here

- When to switch agent landing on.
- Which model reviews, and the form of the comment that it leaves.
- Whether to check the tests that nobody changed.

I have not built the `test-review` job, or tried to start it again from co-review.

## Graduation

- Decision records: one for each decision above. The first replaces
  [a missing test needs the owner](../../decisions/2026-12-23-a-missing-test-needs-the-owner.md), and the "Revisit when" item about mutation testing in
  [judge a test change by planted bugs](../../decisions/2026-12-23-judge-test-changes-by-planted-bugs.md).
- Convention: the "Changing tests" section of `dev_docs/verification.md`.
