// Mistakes that the tests must notice. scripts/test-integrity.mjs plants each one in a throwaway copy of
// the library and fails unless a test fails. dev_docs/verification.md says how to add or repair one.
//
// Each entry names the document whose rule the mistakes break. A mistake is a name, a file in src, and
// pairs of source text and its replacement. The text must occur exactly once.

const cacheKey = 'proposer === propose ? general : single';
const checkBeforeDispatch = 'return { parts, checked: validate(caller, doc, prior, binding) };';
const newEntry = 'meanings: checked.identities,\n          };';
const revalidate = 'const checked = validate(entry.caller, doc, state.prior, binding);';
const learn = 'for (const [id, meaning] of checked.identities) prior.set(id, meaning);';
const store = 'for (const [key, entry] of parts) entries.set(key, entry);';
const decode = 'const values = checked.decode(reply.body);';
const keepEntry = 'else state.entries.set(key, entry);';
const refuse = 'state.rejected.add(lookup);\n      throw error;';
const refuseUnexpected = error => `state.rejected.add(lookup);
   if (!(error instanceof ReadError)) throw ${error};
   throw error;`;
const permission = `if (!caller.allowedProviders.includes(name)) {
      throw new ReadError('permission_denied', 'request'`;
const dispatchFailed = "'dispatch failed', { cause }";

export const plantedBugs = [
  {
    rule: 'README.md',
    bugs: [
      ['a forecast is accepted as an observation', 'evidence.ts', [
        'named.filter(({ item }) => context(c, get, item) === wanted.scope)',
        'named',
      ]],
      ['a path value is not encoded', 'engine.ts', ['encodeURIComponent(value)', 'value']],
      ['input values leak into a catalog query', 'catalog.ts', [
        'inputs: Object.fromEntries(',
        'inputs: c.inputs, ignored: Object.fromEntries(',
      ]],
    ],
  },
  {
    rule: 'dev_docs/publisher-contract.md',
    bugs: [
      ['a wrong unit is accepted', 'evidence.ts', [
        " && item.leaf.description === 'Unit: ' + wanted.unit",
        '',
      ]],
      ['a unit that only starts like the wanted one is accepted', 'evidence.ts', [
        "item.leaf.description === 'Unit: ' + wanted.unit",
        "item.leaf.description.startsWith('Unit: ' + wanted.unit)",
      ]],
      ['a wrong output type is accepted', 'evidence.ts', [
        'item.leaf.type === wanted.type && ',
        '',
      ]],
      ['an optional parameter is accepted', 'evidence.ts', ['&& p.required\n', '\n']],
      ['spacing in a label matters', 'evidence.ts', [".replace(/\\s+/g, ' ')", '']],
      ['contradictory scopes take the first', 'evidence.ts', ['scopes.size === 1', 'scopes.size']],
      ['any enclosing object names the scope', 'evidence.ts', [
        '[get.description, path.at(-2)]',
        '[get.description, ...path.slice(0, -1)]',
      ]],
      ['a duplicate operation ID is accepted', 'engine.ts', [
        'if (Object.values(doc.paths).filter(p => p.get.operationId === b.operationId).length !== 1)',
        'if (false)',
      ]],
      ['facts from another provider are accepted', 'engine.ts', [
        ' || facts.some(f => f.provider !== title)',
        '',
      ]],
      ['a catalog uses facts from another provider', 'catalog.ts', [
        'f.provider !== doc.info.title || ',
        '',
      ]],
      ['a catalog uses facts from another revision', 'catalog.ts', [
        ' || f.revision !== doc.info.version',
        '',
      ]],
      ['a fact with another meaning version is trusted', 'evidence.ts', [
        ' && f.version === identity.version',
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/verification.md',
    bugs: [
      ['a refresh restamps entries without revalidating them', 'session.ts', [
        revalidate,
        'const checked = { identities: entry.meanings };',
      ]],
      ['a failed refresh leaves the old publication usable', 'session.ts', [
        'state.doc = undefined;',
        '',
      ]],
      ['permission is checked only when the read starts', 'session.ts', [
        "if (!caller.allowedProviders.includes(name)) {\n        throw new ReadError('permission_denied', 'validate'",
        "if (false) {\n        throw new ReadError('permission_denied', 'validate'",
      ], [
        'if (JSON.stringify(caller) !== JSON.stringify(c)) {',
        'if (false) {',
      ], [
        checkBeforeDispatch,
        checkBeforeDispatch.replace('(caller,', '(c,'),
      ]],
      ['any reply that names a revision is accepted', 'session.ts', [
        'reply?.revision !== doc.info.version',
        '!reply?.revision',
      ]],
      [
        'history is updated before the reply decodes',
        'session.ts',
        [learn, ''],
        [decode, learn + decode],
      ],
      [
        'every provider shares one history',
        'session.ts',
        [
          'const providers = new Map<string, State>();',
          'const providers = new Map<string, State>(); const shared: Prior = new Map();',
        ],
        ['prior: new Map(), entries', 'prior: shared, entries'],
      ],
    ],
  },
  {
    rule: 'dev_docs/read-failures.md',
    bugs: [
      ['missing permission is reported after an empty request', 'session.ts', [
        permission,
        `if (!caller.outputs.length) {
           throw new ReadError('invalid_request', 'request', 'missing selection');
         }
         ${permission}`,
      ]],
      ['proposal skips the provider permission', 'propose.ts', [
        'if (!c.allowedProviders.includes(doc.info.title))',
        'if (false)',
      ]],
      ['validation skips the provider permission', 'engine.ts', [
        'if (!c.allowedProviders.includes(title))',
        'if (false)',
      ]],
      ['an unsupported media type is accepted', 'evidence.ts', [
        "c.mediaType !== 'application/json' || ",
        '',
      ]],
      ['a repeated output name is accepted', 'engine.ts', [
        ' || new Set(c.outputs.map(w => w.name)).size !== c.outputs.length',
        '',
      ]],
      ['two inputs may fill one parameter', 'engine.ts', ['if (used.has(p))', 'if (false)']],
      ['one measurement may answer two outputs', 'engine.ts', [
        'if (choice.key && measured.has(place))',
        'if (false)',
      ]],
      ['a publication for another provider is accepted', 'session.ts', [
        'doc?.info?.title !== name || !doc.info.version',
        '!doc?.info?.version',
      ]],
      ['validation accepts a publication without a revision', 'engine.ts', [
        "if (!version) refuse('invalid_publication', 'missing publication revision');",
        '',
      ]],
      ['conflicting meaning versions in one read are accepted', 'engine.ts', [
        'if (previous.version !== identity.version)',
        'if (false)',
      ]],
      ['one query name for two inputs is accepted', 'engine.ts', [
        'if (query.has(p.name))',
        'if (false)',
      ]],
      ['a parameter with no place in the route is dropped', 'engine.ts', [
        "if (p.in !== 'path' || !path.includes('{' + p.name + '}'))",
        'if (false)',
      ]],
      ['an undeclared route parameter is sent', 'engine.ts', [
        'if (/[{}]/.test(path))',
        'if (false)',
      ]],
      ['a wrong input type or format is accepted', 'evidence.ts', [
        'p.schema.type === input.type && p.schema.format === input.format',
        'true',
      ]],
      ['a required input the caller lacks is ignored', 'engine.ts', [
        'if (used.size !== get.parameters.length)',
        'if (false)',
      ]],
      ['a binding for another provider is accepted', 'engine.ts', ['b.provider !== title || ', '']],
      ['a binding for another revision is accepted', 'engine.ts', [
        'b.revision !== version || ',
        '',
      ]],
      ['facts from another revision are accepted', 'engine.ts', [
        ' || facts.some(f => f.revision !== version)',
        '',
      ]],
      ['a reply value that is not a number is returned', 'engine.ts', [
        "value !== null && (typeof value !== 'number' || !Number.isFinite(value))",
        'false',
      ]],
      ['null is treated as a failure', 'engine.ts', ['value !== null && (typeof', '(typeof']],
      ['zero is treated as a failure', 'engine.ts', ['!Number.isFinite(value)', '!value']],
      ['a conflict the caller caused is blamed on the publisher', 'evidence.ts', [
        "claimedTwice ? 'invalid_request' : 'invalid_publication'",
        "'invalid_publication'",
      ]],
      ['a failed refresh is not reported as dispatched', 'errors.ts', [
        " || stage === 'refresh'",
        '',
      ]],
      ["the provider's error text is in the message", 'session.ts', [
        dispatchFailed,
        dispatchFailed.replace("'dispatch failed'", 'String(cause)'),
      ]],
      ["the provider's error is enumerable", 'errors.ts', [
        'configurable: true,',
        'configurable: true, enumerable: true,',
      ]],
      ['a catalog hides an unexpected exception', 'catalog.ts', ['throw error;', 'return null;']],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-share-bindings-across-input-values.md',
    bugs: [
      ['a hit resends the first request', 'session.ts', [
        '...checked.request,',
        '...(parts[0][1].request ??= checked.request),',
      ]],
      [
        'a hit is checked against the evidence it was proposed from',
        'session.ts',
        [newEntry, 'meanings: checked.identities, doc, prior: copyPrior(prior) };'],
        [
          '{ ...entry, binding, meanings: checked.identities }',
          '{ ...entry, binding, meanings: checked.identities, doc, prior: copyPrior(state.prior) }',
        ],
        [
          checkBeforeDispatch,
          `const { doc: then = doc, prior: known = prior } = parts[0][1];
           return { parts, checked: validate(caller, then, known, binding) };`,
        ],
      ],
      ['a hit fills in the live values without checking them', 'session.ts', [
        checkBeforeDispatch,
        `if (!reused) ${checkBeforeDispatch}
         const roles = Object.entries(caller.inputs);
         const inputs = Object.fromEntries(roles.map(([role, i]) => [role, { ...i, value: '~' + role }]));
         const checked = validate({ ...caller, inputs }, doc, prior, binding);
         const fill = (text, encode) =>
           roles.reduce((t, [role, i]) => t.replace('~' + role, () => encode(i.value)), text);
         const path = fill(checked.request.path, encodeURIComponent);
         const query = Object.fromEntries(
           Object.entries(checked.request.query).map(([name, v]) => [name, fill(v, String)]));
         return { parts, checked: { ...checked, request: { ...checked.request, path, query } } };`,
      ]],
      [
        'a hit is trusted for any requirement with the same output label',
        'session.ts',
        [`JSON.stringify(${cacheKey})`, 'wanted.label'],
        [newEntry, 'meanings: checked.identities, doc, prior: copyPrior(prior) };'],
        [revalidate, 'const checked = { identities: entry.meanings };'],
        [
          checkBeforeDispatch,
          `if (!reused || parts.length > 1) ${checkBeforeDispatch}
           const { caller: made, doc: then, prior: known } = parts[0][1];
           return { parts, checked: validate(
             { ...made, inputs: caller.inputs }, { ...then, info: doc.info }, known, binding) };`,
        ],
      ],
      ['the key is the output label alone', 'session.ts', [
        `JSON.stringify(${cacheKey})`,
        'wanted.label',
      ]],
      ['the key omits values for a custom proposer too', 'session.ts', [cacheKey, 'general']],
      ['the key keeps values for the built-in proposer', 'session.ts', [cacheKey, 'single']],
      ['an entry displaced by a learned ID is refused', 'session.ts', [
        'if (reused && error',
        'if (false && error',
      ]],
      ['the placeholder value is unsafe in a path', 'session.ts', ["value: 'any'", "value: '..'"]],
      [
        'a binding is cached before the reply decodes',
        'session.ts',
        [store, ''],
        [decode, store + decode],
      ],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-bound-remembered-refusals.md',
    bugs: [
      ['a refused read is remembered without its values', 'session.ts', [
        'const lookup = JSON.stringify(c);',
        'const lookup = JSON.stringify(withoutValues(c));',
      ]],
      ['refused reads are remembered without limit', 'session.ts', [
        'state.rejected.size < maxRejected && ',
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-one-failure-code-per-remedy.md',
    bugs: [
      ['a refusal names the wrong stage', 'engine.ts', [
        "ReadError(code, 'validate', reason",
        "ReadError(code, 'propose', reason",
      ]],
      ["an unsafe station gets the publisher's code", 'engine.ts', [
        "refuse('invalid_request', 'unsafe path input'",
        "refuse('invalid_publication', 'unsafe path input'",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-refuse-ties-between-known-measures.md',
    bugs: [
      ['any tie takes the proposed candidate', 'engine.ts', [
        'if (choices.length !== 1) {',
        'if (false) {',
      ]],
      ['a tie between known IDs takes the proposed candidate', 'engine.ts', [
        'if (choices.length !== 1) {',
        "if (choices.length !== 1 && selected.basis !== 'id') {",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-revalidation-faults-keep-their-entry.md',
    bugs: [
      ['a fault evicts the entry', 'session.ts', [keepEntry, '']],
      ['a fault counts as an eviction', 'session.ts', [
        'if (error instanceof ReadError) counts.evictions++;',
        'counts.evictions++;\nif (error instanceof ReadError) ;',
      ]],
      ['a fault fails the refresh', 'session.ts', [keepEntry, 'else throw error;']],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-unexpected-exceptions-stay-unwrapped.md',
    bugs: [
      ['an unexpected exception is replaced by a copy', 'session.ts', [
        refuse,
        refuseUnexpected('new error.constructor(error.message)'),
      ]],
      ['an unexpected exception becomes provider_failed', 'session.ts', [
        refuse,
        refuseUnexpected(
          "new ReadError('provider_failed', 'validate', 'internal', { cause: error })",
        ),
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-23-keep-published-ids-optional.md',
    bugs: [
      ['one ID on two elements is accepted', 'engine.ts', [
        'if (selected.repeated)',
        'if (false)',
      ]],
      ['a changed meaning version is accepted', 'evidence.ts', [
        'known && known.version !== identity?.version',
        'false',
      ]],
      ['a known ID under another meaning falls back to its label', 'evidence.ts', [
        'if (inScope(item) && (supported || labels.includes(normalize(label)))) {',
        'if (false) {',
      ]],
      ['an element without an ID is refused', 'engine.ts', [
        'if (selected.repeated)',
        'if (!selected.identity || selected.repeated)',
      ]],
    ],
  },
];
