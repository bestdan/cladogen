# Weekly search for duplicate tests

These are the instructions for an unattended agent that runs once a week. Each run looks at one test file, and lands at most one pull
request that makes the tests fewer or faster and loses nothing that they protect. Nobody is watching, so ask no questions.

**Most runs should change nothing, and those should be cheap.** The steps are in order of cost, so stop at the first one that says so. When
in doubt, leave the test alone.

Git, `gh`, `pnpm` and `just` need the network and files outside the repository. If a sandbox stops one, run it outside the sandbox if you
may.

If the prompt that started you says to, you may do these two things differently, and nothing else:

- **Go on although agent landing is off.** Then stop once the pull request is ready, and leave the merge to the owner.
- **Take the file that it names,** and not the one that step 2 picks.

## 1. Stop at once if a change could not land

Finish now, and [say why](#8-report), if either is true or you cannot find out:

- **Agent landing is off.** It is on only if this prints `on`. An error that says `Not Found` means that it is off.

  ```sh
  gh api repos/bestdan/cladogen/actions/variables/AGENT_LAND --jq .value
  ```

- **A tidy-up pull request is still open,** for whatever reason and whoever opened it. This lists them, drafts too:

  ```sh
  gh pr list -R bestdan/cladogen --state open --limit 500 --json url,title --jq '.[] | select(.title | startswith("test(tidy):"))'
  ```

## 2. Pick the file

Run this in the repository. It needs the full history.

```sh
git fetch origin main
node --input-type=module <<'EOF'
import { execFileSync } from 'node:child_process';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
const start = Date.parse('2026-12-28T00:00:00Z') / 1000; // The Monday of the first run.
const week = 7 * 24 * 60 * 60;
const lastTurn = new Map();
let pick;
for (let i = 0; start + i * week <= Date.now() / 1000; i++) {
  const [main] = git('rev-list', '-1', '--first-parent', `--before=@${start + i * week}`, 'origin/main');
  const files = git('ls-tree', '--name-only', main, 'tests/')
    .filter(file => /^tests\/(?!reuse|independent)[^/]+\.test\.ts$/.test(file));
  const first = i % files.length;
  pick = [...files.slice(first), ...files.slice(0, first)].find(file =>
    !lastTurn.has(file) || git('log', '--format=%s', `${lastTurn.get(file)}..${main}`, '--', file)
      .some(subject => !subject.startsWith('test(tidy):')));
  if (pick) lastTurn.set(pick, main);
}
console.log(pick ?? 'No file is due');
EOF
```

It goes through the sorted list by the number of weeks since the start, and works out from the history what every earlier week picked. Once
a file has had a turn, it is passed over until something other than a tidy-up changes it. All runs in one week pick the same file.

- **If no file is due, or the file is no longer on `main`,** finish.
- **If `always_human` in the [merge policy](../../.github/merge-policy.yml) now reserves the file,** finish, and report that the pattern
  above needs the new name.

A week without a run counts as a turn, because nothing records it. Whoever schedules this sets `start` to the Monday of the first run.

## 3. Look for something worth changing

**Only read in this step.** Install nothing, and make no worktree yet. Read the file as it is on `origin/main`, the code in `src` that it
tests, and any other test file that covers the same code. Look for:

- **Tests that take the same path** and differ only in their input or in what they assert. They can become one table, or one test, if it
  needs no `if` to tell a value from a refusal.
- **Slow setup** that is built again for each test although no test changes it. It can be built once.
- **A test that another one covers,** in any test file, a reserved one included.

These are not reasons to change a test:

- **Every mutant is still caught without it.** Most tests look spare that way, many only because of each other. [The decision](../decisions/2026-12-31-look-for-duplicate-tests.md) has the numbers.
- **It is random, long or large.** Never lower a number of cases, a size or a limit to save time. That number is what the test checks.
- **Only a random test covers it.** What that tries is down to chance and to its generator, which can change. An example keeps its case.
- **You would have written it another way.**

Write down each candidate, with the lines or the time that you expect to save. Estimate the time from the code: most tests here take a few
milliseconds, so only work that is plainly slow can save a second. Take off the lines that a new table adds, because an extra column can
spread each row over several lines. **Finish here unless they save at least 20 lines or one second together.** Less than that is not worth a
review and a full set of checks. Never add a small change only to reach it.

## 4. Set up

Make a worktree from `origin/main` on a new branch, with your harness's own tool if it has one, and remove it with the same tool. Never edit
the checkout that you started in. In the worktree, run `pnpm install --frozen-lockfile`.

Run the file with `just test tests/<name>.test`, because a shorter pattern can match other files too. Write down the number of tests, the
`Time` that Jest prints and the number of lines. If a test fails before you change anything, undo the setup and finish. Never remove or
weaken a failing test.

## 5. Change the file

**Change only the file that you picked.** Never touch `src`, another test file, shared test code, a document or anything else. If a change
needs one of those, leave the test alone.

Keep the whole change under 300 changed lines, counting both added and removed ones. That is the limit in the merge policy. If there is more
to do, do the most useful part.

### Measure the saving first

**Draft the whole edit, run `dprint fmt` on the file, and count the lines before you prove anything.** If it is meant to save time, run the
file too, and compare the `Time`. Proofs are the costly part, and formatting often takes back half of what you expected to save. If the
draft saves less than [step 3](#3-look-for-something-worth-changing) asks for, undo the setup and finish. Then make the removals again one
at a time, each with its proof.

### Merge tests into a table

Keep every input, and every assertion on it, as strict as it was. The same input in two tests can become one row. A test that loses an input
or an assertion is a removal, and needs [the proof](#remove-a-test) below.

- **Name each row for what it expects,** as well as for its input.
- **Put a looser assertion before a stricter one on the same value.** Otherwise the looser one can never fail.
- **Do not share anything that a test changes.** One test could then hide a mistake from the next.

### Remove a test

**A green `lost-checks` is needed, but proves nothing.** In [a trial](../decisions/2026-12-31-judge-test-changes-with-mutants-and-an-agent.md), 30 edits lost no mutant, and 11 of them had lost a real
check.

Remove one test at a time, and prove each removal before you start on the next. Two tests can each look spare only because of the other.

1. **List everything that the test checks.** Go through each assertion, and through each thing that its input has and other inputs do not.
   An error's code, `stage`, `target` and `cause` are four things. A value and its unit are two, and the number of requests is one more.
   Include what a shared helper checks, such as the `name` and `action` in `refusal`.
2. **For each thing, name the test that still checks it.** It must be in the version that you have now, with every earlier removal made.
3. **For each thing, plant a bug that breaks it,** in a copy as below. Make it a mistake that a later change could really make, and as
   narrow as you can: a bug that breaks everything shows nothing about this one check. Run both tests. **Both must fail, and each on the
   assertion that you mean.**
4. **If one thing has no such test or no such bug, keep the test.** Do not add the missing check to another test to make room.

Plant bugs only in a copy, so that `src` in the worktree never changes. This makes one, without the bugs from the last one:

```sh
copy="$(mktemp -d)" && git ls-files -z | tar -c --null -T - | tar -x -C "$copy" && ln -s "$PWD/node_modules" "$copy/node_modules"
```

**To run both tests at once,** save the file as it was on `origin/main` in the copy under a new name, such as `tests/before.test.ts`. This
also does the first check below in the same run, once the change is final.

Edit `src` there, and run `node --run test -- tests/before.test tests/<covering file>.test -t '<old name>|<covering name>'` in the copy. The
covering file is the one that you picked, unless the test is in another. `-t` takes a regular expression, so check that it ran both tests.
When `toThrow` gets the wrong error, Jest shows the line in `src` that threw, so look for the assertion in the stack trace.

### Check the result

1. **Plant every bug again, one at a time, in a copy of the final version.** The test that you named for it must still fail.
2. Run `just fmt`, and then `just check`.
3. Run the file again, and write down the same three numbers as before.
4. Read the whole diff. If it no longer saves what step 3 asks for, undo the setup and finish.

If a check fails because of your change, fix it once. If it fails again, undo the setup and finish.

## 6. Open the pull request

Commit only the file, by name, and push the branch. Open a **draft**. Its title starts with `test(tidy):`, because step 1 finds it by that,
and ends with `[N/A]`. Give the commit the same subject, because GitHub uses that on `main` when there is only one commit, and step 2 reads
it there. Never change that start. The text gives:

- What got cheaper, in a sentence or two.
- The number of tests, the lines and the time, before and after.
- **For each removed test: its name, each thing that it checked, and the test and the bug for each.** For each merged test, the table or the
  test that it is now in.
- That an unattended agent opened it, with a link to this file.

The repository is public. Give no name of a private repository or machine, and no path outside this repository.

## 7. Review and land it

**Never hand a test diff to the owner.** The pull request lands, or you close it. One that stays open stops every later run.

1. Run `/workflow-skills:co-review --non-interactive <pull request>`. It also posts the review that `test-review` waits for.
2. Wait until every required check has finished on the last commit: `verify`, `test-integrity`, `lost-checks`, `test-review` and
   `co-review`. One that has not finished after two hours counts as failed.
3. **If anything fails, fix it once,** in one commit, and do steps 1 and 2 again. A commit that co-review makes by itself is not your one
   fix. What to do is in ["When `lost-checks` fails"](../verification.md#when-lost-checks-fails) and ["When a test review fails"](../verification.md#when-a-test-review-fails). For a lost check, put the old test back. Do not argue that it was not needed. A job
   that broke for a reason outside this change can be run again, and that counts as the fix.
4. **If anything fails again,** close the pull request with a comment that says why, delete its branch, and finish.
5. Mark it ready. If you were told to go on although agent landing is off, finish here.
6. Run the lander, `scripts/land-pr.sh <number>` in the `workflow-skills` plugin. It lands the pull request, or prints why it holds. Treat a
   hold like a failed check. Never merge in any other way.

If you cannot run the review or the lander at all, close the pull request and say so.

## 8. Report

**To finish,** remove every copy that you made. Remove the worktree and its local branch too, unless the pull request is still open. Then
end with a short report, and stop:

- The file, and how it was picked.
- What changed: the number of tests, the lines and the time, before and after, and the link. **Or that nothing was worth changing,** with
  each candidate that you dropped and why.
- For each review or check that failed: what it said, whether it was right, and what you did.
- Anything in these instructions that was wrong or unclear.
