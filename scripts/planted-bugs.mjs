// Mistakes that the tests must notice. scripts/test-integrity.mjs plants each one in a throwaway copy of
// the library and fails unless a test fails. dev_docs/verification.md says how to add or repair one.
//
// Each entry names the document whose rule the mistakes break. A mistake is a name, a file in src, and
// pairs of source text and its replacement. The text must occur exactly once. dev_docs/promises.md names some of these,
// so change a name there too.

const cacheKey = 'proposer === propose ? general : single';
const checkBeforeDispatch = 'return { parts, checked: validate(caller, doc, prior, binding) };';
const newEntry = 'meanings: checked.identities,\n        };';
const revalidate = 'const checked = validate(entry.caller, doc, state.prior, binding);';
const learn = 'for (const [id, meaning] of checked.identities) prior.set(id, meaning);';
const store = 'for (const [key, entry] of parts) entries.set(key, entry);';
const decode = 'const values = checked.decode(reply.body);';
const keepEntry = 'else if (!updating) state.entries.set(key, entry);';
const refuse = '      state.rejected.add(lookup);\n      throw error;\n    }\n    // Taken now';
const refuseUnexpected = error => `      state.rejected.add(lookup);
   if (!(error instanceof ReadError)) throw ${error};
   throw error;
    }
    // Taken now`;
const permission = `if (!caller.allowedProviders.includes(name)) {
      throw new ReadError('permission_denied', 'request'`;

export const plantedBugs = [
  {
    rule: 'dev_docs/promises.md',
    bugs: [
      ['a request with a query is sent as a POST', 'engine.ts', [
        "method: 'GET', path, query",
        "method: query.size ? 'POST' : 'GET', path, query",
      ]],
      ['a moved field is looked for only in its old place', 'session.ts', [
        'if (error instanceof ReadError) counts.evictions++;',
        'if (error instanceof ReadError) state.entries.set(key, { ...entry, binding });',
      ], [
        'if (reused && error',
        'if (false && error',
      ]],
      ['a known ID does not find a renamed field', 'evidence.ts', [
        'const trusted = !taken && ',
        'const trusted = named && !taken && ',
      ]],
      ['a listed label is ignored', 'evidence.ts', [
        'const historical = !!earlier?.length;',
        'const historical = false;',
      ]],
      ['a current label wins a tie with an earlier one', 'evidence.ts', [
        'eligible.length ? eligible : scoped.map(',
        "eligible.length ? eligible.filter(match => match.basis !== 'earlier' || !eligible.some(other => other.basis === 'label')) : scoped.map(",
      ]],
      ['a list on a replaced title selects', 'document.ts', [
        'const nearest = parts.find(part => text(part[key]) !== undefined);',
        "const nearest = (key === 'title' && parts.find(part => text(part.title) !== undefined && earlierLabels(part))) || parts.find(part => text(part[key]) !== undefined);",
      ]],
      ['a list in a branch of the chosen field is left out of a tie', 'evidence.ts', [
        'const historical = hasHistory(chosen.at);',
        'const historical = chosen.earlier !== undefined;',
      ]],
      ['the history of an object behind a 3.0 reference competes', 'document.ts', [
        "(group ? {} : labelHistory([last], [last], 'title'))",
        "labelHistory([last], [last], 'title')",
      ]],
      ['a session learns a shared label that a definition lists', 'evidence.ts', [
        'says(said.titles) && hasHistory(item.at)',
        'says(said.titles) && item.earlier !== undefined',
      ]],
      ['a session learns a listed label that a split description shares', 'evidence.ts', [
        'says(said.earlier) || ',
        '',
      ]],
      ['a scope that only a part states hides a tie', 'evidence.ts', [
        '|| scopes.includes(wanted.scope)',
        '',
      ]],
      ['a label in a condition is left out of a tie', 'document.ts', [
        '...refinements.flatMap(key => part[key]),',
        '...combinations.flatMap(key => part[key]),',
      ]],
      ['a title in a split description is left out of a tie with an earlier label', 'evidence.ts', [
        '...historical ? said.titles : []',
        '',
      ]],
      ['a field that two schemas of its object describe is left out of a tie', 'evidence.ts', [
        '(parts.length > 1 || parts[0].split !== undefined)',
        'parts[0].split !== undefined',
      ]],
      ['a map at the root of a reply is left out of a tie', 'evidence.ts', [
        'at !== fields[0].at && parts.some(',
        'parts[0].path.length > 0 && parts.some(',
      ]],
      ['a list beside an object is left out of a tie', 'document.ts', [
        'earlier: values.flatMap(',
        'earlier: values.length < schemas.size ? [] : values.flatMap(',
      ]],
      ['a read with a stale reply is sent again', 'session.ts', [
        "throw new ReadError('stale_reply', 'dispatch', 'stale contract version');",
        'return read(name, source, caller);',
      ]],
      ['a request that failed is sent again', 'session.ts', [
        "throw new ReadError('provider_failed', 'dispatch', 'dispatch failed', { cause });",
        `reply = source.dispatch({
        ...selected.checked.request, provider: name, expectedContractVersion: doc.info.version });`,
      ]],
      ['a refusal repeats the request that failed', 'session.ts', [
        "'dispatch failed', { cause }",
        "'dispatch failed: ' + JSON.stringify(selected.checked.request), { cause }",
      ]],
      ['a refusal repeats a value from the reply', 'decode.ts', [
        "'invalid scalar'",
        "'invalid scalar ' + value",
      ]],
    ],
  },
  {
    rule: 'README.md',
    bugs: [
      ['an output with another scope is accepted', 'evidence.ts', [
        'named.filter(({ item }) => context(c, operation, item) === wanted.scope)',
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
        ' && item.units.has(wanted.unit)',
        '',
      ]],
      ['a unit that only starts like the wanted one is accepted', 'evidence.ts', [
        'item.units.has(wanted.unit)',
        '[...item.units].some(unit => String(unit).startsWith(wanted.unit))',
      ]],
      ['a wrong output type is accepted', 'evidence.ts', [
        'item.type !== undefined && ',
        '',
      ]],
      ['contradictory scopes take the first', 'evidence.ts', [' && !others.length', '']],
      ['an object further out names the scope', 'document.ts', [
        'const nextHolder = same ? holder : name;',
        'const nextHolder = same ? holder : holder ?? name;',
      ]],
      ['a duplicate operation ID is accepted', 'engine.ts', [
        "operationElements('validate', doc).filter(o => o.operationId === b.operationId).length !== 1",
        'false',
      ]],
      ['facts from another provider are accepted', 'engine.ts', [
        ' || facts.some(f => f.provider !== title)',
        '',
      ]],
      ['a catalog uses facts from another provider', 'catalog.ts', [
        'f.provider !== title || ',
        '',
      ]],
      ['a catalog uses facts from another contract version', 'catalog.ts', [
        ' || f.contractVersion !== version',
        '',
      ]],
      ['a fact with another meaning version is trusted', 'evidence.ts', [
        ' && f.version === identity.version',
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-28-read-numbers-in-nullable-objects.md',
    bugs: [
      ['one nullable object lets every parent be null', 'decode.ts', [
        'nullableParents?.includes(depth)',
        'nullableParents',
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
        'distrust(state);\n    return adopt',
        'return adopt',
      ]],
      ['permission is checked only when the read starts', 'session.ts', [
        "if (!caller.allowedProviders.includes(name)) {\n      throw new ReadError('permission_denied', 'validate'",
        "if (false) {\n      throw new ReadError('permission_denied', 'validate'",
      ], [
        'if (JSON.stringify(caller) !== JSON.stringify(c)) {',
        'if (false) {',
      ], [
        checkBeforeDispatch,
        checkBeforeDispatch.replace('(caller,', '(c,'),
      ]],
      ['any reply that names a contract version is accepted', 'session.ts', [
        'named !== doc.info.version',
        '!named',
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
    rule: 'dev_docs/usage.md',
    bugs: [
      ['an overtaken async reply is read with its original contract', 'session.ts', [
        'const current = forOneRead(state.doc!);',
        'const current = named === version ? doc : forOneRead(state.doc!);',
      ]],
      ['an async reply ignores IDs learned while it waited', 'session.ts', [
        '() => select(name, c, c, current, prior, state.entries),',
        '() => current.info.version === version ? selected : select(name, c, c, current, prior, state.entries),',
      ]],
      ['each async read downloads its own contract', 'session.ts', [
        'let shared = state.download;',
        'let shared: Download | undefined;',
      ]],
      ['a failed async download is never forgotten', 'session.ts', [
        'if (!shared.updating && state.doc === before) state.usable = false;\n        throw error;\n      } finally {',
        'if (!shared.updating && state.doc === before) state.usable = false;\n        throw error;\n      }\n      {',
      ]],
      ['a cancelled read still teaches', 'session.ts', [
        'if (signal) stopIfCancelled(signal);\n    ' + learn,
        learn + '\n    if (signal) stopIfCancelled(signal);',
      ]],
      ['a dropped download still counts when it arrives', 'session.ts', [
        'const doc = await incoming;\n          if (!wanted()) return unchanged(state);',
        'const doc = await incoming;',
      ], [
        'if (!wanted()) return unchanged(state);\n        checkDiscovery',
        'checkDiscovery',
      ]],
    ],
  },
  {
    rule: 'dev_docs/read-failures.md',
    bugs: [
      ['an async refusal repeats private request and provider details', 'session.ts', [
        "'request failed', { cause }",
        "'request failed: ' + sent + ': ' + String(cause), { cause }",
      ]],
      ['missing permission is reported after an empty request', 'session.ts', [
        permission,
        `if (!caller.outputs.length) {
           throw new ReadError('invalid_request', 'request', 'missing selection');
         }
         ${permission}`,
      ]],
      ['proposal skips the provider permission', 'propose.ts', [
        "!c.allowedProviders.includes(documentInfo('propose', doc).title)",
        'false',
      ]],
      ['validation skips the provider permission', 'engine.ts', [
        'if (!c.allowedProviders.includes(title))',
        'if (false)',
      ]],
      ['a repeated output name is accepted', 'engine.ts', [
        ' || new Set(outputs.map(w => w.name)).size !== outputs.length',
        '',
      ]],
      ['two inputs may fill one parameter', 'engine.ts', ['if (used.has(p))', 'if (false)']],
      ['one measurement may answer two outputs', 'engine.ts', [
        'if (choice.key && measured.has(place))',
        'if (false)',
      ]],
      ['a publication for another provider is accepted', 'session.ts', [
        'documentInfo(stage, doc).title !== name',
        '!documentInfo(stage, doc).title',
      ]],
      ['a publication without a contract version is accepted', 'document.ts', [
        ' || !text(info?.version)',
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
        'p.type === input.type && p.format === input.format',
        'true',
      ]],
      ['a binding for another provider is accepted', 'engine.ts', ['b.provider !== title || ', '']],
      ['a binding for another contract version is accepted', 'engine.ts', [
        'b.contractVersion !== version || ',
        '',
      ]],
      ['facts from another contract version are accepted', 'engine.ts', [
        ' || facts.some(f => f.contractVersion !== version)',
        '',
      ]],
      ['a reply value that is not a number is returned', 'decode.ts', [
        '!fits && !(value === null && nullable)',
        'value === null && !nullable',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-22-share-bindings-across-input-values.md',
    bugs: [
      ['a hit resends the first request', 'session.ts', [
        '...selected.checked.request,\n        provider: name,\n        expectedContractVersion: doc.info.version,',
        '...(selected.parts[0][1].request ??= selected.checked.request),\n        provider: name,\n        expectedContractVersion: doc.info.version,',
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
        'const lookup = JSON.stringify(c);\n    let doc = contractForRead(state, lookup) ??',
        'const lookup = JSON.stringify(withoutValues(c));\n    let doc = contractForRead(state, lookup) ??',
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
      ['a fault fails the refresh', 'session.ts', [keepEntry, 'else if (!updating) throw error;']],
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
        'known && !taken && known.version !== identity?.version',
        'false',
      ]],
      ['a known ID under another meaning falls back to its label', 'evidence.ts', [
        'if (inScope(item) && (supported || named || historical)) {',
        'if (false) {',
      ]],
      ['an element without an ID is refused', 'engine.ts', [
        'if (selected.repeated)',
        'if (!selected.identity || selected.repeated)',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-23-compare-what-is-not-read.md',
    bugs: [
      ['a part that cannot be read is dropped from a tie', 'evidence.ts', [
        'return [...eligible, ...found.filter(m => m.unreadable)];',
        'return eligible;',
      ]],
      ['only GET operations are compared', 'document.ts', [
        "const methods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace', 'query'];",
        "const methods = ['get'];",
      ]],
      ['additional operations are not compared', 'document.ts', [
        '...additional.map(',
        '...[].map(',
      ]],
      ['an identity with no usable ID is learned', 'document.ts', [
        'text(published?.id) ? published as Identity : undefined',
        'published as Identity | undefined',
      ]],
      ['schemas inside an unread field are not compared', 'document.ts', [
        '\n    edges,\n',
        '\n    edges: plain || listsFields || readsRows ? edges : [],\n',
      ]],
      ['schemas inside a plain value are not compared', 'document.ts', [
        '\n    edges,\n',
        '\n    edges: plain ? [] : edges,\n',
      ]],
      ['parameters shared by a whole path are ignored', 'document.ts', [
        "method === 'get' && !shared",
        "method === 'get'",
      ]],
      ['the ID of an object that lists its fields is not compared', 'document.ts', [
        'identity: nearest,\n    ...number,',
        'identity: listsFields ? undefined : nearest,\n    ...number,',
      ]],
      ['the title of an object that lists its fields is a label', 'document.ts', [
        'group ? []',
        '(group && !listsFields) ? []',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-do-not-let-a-list-block-a-single-value.md',
    bugs: [
      ['a list ties with a single value', 'evidence.ts', [
        'eligible.length ? eligible : scoped.map(',
        'eligible.length ? scoped : scoped.map(',
      ]],
      ['a list that may be null ties with a single value', 'document.ts', [
        " && !allows(schema, 'other', outer)",
        " && !allows(schema, 'other', outer) && !allows(schema, 'null', outer)",
      ]],
      ['a value that may be a list is dropped from a tie', 'document.ts', [
        " && !allows(schema, 'other', outer)",
        '',
      ]],
      ['a map is taken for a list', 'document.ts', [
        "to('content', node)",
        "to('item', node)",
      ]],
      ['the items of a list that gives no type tie with a single value', 'document.ts', [
        "to('item', node, open)",
        "to('content', node, open)",
      ]],
      ['the title of a list of rows is a label', 'document.ts', [
        'group ? []',
        'listsFields ? []',
      ]],
      ['an ID in a list is not compared', 'document.ts', [
        '      ...inside,\n    }));',
        '      ...inside,\n      ...(visit.lists && { identity: undefined }),\n    }));',
      ]],
      ['a notice is not compared with text in a list', 'evidence.ts', [
        'item.textual && !isReference(item)',
        'item.textual && !item.lists && !isReference(item)',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-read-a-whole-list-by-its-columns.md',
    bugs: [
      ['a value comes from another row', 'series.ts', [
        'decodeValue(item, selection, stage, target)',
        'decodeValue(selection === columns[0].selection ? item : items[0], selection, stage, target)',
      ]],
      ['columns come from two lists', 'series.ts', [
        '!isSamePath(other.list, list)',
        'false',
      ]],
      ['a list in a list counts as one list', 'evidence.ts', [
        'item.lists === (rows ? 1 : 0)',
        'Math.min(item.lists, 1) === (rows ? 1 : 0)',
      ]],
      ['a single value ties with a column', 'evidence.ts', [
        'item.lists === (rows ? 1 : 0)',
        '(rows || item.lists === 0)',
      ]],
      ['a list whose first rows have another shape is read', 'document.ts', [
        '\n    && last.prefixItems === undefined',
        '',
      ]],
      ['a list that may be null is read', 'document.ts', [
        "const readsRows = type === 'array' && ",
        "const readsRows = [type].flat().includes('array') && ",
      ]],
      ['a column may be a series', 'evidence.ts', [
        'if (isSeries(wanted)) {',
        'if (false) {',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-make-the-caller-name-the-key.md',
    bugs: [
      ['a repeated key is returned', 'series.ts', [' || keys.has(row[key])', '']],
      ['a null key is returned', 'series.ts', ['row[key] === null || ', '']],
      ['a key that is left out counts as none', 'series.ts', [
        'key === null || (',
        'key == null || (',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-look-for-the-key-beside-the-other-columns.md',
    bugs: [
      ['the key is looked for in every list', 'series.ts', ['find(column, list)', 'find(column)']],
      ['the key comes from another list', 'document.ts', [
        '.filter(field => field.list && isSamePath(field.list, list))',
        '.filter(field => field.list)',
      ], [
        'shapeOf, list)',
        'shapeOf)',
      ]],
      ['the ID of a key is compared only within its list', 'evidence.ts', [
        'isRepeated(match.item, compared, inScope)',
        'isRepeated(match.item, searched, inScope)',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-refuse-a-whole-series-for-one-bad-row.md',
    bugs: [
      ['a bad row is left out', 'series.ts', [
        'return Array.from(items, item => {',
        'return Array.from(items.filter(item => item), item => {',
      ]],
      ['an absent row is skipped', 'series.ts', [
        'return Array.from(items, item => {',
        'return items.map(item => {',
      ]],
      ['rows are sorted by their key', 'series.ts', [
        'return Array.from(items, item => {',
        'return Array.from([...items].sort((a, b) => a?.month - b?.month), item => {',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-26-learn-columns-apart-from-single-values.md',
    bugs: [
      ['a series changes what a single value returns', 'evidence.ts', [
        "!rows ? 'output' : list ? 'key' : 'column'",
        "'output'",
      ]],
      ['a key settles a tie between lists', 'evidence.ts', [
        "list ? 'key' : 'column'",
        "'column'",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-compare-a-proposed-series-with-the-only-match.md',
    bugs: [
      ['a proposal for another list is accepted', 'engine.ts', [
        'requirePath(proposed.list, list, at);',
        '',
      ]],
      ['a proposal with another path for a column is accepted', 'engine.ts', [
        'requirePath(column.path, path, target);',
        '',
      ]],
      ['a proposal with another scope for a column is accepted', 'engine.ts', [
        'if (column.scope !== scope)',
        'if (false)',
      ]],
      ['a proposal with a column that nobody asked for is accepted', 'engine.ts', [
        'requireList(proposed.columns, columns.length, at);',
        '',
      ]],
      ['a proposal repeats the path of the list in each column', 'series.ts', [
        'path: found[i].selection.path',
        'path: [...list, ...found[i].selection.path]',
      ]],
      ['a read reports a tie between lists as a missing key', 'propose.ts', [
        'const choose = chooser(c, operation, recorder(prior).record);',
        'const choose = (w, [{ item: { list } }], path) => ({ selection: { name: w.name, path }, list });',
      ]],
      ['the proof hides that a column matched by its ID', 'engine.ts', [
        '[selection.name, selection.basis]',
        "[selection.name, 'label']",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-24-read-ordinary-units-and-types.md',
    bugs: [
      ['x-unit is compared without its case', 'document.ts', [
        '[unit]),',
        '[String(unit).toLowerCase()]),',
      ]],
      ['either of two units that disagree is accepted', 'document.ts', ['units.size < 2', 'true']],
      ['an output whose units disagree is dropped from a tie', 'document.ts', [
        'units.size < 2',
        'true',
      ], [
        'units: unitsOf(schemas) };',
        'units: units.size < 2 ? units : new Set() };',
      ]],
      ['a type hides the schemas combined with it', 'document.ts', [
        "!conflictsWithNumber(nested, number, units, () => allows(schema, 'other', outer))",
        'true',
      ]],
      ['a type beside an anyOf is dropped from a tie', 'document.ts', [
        "optional ? [optional.last.type, 'null'] : type",
        "optional ? [optional.last.type, 'null'] : last.anyOf === undefined ? type : undefined",
      ]],
      ['a unit inside an anyOf is ignored', 'document.ts', [', ...optional?.parts ?? []', '']],
      ['any second schema in an anyOf passes for null', 'document.ts', [
        "other?.last.type !== 'null'",
        '!other',
      ], [
        'other.parts.flatMap(Object.keys).some(key => !nullKeys.includes(key))',
        'false',
      ]],
      ['a combination inside a combination is ignored', 'document.ts', [
        'pending.push({ counted: nested.counted, rebased: nested.rebased, inAnyOf: below });',
        '',
      ]],
      ['a label, scope or ID inside an anyOf is ignored', 'document.ts', [
        'if (below && nested.parts.some(labelled)) return true;',
        '',
      ]],
      ['a schema already seen in an allOf is skipped in an anyOf', 'document.ts', [
        'seen[Number(below)].has(nested)',
        'seen.some(known => known.has(nested))',
      ]],
      ['a nested unit counts for nothing when none stands outside', 'document.ts', [
        'declaredUnits(rest).some(',
        'units.size > 0 && declaredUnits(rest).some(',
      ]],
      ['a nested null alone passes for a number', 'document.ts', [
        'namesNull && !admitsNumber()',
        'false',
      ]],
      ['a null that was not declared is returned', 'decode.ts', [
        '(value === null && nullable)',
        '(value === null)',
      ]],
      ['any value is returned for a number that may be null', 'decode.ts', [
        '(value === null && nullable)',
        'nullable',
      ]],
      ['a fraction is returned for an integer', 'decode.ts', [
        "type === 'integer' ? Number.isInteger(value) : Number.isFinite(value)",
        'Number.isFinite(value)',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-read-outputs-that-declare-no-scope.md',
    bugs: [
      ['scopes that disagree count as none', 'evidence.ts', [
        '&& !others.length ? scope : undefined',
        '&& !others.length ? scope : others.length ? null : undefined',
      ]],
      ['an x-scope that is not text counts as none', 'evidence.ts', [
        "typeof scope === 'string' && !others.length ? scope : undefined",
        "others.length ? undefined : typeof scope === 'string' ? scope : null",
      ]],
      ['asking for no scope accepts any scope', 'evidence.ts', [
        'context(c, operation, item) === wanted.scope)',
        '[context(c, operation, item), null].includes(wanted.scope))',
      ]],
      ['a missing scope counts as asking for none', 'evidence.ts', [
        "if (scope === null || typeof scope === 'string') return;",
        "if (scope == null || typeof scope === 'string') return;",
      ]],
      ['history forgets that an ID was read with no scope', 'engine.ts', [
        'if (scope !== undefined) scopes.add(scope);',
        'if (scope) scopes.add(scope);',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-leave-out-optional-parameters.md',
    bugs: [
      ['an optional parameter that no input names refuses the read', 'engine.ts', [
        'omitted.some(p => p.required)',
        'omitted.length',
      ]],
      ['a required parameter that no input fills is left out', 'engine.ts', [
        'omitted.some(p => p.required)',
        'false',
      ]],
      ['an input cannot fill an optional parameter', 'evidence.ts', [
        '&& p.type === input.type',
        '&& p.required && p.type === input.type',
      ]],
      ['the request carries an optional parameter that no input names', 'engine.ts', [
        'const omitted = operation.parameters.filter(p => !used.has(p));',
        "const omitted = operation.parameters.filter(p => !used.has(p)); for (const p of omitted) if (p.in === 'query' && !query.has(p.name)) query.set(p.name, '');",
      ]],
      ['an optional parameter with the label of an input is left out', 'engine.ts', [
        'omitted.includes(item)',
        'false',
      ]],
      ['an optional parameter that could not carry the input is not compared', 'engine.ts', [
        'omitted.includes(item)',
        '!item.skipped && item.type === c.inputs[role].type && omitted.includes(item)',
      ]],
      ['an optional parameter with the query name of an input is left out', 'engine.ts', [
        "p.in === 'query' && query.has(p.name)",
        'false',
      ]],
      ['a path parameter that says it is optional is left out', 'document.ts', [
        'optionalPlaces.includes(place)',
        'true',
      ]],
      ['a parameter whose required is not a boolean is left out', 'document.ts', [
        '(p.required === undefined || p.required === false)',
        'p.required !== true',
      ]],
    ],
  },
  {
    // A late reply names a newer contract version than its request was built from.
    rule: 'dev_docs/decisions/2026-12-30-read-a-reply-after-the-contract-changed.md',
    bugs: [
      ['a reply is read with a downloaded contract of another version', 'session.ts', [
        'named === doc.info.version && hasBody(reply)\n        ? matchingReply(named, doc, sent,',
        'hasBody(reply)\n        ? matchingReply(doc.info.version, doc, sent,',
      ]],
      ['a reply is read although the downloaded contract leads to another request', 'session.ts', [
        '    if (JSON.stringify(current.checked.request) !== sent) return undefined;\n',
        '',
      ]],
      ['only the route of the new request is compared', 'session.ts', [
        'JSON.stringify(current.checked.request) !== sent',
        'current.checked.request.path !== JSON.parse(sent).path',
      ]],
      ['the values in the new request are not compared', 'session.ts', [
        'JSON.stringify(current.checked.request) !== sent',
        `JSON.stringify([current.checked.request.path, Object.keys(current.checked.request.query).sort()])
          !== JSON.stringify([JSON.parse(sent).path, Object.keys(JSON.parse(sent).query).sort()])`,
      ]],
      ['a late reply is read from the old places', 'session.ts', ['selected = current;', '']],
      ['a late reply is read although the new contract refuses an output', 'session.ts', [
        '() => select(name, caller, c, doc, prior, entries)',
        '() => { try { return select(name, caller, c, doc, prior, entries); } catch { return selected; } }',
      ]],
      ['a late reply with no body is read', 'session.ts', [' && hasBody(reply)', '']],
      ['a late reply with null for its body is read', 'session.ts', [' && body !== null', '']],
      ['another version downloads the contract again', 'session.ts', [
        "doc = refresh(name, state, source, 'refresh');",
        `doc = refresh(name, state, source, 'refresh');
         if (named !== doc.info.version) doc = refresh(name, state, source, 'refresh');`,
      ]],
      ['a late reply that is withheld teaches', 'session.ts', [
        '() => select(name, caller, c, doc, prior, entries)',
        `() => {
         const late = select(name, caller, c, doc, prior, entries);
         for (const [id, meaning] of late.checked.identities) prior.set(id, meaning);
         return late;
        }`,
      ]],
      ['a late reply teaches what the old contract said', 'session.ts', [
        'finishReply(reply, selected, prior, entries)',
        'finishReply(reply, { ...selected, checked: { ...selected.checked, identities: taught } }, prior, entries)',
      ], [
        'let reply: ReturnType',
        'const taught = selected.checked.identities;\n    let reply: ReturnType',
      ]],
      ['a change that the adapter makes to the request counts as sent', 'session.ts', [
        'const sent = JSON.stringify(selected.checked.request);\n    counts.dispatches++;',
        'counts.dispatches++;',
      ], [
        'const named = reply?.contractVersion;\n    if (named !== doc.info.version)',
        'const sent = JSON.stringify(selected.checked.request); const named = reply?.contractVersion; if (named !== doc.info.version)',
      ]],
      ['a fault in the proposer replaces the refusal of a late reply', 'session.ts', [
        'catch {\n      return undefined;',
        'catch (error) {\n      if (!(error instanceof ReadError)) throw error;\n      return undefined;',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-read-replies-the-host-already-has.md',
    bugs: [
      ['a held reply that names no contract version is read', 'session.ts', [
        "if (reply?.contractVersion !== documentInfo('validate', doc).version) {",
        "const { version } = documentInfo('validate', doc);\n    if ((reply?.contractVersion ?? version) !== version) {",
      ]],
      ['a held reply is matched before its contract version is compared', 'session.ts', [
        'if (reply?.contractVersion !== documentInfo(',
        'selectOutputs(wanted, doc, stateOf(name).prior);\n    if (reply?.contractVersion !== documentInfo(',
      ]],
      [
        'another provider’s document is refused before the contract version is compared',
        'session.ts',
        [
          'if (reply?.contractVersion !== documentInfo(',
          'requireProvider(name, doc);\n    if (reply?.contractVersion !== documentInfo(',
        ],
      ],
      ['a held reply teaches nothing', 'session.ts', [
        'for (const [key, meaning] of identities) prior.set(key, meaning);',
        '',
      ]],
      ['a held reply teaches before it decodes', 'session.ts', [
        "const values = decode(reply.body, 'reply');",
        "for (const [key, meaning] of identities) prior.set(key, meaning);\n    const values = decode(reply.body, 'reply');",
      ], [
        'prior.set(key, meaning);\n    return values;',
        ';\n    return values;',
      ]],
      ['another provider’s document is accepted with a held reply', 'session.ts', [
        "if (documentInfo('validate', doc).title !== name) {",
        'if (false) {',
      ]],
      ['a held reply is refused as if Cladogen had sent a request', 'session.ts', [
        "decode(reply.body, 'reply')",
        'decode(reply.body)',
      ]],
      ['parameters of an operation the host calls refuse the reply', 'reply.ts', [
        '  operationElements,\n',
        '  openOperation,\n  operationElements,\n',
      ], [
        'parameters: [],',
        "parameters: openOperation('validate', found, doc).parameters,",
      ]],
      ['a changed meaning version of a called operation is accepted', 'reply.ts', [
        'prior.get(k)?.version !== identity.version',
        'false',
      ]],
      ['a called operation’s ID is tied to a label that no caller gave', 'reply.ts', [
        "['called', 'operation']",
        "['operation', 'called']",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-report-a-removal-with-its-own-code.md',
    bugs: [
      ['a removed output is reported as no match', 'evidence.ts', [
        "if (removed) throw gone(stage, target);\n    throw new ReadError('no_match'",
        "throw new ReadError('no_match'",
      ]],
      ['a removal is hidden by the same label in another scope', 'evidence.ts', [
        "if (removed) throw gone(stage, target);\n    throw new ReadError('incompatible_definition'",
        "throw new ReadError('incompatible_definition'",
      ]],
      ['a removal is hidden by a part that cannot be read', 'evidence.ts', [
        'if (removed) throw gone(stage, target);\n  throw new',
        'throw new',
      ]],
      ['a reference around the whole reply is reported as a removal', 'evidence.ts', [
        '!isReference(fields[0]) && ',
        '',
      ]],
      ['an output is reported as removed from the wrong operation', 'propose.ts', [
        "if (error instanceof ReadError && error.code === 'removed') validateCall(c, doc, prior, call);",
        '',
      ]],
      ['a removed operation is not reported to a host that calls it', 'reply.ts', [
        'notice.operationIds.includes(operationId)',
        'false',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-refuse-a-notice-for-something-live.md',
    bugs: [
      ['a live output is returned although a notice describes it', 'engine.ts', [
        'if (outputRemoved(c, operation, w)) {',
        'if (false) {',
      ]],
      ['a live operation is read although a notice describes it', 'evidence.ts', [
        'if (removed) {',
        'if (false) {',
      ]],
      ['a live operation that the host calls is reported as removed', 'reply.ts', [
        "if (found) refuse('invalid_publication', 'removal notice for a live operation');",
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-keep-removal-notices-where-the-part-was.md',
    bugs: [
      ['a notice covers the output in every unit', 'evidence.ts', [
        'unit === wanted.unit)',
        'true)',
      ]],
      ['the parent in a notice is ignored', 'evidence.ts', ['holder: parent', 'holder: undefined']],
      ['a label that is not text blocks the read', 'document.ts', [
        "value.every(item => typeof item === 'string')",
        'true',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-match-removal-notices-by-label-not-id.md',
    bugs: [
      ['only the first label in a notice counts', 'evidence.ts', [
        'published.some(name =>',
        'published.slice(0, 1).some(name =>',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-keep-a-unit-on-every-number.md',
    bugs: [
      ['a requested unit of null matches a published null', 'evidence.ts', [
        'wanted.unit !== null && ',
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-refuse-only-replies-with-a-new-value.md',
    bugs: [
      ['a value the caller does not accept is returned', 'decode.ts', [
        '!accepted.includes(listed)',
        'false',
      ]],
      ['a value added to the list refuses every reply', 'evidence.ts', [
        '!listed?.some(',
        '!listed?.every(',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-require-text-to-list-its-values.md',
    bugs: [
      [
        'text with no list is checked against the caller’s list alone',
        'evidence.ts',
        ['!listed?.some(value => values.includes(value))', 'false'],
      ],
      ['a value the publisher does not list is not told apart', 'decode.ts', [
        'values?.find(item => item === value)',
        'value',
      ]],
      ['a later change to the publisher’s list changes what a reply may hold', 'engine.ts', [
        'values: values?.slice(),',
        'values,',
      ]],
      ['text that states a unit is read without it', 'document.ts', ['units.size || ', '']],
      ['a schema beside the list is ignored', 'document.ts', [
        'units.size || refined',
        'units.size',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-never-choose-text-by-its-list.md',
    bugs: [
      ['the text whose list fits is chosen', 'evidence.ts', [
        'reason, ({ item }) => item.textual)',
        'reason, ({ item }) => item.values?.some(value => values.includes(value)))',
      ]],
      ['text with no list is dropped from a tie', 'evidence.ts', [
        'reason, ({ item }) => item.textual)',
        'reason, ({ item }) => item.values !== undefined)',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-reuse-a-code-for-a-value-not-accepted.md',
    bugs: [
      ['a value the caller does not accept is blamed on the reply', 'decode.ts', [
        "'incompatible_definition', stage, 'value not accepted'",
        "'invalid_reply', stage, 'value not accepted'",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-25-give-the-type-in-a-notice-for-text.md',
    bugs: [
      ['a notice whose unit was forgotten is taken for text', 'document.ts', [
        "unit === undefined && type === 'string'",
        'unit === undefined',
      ]],
      ['a notice for text covers a number too', 'evidence.ts', [
        'unit === undefined ? unitless : ',
        'unit === undefined || ',
      ]],
      ['live text that cannot be read is reported as removed', 'evidence.ts', [
        'if (removed && live.length) return live;',
        '',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-answer-as-if-definitions-were-written-out.md',
    bugs: [
      ['a definition is gone through once', 'document.ts', ['count === 2', 'count === 1']],
      ['the name that holds a definition is ignored', 'document.ts', [
        'numberOf(nextHolder) * 2 ** 24',
        '0',
      ]],
      ['the name of what a definition describes is ignored', 'document.ts', [
        ' + numberOf(nextName))',
        ')',
      ]],
      ['a use in a list counts as one outside', 'document.ts', [' + place.lists * 4', '']],
      ['a use that says it is a list counts as one that does not', 'document.ts', [
        ' + Number(saysList)',
        '',
      ]],
      ['a use that cannot be read counts as one that can', 'document.ts', [
        'closures.indexOf(nextClosed) * 12',
        '0',
      ]],
      ['a use below an ID counts as one that is not', 'document.ts', [
        'Number(shape.rebased) * 2',
        '0',
      ]],
      ['an operation behind a followed path is missed', 'document.ts', [
        '{ last: item, broken, limited } = follow(written);\n    if (broken',
        '{ broken, limited } = follow(written), item = written;\n    if (broken',
      ]],
      ['a parameter behind a followed reference is left out', 'document.ts', [
        'return [own, ...others];',
        'return parts.length > 1 ? others : [own, ...others];',
      ]],
      ['the format of a shared schema of a parameter is ignored', 'document.ts', [
        'format: schema?.last.format,',
        'format: described?.format,',
      ]],
      ['a definition that allows nothing allows everything', 'references.ts', [
        'return node ? {} : { enum: [] };',
        'return {};',
      ]],
      ['a definition that allows everything allows nothing', 'references.ts', [
        'return node ? {} : { enum: [] };',
        'return { enum: [] };',
      ]],
      ['a key is missed if its definition is also in other lists', 'document.ts', [
        'gather(root, shapeOf, list).filter(',
        'gather(root, shapeOf).filter(',
      ]],
      ['each output goes through the reply again', 'document.ts', [
        'known?.set(responses, reply);',
        '',
      ]],
      ['a read uses what an earlier one found', 'document.ts', [
        '{ doc, responses }: Operation,',
        '{ responses, ...rest }: Operation,',
      ], [
        'const known = opened.get(doc);',
        'const doc = rest.doc; const known = kept;',
      ], [
        'export function replyOf(',
        'const kept = new Map<unknown, ReturnType<typeof openReply>>();\nexport function replyOf(',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-count-a-definition-that-holds-itself-as-a-tie.md',
    bugs: [
      ['a definition inside itself is skipped', 'document.ts', [
        'if (count === 2) continue;',
        'if (count === 2 || (count && path.length > 1)) continue;',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-read-a-reference-by-its-nearest-title.md',
    bugs: [
      ['a title that is replaced is accepted', 'evidence.ts', [
        '(overridden && !trusted && !supported)',
        'false',
      ]],
      ['a title that is replaced is forgotten', 'evidence.ts', [
        'item.replaced?.some(name => labels.includes(normalize(name)))',
        'false',
      ]],
      ['a known ID hides a title that is replaced', 'evidence.ts', [
        'if (!overridden) return [];',
        'return [];',
      ]],
      ['a label that a replaced title shares is learned', 'evidence.ts', [
        '[other.replaced, other.earlier, other.otherEarlier].some(',
        '[other.earlier, other.otherEarlier].some(',
      ]],
      ['only the nearest of two IDs is compared', 'document.ts', [
        '...conflicting.map(identity => ({',
        '...conflicting.slice(0, 0).map(identity => ({',
      ]],
      ['a field with two IDs is read', 'document.ts', [' && !conflicting.length', '']],
      ['something that limits a value beside a reference is ignored', 'document.ts', [
        "limited ? 'unsupported' : undefined",
        'undefined',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-do-not-read-words-that-openapi-3-0-ignores.md',
    bugs: [
      ['the OpenAPI version is ignored', 'references.ts', [
        "/^3\\.[1-9]/.test(text(record(doc)?.openapi) ?? '')",
        'true',
      ]],
      ['words that OpenAPI 3.0 ignores are ignored', 'document.ts', [
        '!conflicting.length && !overlooked',
        '!conflicting.length',
      ]],
      ['a document that names no version follows the newer rule', 'references.ts', [
        "text(record(doc)?.openapi) ?? ''",
        "text(record(doc)?.openapi) ?? '3.1.0'",
      ]],
      ['what OpenAPI 3.0 reads is not compared', 'document.ts', [
        '...(overlooked',
        '...(false',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-ignore-words-beside-a-reference-to-an-object.md',
    bugs: [
      ['words beside a reference to an object refuse what is inside', 'document.ts', [
        "limited ? 'unsupported' : undefined",
        "limited || overlooked ? 'unsupported' : undefined",
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-refuse-if-a-reference-could-hide-a-match.md',
    bugs: [
      ['a reference that cannot be followed is skipped', 'evidence.ts', [
        'if (!removed && fields.some(isReference)) throw unresolved(stage, target);',
        '',
      ]],
      ['one that cannot be followed is skipped for a series', 'series.ts', [
        "if (fields.some(({ skipped }) => skipped === 'reference'))",
        'if (false)',
      ]],
      ['a removal is hidden by a reference that cannot be followed', 'evidence.ts', [
        'if (!removed && fields.some(isReference))',
        'if (fields.some(isReference))',
      ]],
      ['a reference hides a removed column that is looked for later', 'series.ts', [
        'columns.filter(column => outputRemoved(c, operation, column)).forEach',
        'columns.forEach',
      ]],
      ['a removed column is hidden by a reference that cannot be followed', 'series.ts', [
        'columns.filter(column => outputRemoved(c, operation, column)).forEach(column => find(column));',
        '',
      ]],
      ['a dynamic reference is skipped', 'references.ts', ["['$dynamicRef', ", '[']],
      ['a recursive reference is skipped', 'references.ts', [", '$recursiveRef']", ']']],
      ['a reference is followed whatever ID is around it', 'references.ts', [
        'rebased ? undefined : find(',
        'find(',
      ]],
      ['a reference is followed through a schema with its own ID', 'references.ts', [
        'if (node !== doc && hasOwnBase(node)) return undefined;',
        '',
      ]],
      ['a reference to a key that every object has is followed', 'references.ts', [
        '!Object.hasOwn(node, key)',
        '!(key in node)',
      ]],
      ['what is beside a reference to a whole response is ignored', 'document.ts', [
        'chain?.broken || chain?.limited',
        'chain?.broken',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-refuse-if-a-path-cannot-be-followed.md',
    bugs: [
      ['a path that cannot be followed is skipped', 'evidence.ts', [
        'if (!removed && elements.some(isReference)) throw unresolved(stage, target);',
        '',
      ]],
      ['a path that cannot be followed is skipped if the host makes the call', 'reply.ts', [
        "if (elements.some(o => o.skipped === 'reference')) {",
        'if (false) {',
      ]],
      ['such a path refuses only a call to an operation that is not found', 'reply.ts', [
        "if (elements.some(o => o.skipped === 'reference')) {",
        "if (!found && elements.some(o => o.skipped === 'reference')) {",
      ]],
      ['a removal is hidden by a path that cannot be followed', 'evidence.ts', [
        'if (!removed && elements.some(isReference))',
        'if (elements.some(isReference))',
      ]],
      ['what is beside a reference to a path is ignored', 'document.ts', [
        'if (broken || limited) return [unknown(route)];',
        'if (broken) return [unknown(route)];',
      ]],
      ['a key that is not a path is read as one', 'document.ts', [
        "if (!written || !route.startsWith('/')) return [];",
        'if (!written) return [];',
      ]],
      ['a reference in place of an operation is skipped', 'document.ts', [
        'if (isReference(body)) return [unknown(route)];',
        'if (isReference(body)) return [];',
      ]],
    ],
  },
  {
    rule: 'dev_docs/decisions/2026-12-27-read-a-shared-parameter-by-its-nearest-description.md',
    bugs: [
      ['a parameter is read by a description that is replaced', 'evidence.ts', [
        '!unreadable && (',
        '!p.skipped && (',
      ]],
      ['a description beside a reference is read in every version', 'document.ts', [
        '!counted.includes(part) && part.description !== undefined',
        'false',
      ]],
      ['a description beside a reference is read in no version', 'document.ts', [
        '!counted.includes(part) && part.description !== undefined',
        'part !== p && part.description !== undefined',
      ]],
      ['a description beside a reference is ignored', 'document.ts', [
        "...wording(parts, 'description'),",
        "...wording([p], 'description'),",
      ]],
      ['an ID beside a reference to a parameter is read', 'document.ts', [
        "part !== p && part['x-identity'] !== undefined",
        'false',
      ]],
      ['only the nearest ID of a parameter is compared', 'document.ts', [
        'return [own, ...others];',
        'return [own];',
      ]],
      ['what is beside a reference to a parameter is ignored', 'document.ts', [
        "if (broken || limited) throw fault('unresolved parameter reference');",
        "if (broken) throw fault('unresolved parameter reference');",
      ]],
      ['a limit beside the schema of a parameter is ignored', 'document.ts', [
        '!overlooked && !schema?.limited && ',
        '!overlooked && ',
      ]],
      [
        'a required parameter with an unreadable schema is left for the caller to fill',
        'document.ts',
        [
          "if (schema?.broken && !optional) throw fault('unresolved parameter reference');",
          '',
        ],
      ],
      ['an optional parameter with an unreadable schema refuses every read', 'document.ts', [
        'if (schema?.broken && !optional)',
        'if (schema?.broken)',
      ]],
      ['an unreadable schema is blamed for an input that matches nothing', 'evidence.ts', [
        "throw new ReadError('no_match'",
        "if (items.some(isReference)) throw unresolved(stage, target);\n    throw new ReadError('no_match'",
      ]],
    ],
  },
];
