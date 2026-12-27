// Reads the lists in one public document with a compiled copy of the library, and prints what
// happened as JSON. `run.mjs` starts one of these for each document and pass, beside `read.mjs`.
//
//   node lists.mjs <compiled src/index.js> <document.json or .json.gz> <definition or name>
//
// `withLabels` adds a label to every number, and to text that lists its values, as for `read.mjs`. A
// list is asked for with all its columns. The definition pass asks both for a reply that the host has
// and through a read that Cladogen makes, and the two must agree.
//
// `survey` finds each list and column without using the library, and `replyFor` puts a different
// number in each cell. `rowsFor` works out the answer from the two: each label must sit in one place
// among the lists of the reply, all in one list, and the key's in one place in that list. If there is
// no such answer, returning anything is wrong.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  isListedText,
  isNumber,
  isObject,
  load,
  withLabels,
  withoutReferences,
} from './prepare.mjs';

const [library, file, pass] = process.argv.slice(2);
const { session, ReadError } = createRequire(import.meta.url)(resolve(library));

const plain = 'plain objects';
const combined = ['allOf', 'anyOf', 'oneOf'];
const isColumn = field => isNumber(field) || isListedText(field);

function contents({ type, items }) {
  if (type !== 'array') return 'may be null, or has no type';
  if (!isObject(items) || !Object.keys(items).length) return 'items are not described';
  if (items.$ref) return 'items that hold themselves';
  if (combined.some(key => items[key])) return 'items in a combined schema';
  if (isObject(items.properties)) return items.type === 'object' ? 'rows' : 'rows with no type';
  if (items.type === 'array') return 'lists';
  return items.type === 'object' || items.additionalProperties ? 'maps' : 'plain values';
}

// Every list, and every labelled field in one. `where` is what stands in the way besides plain
// objects, from the reply to a list or from a row to a field. `depth` counts the lists around it.
function survey(schema) {
  const lists = [];
  const fields = [];
  (function visit(node, at) {
    if (!isObject(node)) return;
    const { path, where, list, depth } = at;
    const through = way => ({ ...at, where: where === plain ? way : where });
    const inside = node.type === 'object' ? at : through('an object with no type');
    for (const [name, field] of Object.entries(node.properties ?? {})) {
      const here = { ...inside, path: [...path, name] };
      if (list && isObject(field) && isColumn(field) && field.title !== undefined) {
        const holder = path.at(-1) ?? list.path.at(-1);
        fields.push({ ...here, holder, label: field.title, field });
      }
      visit(field, here);
    }
    if (node.items) {
      const found = { path, where, depth, holds: contents(node) };
      lists.push(found);
      visit(node.items, { path: [], where: plain, list: found, depth: depth + 1 });
    }
    visit(node.additionalProperties, through('a map'));
    for (const key of combined) {
      for (const part of node[key] ?? []) visit(part, through('a combined schema'));
    }
  })(schema, { path: [], where: plain, depth: 0 });
  return { lists, fields };
}

// Fills in three rows of each list, also of a list in a row. Words can repeat, so each list starts at
// another one. The numbers do not rise from row to row, so that rows sorted by their key are wrong.
let [lastNumber, lastList] = [1000, 0];
function replyFor(schema, turn = 0) {
  if (!isObject(schema)) return undefined;
  if (isNumber(schema)) return ++lastNumber;
  if (isListedText(schema)) return schema.enum[turn % schema.enum.length];
  if (schema.items) {
    const first = ++lastList;
    const rows = [];
    for (const row of [1, 0, 2]) rows[row] = replyFor(schema.items, first + row) ?? null;
    return rows;
  }
  return isObject(schema.properties)
    ? Object.fromEntries(
      Object.entries(schema.properties).map(([name, field]) => [name, replyFor(field, turn)]),
    )
    : undefined;
}
const lookUp = (value, path) => path.reduce((at, name) => at?.[name], value);

// Where a column could be, by its label, by whether it is a number, and by its parent's name if that is
// asked for. Fields in another number of lists do not count, and neither does case.
const isSame = (a, b) => a?.toLowerCase() === b?.toLowerCase();
function placesOf({ label, field, holder }, fields, scoped, list) {
  return fields.filter(other =>
    other.depth === 1 && isSame(other.label, label) && isNumber(other.field) === isNumber(field)
    && (!scoped || isSame(other.holder, holder))
    && (!list || isDeepStrictEqual(other.list.path, list.path))
  );
}
function rowsFor({ columns, key, scoped }, fields, body) {
  const others = columns.filter(column => column !== key);
  const [first, ...rest] = others.map(column => placesOf(column, fields, scoped));
  const { list } = first[0] ?? {};
  const places = [first, ...rest, ...(key ? [placesOf(key, fields, scoped, list)] : [])];
  const isRight = places.every(([place, ...more]) =>
    place?.where === plain && !more.length && isDeepStrictEqual(place.list, list)
  );
  if (!isRight || list.where !== plain || list.holds !== 'rows') return undefined;
  const found = [...others, ...(key ? [key] : [])].map((column, i) => [column, places[i][0].path]);
  return lookUp(body, list.path).map(row =>
    Object.fromEntries(found.map(([column, path]) => [columns.indexOf(column), lookUp(row, path)]))
  );
}

const published = load(file);
const { title: provider, version: contractVersion } = published.info;
const report = { reads: 0, crashes: [], wrong: [], counts: {} };
function count(group, result) {
  const results = report.counts[`lists: ${group}`] ??= {};
  results[result] = (results[result] ?? 0) + 1;
}

function outcome(read) {
  report.reads++;
  try {
    return { rows: read().v };
  } catch (error) {
    if (!(error instanceof ReadError)) return { crash: String(error) };
    return { refusal: `${error.code}, ${error.message.replace(/: v(\..+)?$/, '')}` };
  }
}

// A number called `id` is the likeliest to be in several lists, which must not matter for a key.
function keyOf(columns) {
  const numbers = columns.filter(({ field }) => isNumber(field));
  return numbers.find(({ path }) => path.join() === 'id') ?? numbers[0];
}

// The library also matches a scope's own name against the parent, so this must be no field's name.
const scopeOf = ({ holder }) => `the parent ${holder.toLowerCase()}`;
const [operation, operationId] = ['the operation asked for', 'theOperation'];

// `get` is the operation with every reference in its reply filled in.
function read(group, get, asked, fields, body) {
  const { columns, key, scoped } = asked;
  const contexts = scoped
    && Object.fromEntries(columns.map(column => [scopeOf(column), [column.holder]]));
  const outputs = [{
    name: 'v',
    key: key ? String(columns.indexOf(key)) : null,
    columns: columns.map((column, i) => ({
      name: String(i),
      label: column.label,
      scope: scoped ? scopeOf(column) : null,
      ...(isNumber(column.field)
        ? { type: 'number', unit: 'u' }
        : { type: 'string', values: column.field.enum }),
    })),
  }];
  // Finding the operation and its inputs is not what is checked, so it gets a summary and no inputs.
  const called = { ...get, operationId, summary: operation, parameters: [] };
  const doc = { openapi: '3.1.0', info: published.info, paths: { '/': { get: called } } };
  const reply = { contractVersion, body };
  const wanted = { operationId, contexts, outputs };
  const held = outcome(() => session().readReply(provider, doc, wanted, reply));
  const answers = { held };
  // These differ from `readReply` only around the code that finds a list. One pass is enough for that,
  // and they take most of the time.
  if (pass === 'definition') {
    const { operationId: _, ...outside } = wanted;
    const request = {
      ...outside,
      allowedProviders: [provider],
      operation,
      inputs: {},
      mediaType: 'application/json',
    };
    const source = { discover: () => doc, dispatch: () => reply };
    answers.made = outcome(() => session().read(provider, source, request));
    // It returns nothing, so where the others give rows it only has to accept.
    answers.checked = outcome(() => {
      session().checkOutputs(provider, doc, wanted);
      return { v: held.rows };
    });
  }

  const right = rowsFor(asked, fields, body);
  const note = { group, operationId: get.operationId, labels: columns.map(({ label }) => label) };
  const found = Object.values(answers);
  const crashed = found.find(({ crash }) => crash);
  if (crashed) report.crashes.push({ ...note, error: crashed.crash });
  else if (
    found.some(({ rows, refusal }) => !refusal && !(rows && isDeepStrictEqual(rows, right)))
  ) {
    report.wrong.push({ ...note, ...answers, right });
  } else if (found.some(answer => !isDeepStrictEqual(answer, held))) {
    report.wrong.push({ ...note, ...answers, error: 'the ways to read a list disagree' });
  }
  count(group, held.rows ? 'rows' : held.refusal ?? 'crash');
  // Refusing is safe. This records a list of rows that the library could have read.
  if (right && held.refusal && columns[0].list.depth === 0) {
    count(`${group}, refused though each label is in one place`, held.refusal);
  }
  return held;
}

// Looks only for a crash or rows on the untouched document. It cannot show what is readable.
function readAsPublished({ operationId }) {
  const column = {
    name: 'c',
    label: 'no field has this label',
    scope: null,
    type: 'number',
    unit: 'u',
  };
  const outputs = [{ name: 'v', key: null, columns: [column] }];
  const { rows, refusal, crash } = outcome(() =>
    session().readReply(
      provider,
      published,
      { operationId, outputs },
      { contractVersion, body: {} },
    )
  );
  if (crash) report.crashes.push({ group: 'as published', operationId, error: crash });
  if (!crash && !refusal) report.wrong.push({ group: 'as published', operationId, returned: rows });
  count('as published', refusal ?? 'crash');
}

const doc = withLabels(published, pass, isColumn);
for (const { get } of Object.values(doc.paths)) {
  if (!get?.operationId) continue;
  if (pass === 'definition') readAsPublished(get);
  // `read.mjs` counts the replies that are left out.
  const success = get.responses?.['200'];
  const reply = success && withoutReferences(doc, success);
  const schema = reply?.content?.['application/json']?.schema;
  if (!schema) continue;
  const { lists, fields } = survey(schema);
  const body = replyFor(schema);
  const expanded = { ...get, responses: { 200: reply } };
  const ask = (group, asked) => read(`${pass}, ${group}`, expanded, asked, fields, body);
  const usable = [];
  for (const list of lists) {
    const { where, depth, holds } = list;
    const all = fields.filter(field => field.list === list);
    const inRow = all.filter(field => field.where === plain);
    const isPlain = !depth && where === plain;
    if (pass === 'definition') {
      const empty = holds === 'rows' && !inRow.length;
      const what = empty ? 'rows with no number or listed text in plain objects' : holds;
      count(`in ${depth ? 'another list' : where}`, what);
    }
    const columns = inRow.length ? inRow : all;
    if (!columns.length) continue;
    const whole = { columns, key: columns.length > 1 ? keyOf(columns) : undefined };
    if (!isPlain || holds !== 'rows' || !inRow.length) {
      ask('any other list', whole);
      continue;
    }
    usable.push(list);
    const { refusal } = ask('every column', whole);
    if (!refusal?.startsWith('ambiguous_match')) continue;
    if (columns.every(({ holder }) => holder)) {
      ask('every column, after a tie, with the parent as scope', { ...whole, scoped: true });
    }
    const alone = columns.filter(column => placesOf(column, fields).length === 1);
    const key = keyOf(columns.filter(column => placesOf(column, fields, false, list).length === 1));
    const others = alone.filter(column => column !== key);
    const rest = 'the columns with no tie';
    if (others.length) ask(rest, { columns: key ? [key, ...others] : others, key });
    else if (alone.length) ask(rest, { columns: alone });
    else count(`${pass}, ${rest}`, 'there are none');
  }
  // One column from each of two lists is never a row.
  usable.slice(1).forEach((list, i) => {
    const columns = [usable[i], list].map(list =>
      fields.find(field => field.list === list && field.where === plain)
    );
    ask('columns of two lists', { columns });
  });
}
console.log(JSON.stringify(report));
