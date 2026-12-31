# Verifying the read path

Three things hold the read path up: a property that searches for cache mistakes, a check that runs the
library on real API documents, and a check that the tests as a whole still notice mistakes. This page covers the
property first.

[`tests/reuse.ts`](../tests/reuse.ts) is the contract for anything that changes how
`session` caches, refreshes or learns. It runs random sequences of publications and reads against
one session. Some of the reads are of replies that the host already has. After each read it checks what was
requested, returned or refused against a fresh proposal from the same evidence. It never inspects the cache, so a new cache design must pass it
unchanged.

It runs in `just check` with a fixed seed and 800 generated worlds, so CI gives the same result every
time. It searches. It does not prove.

Every world runs twice, because `session` keys its cache differently for the two kinds of proposer. Each kind has its own test
file, so that both can run at the same time.
With the **default** proposer, in [`tests/reuse-default.test.ts`](../tests/reuse-default.test.ts), one binding serves every
input value. A **wrapped** proposer, in [`tests/reuse-wrapped.test.ts`](../tests/reuse-wrapped.test.ts), gets a binding for each
value, which also lets the test interrupt a proposal or return a bad one. A test that only wraps `propose` never exercises the
default path.

The
[research record](research/2026-12-22-read-path-verification/README.md) states each invariant,
what the search covers and why this method was chosen. It describes a tolerance for two known measures
that both qualify. That is gone, because such a read is now
[refused](decisions/2026-12-22-refuse-ties-between-known-measures.md).

## Read the output of `just check`

`just check` runs its steps at the same time, with [`scripts/at-once.mjs`](../scripts/at-once.mjs). The output of a step that
passes is printed in one piece when it ends. A step that fails prints one line then, and the others still finish. The output of every
step that failed comes last, and the last line names them.

The steps must stay independent. Only `test` may write `dist`. The test files run at the same time too, in three processes, so a
test that writes files needs a temporary directory of its own. To add a step, add its command to `check` in `package.json`.

## Search further

Search with a new seed and more worlds before merging a change to `src/session.ts`,
`src/evidence.ts` or `src/document.ts`. 10,000 worlds take a few minutes. Setting `PROPERTY_RUNS` also prints how often
each state was reached with each proposer.

```sh
PROPERTY_SEED=$(date +%s) PROPERTY_RUNS=10000 pnpm test reuse
```

For changes to overlapping reads, also search [the overlap property](../tests/overlap.test.ts). It runs random
orders of reads, updates, downloads, replies, lessons and withdrawn permissions. After each step it compares every request, download and
result with a separate model of the rule, which makes a fresh proposal for each selection. CI runs 2,400 orders, about half of them
without cancel signals and two thirds without an update. The test fails if they reach any listed state fewer than ten times,
such as an overtaken reply, a shared download, a failed update that leaves a contract usable or a read that follows a changed contract.
The same file has examples for cancellation and for mixing synchronous and asynchronous reads of one provider.

```sh
OVERLAP_SEED=$(date +%s) OVERLAP_RUNS=10000 pnpm test overlap
```

To replay, pass the failure's seed and path as `OVERLAP_SEED` and `OVERLAP_PATH`. For the manual model check, start from
[the overlap experiment](research/experiments/overlapping-reads/README.md). Its runner uses the historical prototype.
For changes to the overlap rule, adapt the harness to the changed runtime and model each delivery as an action.
The experiment's [results](research/experiments/overlapping-reads/README.md#result) and
[limits](research/experiments/overlapping-reads/README.md#limits) give the bounds of the prototype evidence.

## Check real documents

Run the library on four public OpenAPI documents before merging a change to `src/document.ts`, `src/evidence.ts` or
`src/series.ts`, and paste the summary it prints into the pull request.

```sh
node dev_docs/research/experiments/public-apis/run.mjs
```

It reads single values and whole lists, and takes about half a minute. The first run downloads 25 MB, so a sandboxed agent
needs network access for it.

| It reports                | What to do                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| A crash or a wrong result | It is a bug. Fix it, and add the smallest document that shows it to `tests`                                                    |
| Changed counts            | Explain why in the pull request, then run again with `--update` to accept them. A higher number of reads is not a reason alone |
| The same counts           | Nothing                                                                                                                        |

A pass shows little beyond ties and unusual shapes, and does not replace the property test or `test-integrity`. The
[check's own page](research/experiments/public-apis/README.md) explains how it knows the right answer. The decisions say
[what it is for](decisions/2026-12-25-check-public-api-documents-for-faults.md) and
[why it is run by hand](decisions/2026-12-25-pin-public-api-documents-and-run-by-hand.md).

## Replay a failure

A failure of the property prints its `seed`, its `path` and the shortest sequence the search could reduce it to. Pass
both back to run only that sequence:

```sh
PROPERTY_SEED=1 PROPERTY_PATH='112:0:0:1' pnpm test reuse -t 'default proposer'
```

Name the proposer that failed. Without `-t`, the same sequence also runs with the other one.

Both depend on the generators, so they stop working once those change. Keep a sequence worth
keeping by adding it to `examples` in the test.

## Rules

- **Do not weaken the property to fit a cache change.** If a change needs a different contract,
  that is a decision about safety. Record it first.
- **Keep the states reachable.** The test fails if the search reaches any listed state fewer than
  five times. When a change adds a state that matters, add it to `states` and generate it.
- **State expectations as requests, values and refusals.** `counts` and cache keys describe one
  implementation.
- **Check a new part of the property against a mistake it should catch.** These
  [seeded faults](research/2026-12-22-value-free-binding-reuse/references/seeded-faults.mjs) show how
  to do that without editing `src`.

## When to use a model checker

The property test is the main check. A model checker adds an exhaustive search of a small world, and
[tla-ts](https://github.com/aidenybai/tla-ts) can run one on this code. The
[decision](decisions/2026-12-23-adopt-tla-ts-by-rubric.md) explains why it is manual for now.

### Does this change call for it?

Use it when **all four** are true:

1. **The rule is about order.** It can break only in some sequence of calls, such as an update between
   two reads.
2. **The world is small.** A few actions with a few values each can express the risk.
3. **The rule can be stated from outside,** as requests, values and refusals.
4. **A miss would be silent.** The caller would get a wrong value or a request it did not authorize, not an error.

| Change                                                       | Use                                                                  |
| ------------------------------------------------------------ | -------------------------------------------------------------------- |
| A new session operation, or a change to refresh or learning  | Property test, then tla-ts                                           |
| A new cache key or eviction rule                             | Property test. Add tla-ts if a sequence of calls could break it      |
| Matching, labels, units or scopes in `validate` or `propose` | Examples and the property test. Their inputs are too varied to list  |
| Asynchronous reads or shared downloads                       | Overlap property, then manual tla-ts for changes to the overlap rule |
| Speed, wording or types                                      | Neither                                                              |

### Is a run worth trusting?

A pass counts only if every answer is yes:

- **Did it reach states?** Check the count. tla-ts can exit 0 after exploring none.
- **Did the controls fail?** Add an invariant that says a useful state is never reached. It must be violated.
- **Did seeded faults fail?** Seed at least one for each rule the harness claims to check.
- **Does plain replay agree** at a small depth?
- **Did every exported action run?** A run can exit 0 after skipping one. The runner reports it.

Report the bounds with the result. Turn any violation into an example in the relevant test (`tests/reuse.ts` or `tests/overlap.test.ts`) first,
because it may be a mistake in the harness or the tool.

### Is the tool ready for more?

The thresholds are our choice. Status is as of December 23, 2026, for version 0.0.24.

| Needed for  | Requirement                                                                         | Status                         |
| ----------- | ----------------------------------------------------------------------------------- | ------------------------------ |
| Manual use  | Runs the real `src`, catches every seeded fault and agrees with plain replay        | Met, with one worker           |
| Optional CI | The pilot found a fault the property test missed, or covered a case it cannot reach | Not yet tried                  |
| Optional CI | Three releases in a row give the same results with no change to the harness         | Not yet tried                  |
| Optional CI | The unchanged case takes under 60 s                                                 | Met: 34 s to 57 s in four runs |
| Required    | No crash in 20 runs with the settings CI uses                                       | Not yet tried                  |
| Required    | No open report of a wrong pass that affects a feature the harness uses              | Not yet reviewed               |
| Required    | The authors no longer call it a research preview                                    | Not met                        |
| Required    | Three months in optional CI with no false alarm                                     | Not started                    |

Each stage also needs everything above it. **Stop** if the pilot meets neither half of the first CI
requirement, or if keeping the harness in step costs more than the change it checks.

### Run it

```sh
node dev_docs/research/2026-12-23-tla-ts-trial/references/run.mjs
```

The trial is a dated record, and its harness calls the contract version `revision`. Run it in a checkout of an
earlier commit, such as `9e69f78`. For later code, start from
[the harness for a reply after the contract changed](research/2026-12-30-late-reply-model-check/README.md), which uses the current names
and runs several cases at once.

It takes about four minutes and installs a pinned version into a temporary directory. Keep the default
of one worker, because four workers crash. For a new operation, copy the harness and the runner, add the operation to
the actions in both, and seed the mistakes that operation makes possible.

## Editing a pull request's title or text

A new title or text does not run `verify`, `test-integrity` or `lost-checks` again. GitHub still starts a run, because it counts a
required check only in the newest run of its workflow. That run waits for the one before it, and then takes its results and files.

[`scripts/earlier-result.mjs`](../scripts/earlier-result.mjs) finds the result. It takes one only for the same commit, pull request
and base branch. A job runs in full if there is no such result, or if the first run for the commit is more than seven days old. After
a push or a move to another base branch, everything runs in full.

**It takes a failure too. To run such a job in full, use "Re-run failed jobs" on the newest run.** An older run no longer counts.

As without an edit, a pass still counts after the base branch gets new commits.

## Changing tests

**Three required checks judge a change to the tests, so that the owner need not read it:**

| Check                         | What it does                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------- |
| `test-integrity`              | Plants bugs from a list, and looks for tests that fail, are off or check nothing |
| [`lost-checks`](#lost-checks) | Compares the old tests with the new ones on many small bugs                      |
| [`test-review`](#test-review) | Judges the review of an agent that did not write the change                      |

Each misses something that another finds. [The decision](decisions/2026-12-31-judge-test-changes-with-mutants-and-an-agent.md) says what
all three still miss.

The [merge policy](../.github/merge-policy.yml) lets an agent land a change to the test files that it does not reserve. The switch for
that is the repository variable `AGENT_LAND`, which only the owner sets. Unless it is on, the owner approves every merge.

### Test integrity

CI runs `test-integrity` on every pull request. It looks for signs that a change leaves the tests
protecting less than they did. You need not run it before a push. `just test-integrity` runs it locally, for example to find out why CI failed, or while
you add a planted bug. It takes about four minutes on 12 cores and in CI, which stops the job at the
`timeout-minutes` in [`check.yml`](../.github/workflows/check.yml).

In CI, a pull request passes within a minute if it changes only files that the tests never read, such as this
page. It still checks the links from [the promises](promises.md) to their planted bugs. `unread` in [`scripts/test-integrity.mjs`](../scripts/test-integrity.mjs) says which files those are. Any other
change gets the full check, including any in `dev_docs/research/experiments`. The log says which happened and why.

The full check leaves those files out when it plants bugs, so it fails if a test starts to need one. When that happens,
change `unread` so that it no longer matches the file, or stop the test from reading it.

| It fails when                                                                | What to do                                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| No test notices a planted bug                                                | Restore the check that noticed it                          |
| Code in `src` that the base's tests ran no longer runs                       | Restore the case that ran it                               |
| A promise names no planted bug, or one that does not exist                   | Name one that breaks it, or correct the name               |
| A test fails, is skipped or focused, or asserts nothing                      | Fix the test                                               |
| `src` changed and tests run under 90% of its changed statements and branches | Test the behaviour, or delete the code if nothing needs it |

It also lists each test that passed on the base and is missing or renamed. **That does not fail this check.** The
[test review](#test-review) must say what replaces each one, or why nothing needs to.

When `src` changes, the code that the base's tests ran is not compared, because the owner reviews that pull request.

Each planted bug in [`scripts/planted-bugs.mjs`](../scripts/planted-bugs.mjs) is a plausible mistake,
listed under the document whose rule it breaks.

The tests run on each planted bug until one fails, quickest file first, and the log names that test. Others may notice the bug
too. The two files that search with `tests/reuse.ts` take most of the suite's time, so they run only on a bug that every other
file misses. `isSlow` in [`scripts/lost-checks-versions.mjs`](../scripts/lost-checks-versions.mjs) names these slow files. A
copy with no bug always runs every test in Jest.

The bugs do not run in Jest. They use the quicker runner of [`lost-checks`](#lost-checks), which has only part of it. So the same
tests must also pass there with no bug, or the check fails and says which file does not. A run that crashes or never ends is tried again
by itself. If that stops too, it counts as noticing the bug only if it stops at the same test.

- **Add one with each new decision record** that a test can confirm. Do the same for a rule in another document if
  breaking it could return a wrong value, use a provider without permission or expose an input value. Plant the mistake a
  later change would most likely make, not one that breaks every test. Run the check before writing the
  test: a bug that nothing notices is a missing test.
- **Repair one when a change to `src` stops it applying.** The check says which source text it no longer
  finds. Plant the same mistake in the new code. Remove it only if the rule it breaks is gone.
- **Keep one behind each [promise](promises.md).** An entry there names its planted bugs, so change a name in both places.
- **Do not pass the check by editing the list.** It is reserved for the owner, like the check itself.

Passing shows that every listed mistake is still noticed. It does not show that an expected value is right,
or that no assertion got weaker.

Each run on a pull request saves `test-integrity.json`, in an artifact called `test-integrity`, unless the job is stopped:

| Field        | Holds                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `commit`     | The head of the pull request                                                                    |
| `baseBranch` | The branch that the pull request merges into                                                    |
| `finished`   | Whether it did every check that this change needs, which can be none                            |
| `missing`    | The `file` and `name` of each test that passed on the base and is missing or does not pass here |
| `failures`   | The names of the rules it failed                                                                |

It records `finished: false` if it stops early, a test fails on the pull request, or a planted bug could not be checked.

### Lost checks

CI also runs `lost-checks` on every pull request. It makes many small bugs in `src`, called mutants, and fails if the old tests
catch one that no test catches now. The old tests run with the shared code and data that they had, on the new `src`. So it can
compare them when `src` changes too, unless they no longer pass.

It leaves out mutants that change only the wording of a message. A string counts as wording if it is given to an error as its
message, or is the value of a parameter, a variable or a property called `reason`, `message` or `action`. A lost check on an
error's code, `stage` or `target` counts.

It compares only the test files that changed, or that read shared code or data that did. If there are none, as when only `src` or
a document changes, it passes at once. The log says which files it compared. It knows which files a test reads or lists, but not
ones that a test only looks for, such as with `existsSync`.

Run it locally with `just lost-checks`. In CI, four machines share the mutants. It uses the part of
[Stryker](https://stryker-mutator.io) that makes mutants, and runs the tests without the rest of Jest, so a test can use only
these parts of `jest`: `fn`, `spyOn`, `replaceProperty`, `mocked`, `isMockFunction` and the three that clear, reset or restore
all mocks. Snapshots do not work in it either.

#### When `lost-checks` fails

**You never need the owner to clear it, unless the pull request means to take out a test of something that `src` still does.**

| The log says                                           | What to do                                                                                                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Which mutants are lost, and which old test caught each | Put back what the test checked, or add a test that fails with the same change to `src`                       |
| Tests do not pass with no mutant                       | Fix the test. If it passes with `just test`, it uses a part of Jest that is missing here                     |
| A test reads a file that the check cannot see          | Write the start of the path as one string with a slash, such as `'dev_docs/research/'` or `'./package.json'` |
| The result is unknown, or a part ran out of time       | Run the failed jobs again                                                                                    |

Putting the old test back always clears a lost check, if you also put back the shared code and data that it used. Every test that
the log names still passes on the new `src`.

If the pull request means to drop what the test checked, change the document that says it, and put back every other lost check. The
old test can stay, because it still passes. If you take it out, only the owner can merge past this check.

#### What it leaves for a reviewer

Neither of these fails the check. The log lists them, because the check says nothing about them:

- **New tests that no mutant breaks.** Such a test may check nothing. One that only moved or changed its name is not new.
  It does not try new tests in the slow files.
- **Old tests that could not be compared.** They fail or cannot load on the new `src`, or they are in a slow file, which
  takes too long to compare. The owner reads every change to those files and to `tests/reuse.ts`.

Each run that finishes saves both lists as `lost-checks.json`, in an artifact called `lost-checks`:

| Field                    | Holds                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `commit`, `base`         | The head of the pull request, and the commit that its tests were compared with                 |
| `baseBranch`             | The branch that the pull request merges into                                                   |
| `compared`               | Whether there was anything to compare                                                          |
| `mutants`                | How many mutants it made. Left out if there was nothing to compare                             |
| `lost`                   | Each lost mutant: `file`, `line`, what it changed `from` and `to`, and the test `caughtBefore` |
| `newTestsNoMutantBreaks` | The `file` and `name` of each                                                                  |
| `oldTestsNotCompared`    | The `file`, `name` and `reason` of each                                                        |

A run that did not finish saves no such file. **A red check has lost checks only if the file is there and its `lost` is not
empty.** If the check is red and `compared` is false, this check's own tests failed. A green check
has `compared` false too when there was nothing to compare.

### Test review

An agent that did not write a change to the tests reviews it, so that the owner need not read it. It proves each lost check
with [a bug that CI can run](decisions/2026-12-30-block-over-a-lost-check-only-with-a-runnable-bug.md).
[Co-review runs the agent and CI judges the review](decisions/2026-12-30-run-the-agent-in-co-review.md). Co-review follows the
rules in [`.github/test-review.md`](../.github/test-review.md) and posts the review as a comment.

**`test-review` is a required check on `main`,** so a red one stops a merge. The
[decision to require it](decisions/2026-12-30-require-test-review.md) says how its next five pull requests are judged, and what
would bring back the question of switching it off.

It passes if the change needs no review, or if the review for this commit and base branch holds up. It reads only the newest
such review from an account that can push here. It is red while a check or the review is missing. The log then says "WAITING FOR",
and [`test-review-again.yml`](../.github/workflows/test-review-again.yml) starts the job again when that arrives.

The job takes its scripts and rules from the base branch too. The workflow file itself comes from the pull request, as for
every check here. So the owner must read a change to `.github`, which the [merge policy](../.github/merge-policy.yml) always holds.

#### Turn the review off

Only the owner does this, in one pull request that does both of these:

1. **Set `auto: []` in the [merge policy](../.github/merge-policy.yml).** Otherwise an agent could land a change to the tests or the README
   that nobody reviewed. The README counts too, because this review is what notices that a change to it drops a promise.
2. **Delete `.github/test-review.md`.** That turns off both halves: co-review asks for no review, and the job passes and says that the
   review is off.

It takes effect once that is on the base branch. A pull request cannot do this for itself, because co-review, the job and the
lander all read these files from there. A job that is already red turns green when it next starts, such as after a push.

To turn the review on again, take two steps, because a pass from while the review was off still counts:

1. **Restore `.github/test-review.md`,** and leave `auto: []`.
2. **Update every open pull request from `main`,** so that `test-review` runs again on it. Only then restore the paths in `auto`.

#### Judge a review yourself

`just test-review <file>` judges what the agent says. It prints each condition with its own result, and then who can clear what is left.

It needs the pull request checked out, with `origin/main` and the base branch fetched. It also needs `lost-checks.json` and
`test-integrity.json` from the artifacts of the same commit, in the root of the repository. The top of
[`scripts/test-review.mjs`](../scripts/test-review.mjs) gives the options for other places and for another base branch.
Pass `--lost-checks-result=failure` if `lost-checks` is red, because a file with `compared` false is the
same whether or not the tests of that check failed.

A pull request that changes neither the README nor anything that a test reads, apart from `src`, passes with no review.

**It runs the bugs that the review gives, and those come from a comment on a public repository.** It checks each patch and applies it
only to temporary copies, but it cannot make the code safe to run. So run it only where there are no secrets and only read access. It
refuses to run a bug or a fitted test if `GITHUB_TOKEN` or `GH_TOKEN` is set. Running one needs no network.

In CI, the step that runs them has no token, and it is the last one, because nothing after it could trust that machine.

A random test runs with its default seed and number of cases. So a bug that the new version of the test catches there shows no lost
check, even if that version misses the bug on other seeds.

#### The review

It is one JSON object. Every list must be there, even if it is empty.

| Field            | Holds                                                                      |
| ---------------- | -------------------------------------------------------------------------- |
| `commit`         | The full hash of the head of the pull request                              |
| `baseBranch`     | The branch that the pull request merges into                               |
| `newTests`       | An entry for each new or changed test                                      |
| `oldTests`       | An entry for each old test that is gone or cannot be compared              |
| `promises`       | An answer for each entry of [the promises](promises.md) on the base branch |
| `droppedDetails` | An entry for each other detail of a document that the change drops         |
| `bugs`           | An entry for each bug that CI must run                                     |
| `fittedTests`    | An entry for each old test file that is fitted to the new code             |

**Run it with a file that does not exist to list the tests and promises that need an entry.** It names a new or changed test as the code does, such as
`halves %s`, with the names of the groups around it in front. It names a test that one of the two checks listed as that check did, such
as `halves 4`. Two tests with one name need two entries.

A test counts as changed if its own code changed, or any code or data that it uses apart from `src`, such as an expected
answer in `tests/keys.ts`. One that only moved or changed its name does not.

Each entry in `newTests` has:

| Field          | Holds                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `file`, `name` | The test                                                                                                       |
| `documents`    | What the documents say of its expected answer: `agree`, `contradict` or `do not say`                           |
| `quotes`       | The `document` and `text` of each quotation. At least one, unless the documents do not say                     |
| `promise`      | Only for an answer that contradicts what the change drops: the `id` of a broken promise or in `droppedDetails` |
| `bug`          | Only for a test that no mutant breaks: the `id` in `bugs` of one that breaks it                                |

Each entry in `oldTests` has:

| Field          | Holds                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| `file`, `name` | The test                                                                                                |
| `now`          | `replaced`, `promise dropped`, or `not needed` if `src` no longer does this and no document promises it |
| `by`           | For `replaced`: the `file` and `name` of the test that replaces it                                      |
| `promise`      | For `promise dropped`: the `id` of a broken promise or in `droppedDetails`                              |
| `reason`       | For `not needed`: why                                                                                   |

A renamed test needs an entry here, because its old name is gone. It is `replaced` by the test with the new name.

Each entry in `promises` has:

| Field         | Holds                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| `id`          | The ID of the entry                                                                                            |
| `answer`      | `kept`, or `broken` if the new version no longer keeps, checks or states the promise                           |
| `reason`      | Why, in words that the owner can follow without the code                                                       |
| `lostMutants` | Only for `broken`: the `file`, `line`, `from` and `to` of each mutant in `lost-checks.json` that this explains |

Each entry in `droppedDetails` has:

| Field              | Holds                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `id`               | A short name for the other entries to use, which no promise has                                     |
| `document`, `text` | The words that give the detail, as they are on the base branch. Never from `dev_docs/promises.md`   |
| `limitedBy`        | Only if the document still says `text`: the words that the change adds there to limit or correct it |
| `lostMutants`      | As for a broken promise                                                                             |

Each entry in `bugs` has:

| Field    | Holds                                                                         |
| -------- | ----------------------------------------------------------------------------- |
| `id`     | A short name for the other entries to use                                     |
| `patch`  | A patch to the pull request as it is now, in the form that `git diff` gives   |
| `reason` | What breaks, and why no test notices. The author sees it if the check is lost |

A bug shows a lost check if an old test fails with it and no new test does. Give one for each lost check that you find, and for each new test that no
mutant breaks. Do not give one for a check that goes with a broken promise or a dropped detail.

A bug may change only lines in files that exist, in `src` or in the tools and data that a test reads. `toolsAndData` in
[`scripts/test-review-bugs.mjs`](../scripts/test-review-bugs.mjs) says where those are. The old tests run on the new `src`, with the
shared code and data that they had. If a bug changes a tool or data, they get that file as it is now.

Each entry in `fittedTests` has:

| Field   | Holds                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------- |
| `file`  | The old test file                                                                                         |
| `names` | The names of the tests in it that the patch fits. Only these count                                        |
| `patch` | A patch to the base branch's version of that file, and of the shared code and data that it used if needed |

Give one if an old test that shows a loss no longer passes on the new `src`, such as after a name changed.

**Name a test as it runs in `names`, and in an entry of `newTests` with a `bug`.** For a table, that is `halves 4` and not `halves %s`.

Only tests that fail count. A bug that makes a test crash, never end or fail to load shows nothing, so give another one. The old tests in
the slow files are not asked about a bug that is given for a new test.

A quotation is words from a Markdown file as it is on the base branch, where the pull request starts. Only `limitedBy` quotes the
file as it is in the pull request, and its words must not be in the base branch's version. Line breaks do not matter.

#### When a test review fails

| The log says, or the job shows                | What to do                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| WAITING FOR a review                          | Run co-review on this commit. If its review of the tests was `not done`, it says why |
| WAITING FOR `lost-checks` or `test-integrity` | Nothing. The job starts again when that check ends                                   |
| The job reached its limit of 30 minutes       | A bug probably hangs, and that proves nothing. Run co-review again for a new review  |
| `test-review could not finish`                | Run the job again. If it fails the same way, the log says what broke                 |

Otherwise the log lists the conditions, and each failure says who clears it.

| The condition that fails                                            | Who clears it       | How                                                          |
| ------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------ |
| The review has the right form                                       | The reviewing agent | Correct the review                                           |
| The review is for this commit and base branch                       | The reviewing agent | Review this commit                                           |
| `lost-checks` or `test-integrity` has finished for this commit      | The author          | Wait for it, run it again, or fix what stopped it            |
| `test-integrity` reports no failures                                | The author          | Fix the failures named in its log                            |
| The review covers every test that it must                           | The reviewing agent | Add the tests that the log names                             |
| The review answers for every promise                                | The reviewing agent | Answer for each one that the log names                       |
| `dev_docs/promises.md` has the right form                           | The author          | Correct the file                                             |
| Every broken promise has its own entry changed or removed           | The author          | Put the behaviour back, or change the entry                  |
| Every quotation is in the right version of its document             | The reviewing agent | Quote the document exactly                                   |
| No document contradicts an expected answer                          | The author          | Correct the test, or the code that gives that answer         |
| Every lost mutant belongs to a broken promise or a dropped detail   | The author          | Put the check back                                           |
| Every bug and fitted test applies, and every bug gives a result     | The reviewing agent | Correct the patch, or give another bug                       |
| Every fitted old test passes with no bug                            | The reviewing agent | Correct the fitted test                                      |
| Every bug given for a new test breaks it                            | The reviewing agent | Give another bug, or leave `bug` out if none breaks the test |
| Every new test that no mutant breaks has a bug that does            | The author          | Change the test so that it checks something, or take it out  |
| No bug shows a lost check                                           | The author          | Put the check back                                           |
| The pull request changes the document of every detail that it drops | The author          | Put the checks back, or correct the document                 |

It ends with exit code 2 if the reviewing agent has something to correct. It ends with 1 if the review is sound and the pull request does not
pass, or if it could not finish.

It cannot tell whether what the review says is right.

#### If the author and the reviewing agent disagree

This never goes to the owner as a test diff.

- **Over a lost check,** CI decides by running the bug.
- **Over an expected answer,** a fresh reviewer reads the next version. If it agrees with the first, the author takes the new test out.
- **Over a new test that no bug seems to break,** the author changes it or takes it out.
- **After three failed tries,** the author puts back the old tests that pass on the new `src`, with the shared code and data that they
  used. Those that need new names are fitted to them. The author takes out the new tests in dispute.

### Promises that only the owner can drop

[`promises.md`](promises.md) lists what the owner wants to be asked about. Nothing else in the documents needs the owner's answer.

| A pull request                                    | What happens                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Adds, changes or removes an entry                 | `test-review` prints a yes/no question for the owner, near the top of its log. The check can still pass |
| Breaks a promise and changes or removes its entry | The same, with the reviewing agent's reason below the question                                          |
| Breaks a promise and leaves its entry             | `test-review` fails. The author puts the behaviour back, or changes the entry                           |
| Drops any other detail of a document              | The author must update that document. The log notes what was dropped, and nobody is asked               |

**Approving the merge is the owner's answer.** Whoever asks for that approval must put each question to them directly, as
[`AGENTS.md`](../AGENTS.md) says. An agent can't land a change to an entry without the owner, because the
[merge policy](../.github/merge-policy.yml) keeps `dev_docs` for them.

A script finds the entries that differ, so the reviewing agent can't leave one out. A broken promise needs new words in its own entry. New
punctuation, emphasis or line breaks are not enough. Neither is another ID, or the same words elsewhere in that file, in the README or in a
document directly in `dev_docs`.

**What this can't do:**

- **Show that the owner read a question.** CI knows only that it was printed.
- **Tell a broken promise from one that is kept.** The reviewing agent judges that. The planted bugs behind each promise are the
  other protection.
- **Notice weaker planted bugs.** A change to the bugs that an entry names prints no question, and `test-integrity` checks only that
  each name exists and that a test notices the bug. The owner sees such a change only in the diff.
- **Judge new words.** An entry with one word changed counts as changed. The owner sees both versions, and has to notice.
- **See a break in a change that needs no review,** such as one to `src` alone. If it changes an entry, its questions are still
  printed. The merge policy keeps every such change for the owner.
