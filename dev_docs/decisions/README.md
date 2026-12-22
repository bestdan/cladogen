---
created: 2026-09-13
purpose: conventions for this directory
source: bestdan/agent-guidance dev_docs/decisions/README.md
---

# Decisions

One decision per file: what was decided, why, and what would reopen it. A
decision record is reference material for the future reader who is about to
revisit the choice. It is not guidance for the reader who wants to know what
to do today; that reader gets a convention, which is the live file the
decision supports.

The format is an architecture decision record (ADR) in the sense
[Nygard](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
gave it, with the consequences and confirmation sections
[MADR](https://adr.github.io/madr/) adds. The evidence behind the choices in
this file is in `dev_docs/research/2026-09-13-adr-and-design-templates.md` in
`bestdan/agent-guidance`.

## When to write one

Write a decision when a choice has a reason worth keeping and someone could
plausibly want to reverse it later. The sharpest test is the reader in a year
who asks "why is it like this?" and would otherwise have to guess. A choice
that the code makes obvious, or that nobody would revisit, needs no record.

A design that lands produces decisions: each choice the design argued for
becomes one record, written when the design is deleted (see
`../designs/README.md`). A decision can also stand alone, when the choice
was small enough to make without a design.

## What is in one

- **Context.** The forces at play, stated neutrally: the constraint, the
  measurement, the failure that prompted this. Enough that a reader can tell
  whether the forces still hold.
- **Decision.** What was chosen, in the active voice. One paragraph.
- **Consequences.** What follows, good and bad, each tied to the context.
  "Good, because …", "Bad, because …".
- **Revisit when.** The evidence that would reopen this: a measurement
  crossing a line, a dependency going away, a constraint lifting. This is the
  section that makes the record useful later, so it is required, and "never"
  is an acceptable answer only with a reason.
- **Confirmation.** How the decision is held up: a test, a hook, a review
  rule, or nothing. Optional, but say "nothing" rather than omitting it, so a
  future reader knows the decision rests on convention alone.
- **Alternatives**, when they were live: one line each on what was rejected
  and why. Optional; a decision made against no real alternative has none.

Aim for one page. A decision that needs more is usually carrying a design,
and the design belongs in `../designs/` while it is proposed.

## Naming and front matter

`YYYY-MM-DD-<slug>.md`, kebab-case. The date is when the decision was taken
and matches `created`. Dates rather than MADR's `NNNN-` numbers, because the
date is the sort key everywhere else under `dev_docs/` and a number adds a
second sequence to keep unique.

A record that carries artifacts — the script that measured something, the
capture it read, the numbers it produced — becomes `YYYY-MM-DD-<slug>/` with
the decision as its `README.md` and the artifacts under `references/`. The rules
above are unchanged; the date moves to the directory. `dev_docs_layout.md` at
the plugin root has the shape and what does not belong there.

The fields are unchanged; a relative path inside one is not. It resolves from
a file one level deeper, so `convention: ../conventions.md` becomes
`../../conventions.md`, and `supersedes:`/`superseded_by:`, which name a
sibling record by bare filename, become `../<name>.md`.

```yaml
---
created: 2026-09-13
status: accepted # accepted | superseded | deprecated
supersedes: 2026-08-01-old-name.md # when this replaces an earlier decision
superseded_by: 2026-10-02-newer-name.md # set on the old record when replaced
convention: ../conventions.md # the live file this decision supports, if any
---
```

A decision is written once it is taken, so `accepted` is the starting state
and there is no `proposed`. A choice that is still open is a design.

## Lifecycle

A decision is never rewritten. Three changes are allowed, and only these:

- **Superseding.** A new decision replaces this one: the new record carries
  `supersedes:`, this one gets `status: superseded` and `superseded_by:`. The
  rest of this file stays as written.
- **Deprecating.** The decision no longer applies and nothing replaces it:
  `status: deprecated` plus a dated callout at the top saying why.
- **A dated callout** for information that arrived after the decision and
  does not change it: `> [!NOTE] 2026-10-02: …`.

Which one applies: if a reader who acted on this record would now do
something different, supersede or deprecate. Otherwise a callout.

One edit sits outside the rule, because this repo is public: a private repo's
name, or a path, script, issue or PR inside one, is replaced with a
description of it ("a private repo", "a PR-body guard"). The record keeps its
meaning and gets no callout. The name stays in the git history.

A second edit sits outside the rule, because the record keeps its meaning:
a relative link whose target has been deleted, usually a design that
graduated, becomes the bare name in backticks followed by "deleted on
graduation" or the like. The layout checker fails a link that does not
resolve and does not follow a name in backticks.

A third edit sits outside the rule for that reason too: markup the layout
checker rejects is fixed without changing what the record says. A second `#` heading becomes `##`, and
a link-shaped quotation that is not a link of this record (replacement text
quoted for another file, a `[…](…)` placeholder) goes in a code span.

## Template

```markdown
---
created: YYYY-MM-DD
status: accepted
convention:
---

# <Short title naming the problem and the choice>

## Context

<The forces: constraints, measurements, the failure that prompted this.>

## Decision

<What was chosen, active voice, one paragraph.>

## Consequences

- Good, because <effect, tied to the context>.
- Bad, because <cost, tied to the context>.

## Revisit when

- <The evidence that reopens this.>

## Confirmation

<The test, hook, or review rule that holds this up, or "nothing".>

## Alternatives

- **<Option>:** <why not, one line.>
```
