# Project direction

Where Cladogen is going, how far away that is, and how to tell whether it is worth it. For what it is and how it works today, read
the [overview](overview.md) first.

## The north star

This is the ambition, and we may not reach all of it. Use it to choose between options. It does not describe
[what the library does today](#how-far-away-it-is).

**What Cladogen is for.** An app reads a publisher's contract and can use the API straight away, as an AI agent would.
Unlike an agent, it is fast, gives the same answer every time and needs no AI model to read a value. It saves what it learned
and reuses it until the contract changes. Then the app adapts by itself, with no code to edit and no update to install.

It should read most of an API, from [publishers who cooperate](decisions/2026-12-25-aim-for-publishers-that-cooperate/README.md),
starting with people who own both the server and the app.

**It finds new things too.** Cladogen lists what a contract offers, and the app or the person using it chooses. When a
weather service adds wind gusts, an installed app can offer "Wind gust, km/h", and it works once picked. Cladogen never
decides by itself that a new field is wanted, and never swaps one in for an old one.

**When it is unsure.** An agent guesses. Cladogen adapts as far as the contract's evidence goes, then refuses. A refusal has
a cost: someone sees a gap where a number was. So it should withhold as little as possible, say what is missing, and be
something the publisher can fix without an app update. If the contract already held the answer, the refusal is Cladogen's
fault.

**What it refuses to become.** A generated client that is rebuilt for every API change. A mapping file that someone
maintains. A tool that guesses.

### Test a decision against it

Each answer should be yes. A no is a reason to look for another option, or to say why the cost is worth it.

1. If the API changes but the values mean the same, does the installed app keep working?
2. Does Cladogen use what the contract already says, instead of asking someone to repeat it?
3. Can an app read one more field without someone describing that field by hand?
4. When the evidence runs out, does it refuse instead of guessing?
5. Can the publisher fix a refusal without an app update?

For example, making an app fill in every `$ref` before a read fails the second question, because the contract already says
what each one points to.

### How far away it is

On 2027-01-01, an app can [list what a reply holds](usage.md#list-what-a-reply-holds) and
[list what a calculation needs](usage.md#list-what-a-calculation-needs) for a known operation.

- **[Nothing learned is saved](publisher-contract.md#what-a-session-remembers).** A session follows a
  renamed label by its ID. After a restart, it follows the rename if the publisher
  [lists the earlier label](publisher-contract.md#earlier-labels) and the app's version of Cladogen reads the list.
- **Harmless changes can stop a read.** A field, a parameter or a path can move
  [into a shared definition](publisher-contract.md#a-shared-definition), but listing a parameter on the path instead of the operation
  [refuses the read](publisher-contract.md#everything-else-in-the-document).
- **A refusal can withhold too much.** If one output of a read is missing,
  [the others are refused with it](usage.md#when-something-was-removed).
- **Only [numbers with a unit, text that lists its values](publisher-contract.md#always-required), and
  [whole lists whose rows hold those](publisher-contract.md#a-list-that-can-be-read) can be read.** Free text, booleans
  and dates [come in stages](decisions/2026-12-25-read-kinds-of-field-in-stages.md).

## What should survive an API change?

Cladogen asks how little a publisher must promise for an unchanged client to keep reading the
right data. The second question is who maintains that promise. Moving every client patch into a
publisher catalog might save app releases while increasing total work.

## The target

A weather app asks for observed precipitation at one station over a specific hour in millimetres.
The provider moves the field, renames the station parameter and adds a forecast with the same unit.
The app should either recover the observation with evidence or explain why it cannot. A plausible
number at the old path is insufficient. The provider owns calculations. The client owns the
meaning of the request, authorization and checks on the result.

| Change                                         | What success would look like                                                                                                                             |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New contract version of A                      | Start with a verified mapping. Skip intermediate releases, inspect the current contract and repair only affected selections. Refuse a change in meaning. |
| First switch to B                              | Keep the same requirement. Start without a translation table. An identical ID in A and B supplies no evidence of equivalence.                            |
| Return to A, then revisit B after a change     | Reuse each provider's own verified history. Exercise A → B → A and a separate contract version of B.                                                     |
| Evidence disappears                            | Try the same request without IDs and with conflicting scopes. Accept a unique justified mapping, or refuse before dispatch.                              |
| New capability while existing reads still work | An unchanged host can list and offer a compatible new read without waiting for an error. Cladogen never adds or swaps in a read by itself.               |

The [current library](usage.md) resolves reads against supplied contracts. Hosts can use synchronous providers or supply
asynchronous discovery and dispatch to `readAsync`. The library has no discovery service or automatic catalog escalation.
[How far away it is](#how-far-away-it-is) lists the other gaps.
The [weather example](../example/index.tsx) demonstrates repeated local reads. It cannot establish
that an installed app survives arbitrary upgrades.

## What each party supplies

1. **Caller.** Describe the operation, authorized providers, input roles, accepted labels,
   output names, scopes and representations independently of wire paths. A separate installed
   mapping can provide a starting point. A manually supplied mapping faces the same checks.
   This is for a read the caller knows in advance. A reply field picked from the list can take its label, scope,
   and unit or values from the contract. The caller would still supply its authorized providers
   and input values.
2. **Publisher.** Meet the [publisher contract](publisher-contract.md): a new contract version for every contract change,
   unambiguous labels and units, a scope for any fixed condition, and strict rules for any ID it chooses to publish. A
   publisher that silently reuses an ID for a different meaning can defeat these checks.
3. **Resolver.** Distinguish the proposed binding from the evidence that authorizes it.
   `proof.outputs` names the basis for each selection. It does not establish that the underlying
   measurement is accurate. A useful diagnostic should also explain any unresolved ambiguity.
4. **Host.** Own permission changes and presentation. Verify that saved choices and incoming
   values agree on meaning, interval and unit before displaying a comparison, even in a fallback
   table. Permission cannot resolve ambiguous semantics.

## What would count as progress?

Compare a conventional maintained client, a fixed mapping and deterministic resolution on the
same independently authored changes. Vary one source of evidence at a time, from ordinary
descriptions to provider IDs, explicit scope and optional catalog aliases. Separate newly solvable
cases from improvements on cases already solvable. A cold run against B checks for leakage from A.
Only same-provider changes can test the benefit of an installed prior.

Count correct recoveries, wrong or unjustified acceptances, and unnecessary refusals separately.
Measure discovery and lookup bytes, ordinary reads requiring assistance, publisher effort, client
maintenance and review time. Include the cost of preserving compatibility at the provider. An
unchanged mapping alone is a weak baseline for estimating releases avoided.

Keep ordinary reads deterministic. If public evidence remains hard to interpret, first establish
that a developer can resolve it from that evidence. A future comparison could test a developer
authoring tool that proposes declarative bindings for review. It would need the same validator
and a measured advantage over deterministic alternatives. No model is required or bundled.

Compatibility comes first. Listing what a contract offers is Cladogen's job. Which new reads to offer, how
to present them, personalization and sync are questions for the host. A repaired mapping gives no authority
to rearrange a saved view, broaden access or write data.

See [earlier experiments](research/2026-12-22-binding-evidence.md) and the
[transfer audit](research/2026-12-22-transfer-audit.md) for the limits of the evidence.
