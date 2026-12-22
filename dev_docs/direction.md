# What should survive an API change?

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
| Revision of A                                  | Start with a verified mapping. Skip intermediate releases, inspect the current contract and repair only affected selections. Refuse a change in meaning. |
| First switch to B                              | Keep the same requirement. Start without a translation table. An identical ID in A and B supplies no evidence of equivalence.                            |
| Return to A, then revisit B after a change     | Reuse each provider's own verified history. Exercise A → B → A and a separate B revision.                                                                |
| Evidence disappears                            | Try the same request without IDs and with conflicting scopes. Accept a unique justified mapping, or refuse before dispatch.                              |
| New capability while existing reads still work | Separately test whether an unchanged host can discover and offer a compatible new read without waiting for an error.                                     |

The [current library](../README.md) implements synchronous resolution against supplied contracts.
It has no live discovery service, persistent cache, feature browser or automatic catalog escalation.
The [weather example](../example/index.tsx) demonstrates repeated local reads. It cannot establish
that an installed app survives arbitrary upgrades.

## What each party supplies

1. **Caller.** Describe the operation, authorized providers, input roles, accepted labels,
   output names, scopes and representations independently of wire paths. A separate installed
   mapping can provide a starting point. A manually supplied mapping faces the same checks.
2. **Publisher.** Change the revision when the contract changes. Keep the operation, input role
   and measure identities distinct from their wire names. Within an issuer and element kind,
   retain identity through editorial changes and signal incompatible meaning changes. Cladogen
   currently requires equal meaning versions. Repeated occurrences need independent placement
   evidence. A publisher that silently reuses an ID for a different meaning can defeat these checks.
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

Compatibility comes first. Discovery of new features, typed presentation, personalization and
sync are separate host questions. A repaired mapping gives no authority to rearrange a saved
view, broaden access or write data.

See [earlier experiments](research/2026-12-22-binding-evidence.md) and the
[transfer audit](research/2026-12-22-transfer-audit.md) for the limits of the evidence.
