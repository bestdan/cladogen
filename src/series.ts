import type { OpenApiDocument, SeriesLocation } from './contract';
import { decodeValue, lookUp, type Row, type Selection } from './decode';
import { isSamePath, type Operation, operationElements, replyOf } from './document';
import type { chooser } from './engine';
import { type FailureStage, type OutputTarget, ReadError } from './errors';
import {
  type MixedCapability,
  outputRemoved,
  outputs,
  type Prior,
  requireValue,
  type SeriesOutput,
  type Wanted,
} from './evidence';

type Column = { target: OutputTarget; selection: Selection };
export type Series = {
  target: OutputTarget;
  list: string[];
  key: string | null;
  columns: Column[];
};

const stage: FailureStage = 'validate';

// Leaving the key out would drop the check for repeated rows by mistake, so only null does.
function requireColumns({ key, columns }: SeriesOutput, target: OutputTarget) {
  const names = Array.isArray(columns) && columns.every(Boolean)
    ? columns.map(({ name }) => name)
    : [];
  const keyed = key === null || (typeof key === 'string' && names.includes(key));
  if (!keyed || names.every(name => name === key) || new Set(names).size !== names.length) {
    throw new ReadError('invalid_request', stage, 'missing or repeated columns, or no key', {
      target,
    });
  }
  for (const column of columns) requireValue(stage, column, { ...target, column: column.name });
}

// Finds the list that holds every column. Each column except the key must match in one list alone.
export function selectSeries(
  c: MixedCapability,
  doc: OpenApiDocument,
  operation: Operation,
  wanted: SeriesOutput,
  prior: Prior,
  choose: ReturnType<typeof chooser>,
): Series {
  const target: OutputTarget = { kind: 'output', name: wanted.name };
  const { key, columns } = wanted;
  requireColumns(wanted, target);
  const { fields } = replyOf(stage, target, operation);
  // Another list, or another operation with this ID, could be behind it. As for a single value, a notice
  // for a column comes before a reference in the reply. A series with one is never returned, because
  // `choose` refuses that column if it is still there.
  const hidden = (fields.some(({ skipped }) => skipped === 'reference')
    && !columns.some(column => outputRemoved(c, operation, column)))
    || operationElements(stage, doc).some(({ skipped }) => skipped === 'reference');
  if (hidden) {
    throw new ReadError('invalid_publication', stage, 'unresolved reference for a series', {
      target,
    });
  }
  const find = (column: Wanted, list?: string[]) => {
    const at = { ...target, column: column.name };
    const live = outputs(stage, c, operation, column, prior, [], { target: at, list });
    const { selection, list: found } = choose(column, live, live[0].item.path, at);
    // A column always sits in a list. From here on, its path starts at the row.
    const path = selection.path.slice(found!.length);
    return { list: found!, target: at, selection: { ...selection, path } };
  };
  const found = new Map(
    columns.filter(({ name }) => name !== key).map(column => [column.name, find(column)]),
  );
  const [{ list }, ...others] = found.values();
  if (others.some(other => !isSamePath(other.list, list))) {
    throw new ReadError('incompatible_definition', stage, 'columns are in different lists', {
      target,
    });
  }
  return {
    target,
    list,
    key,
    columns: columns.map(column => found.get(column.name) ?? find(column, list)),
  };
}

// Where a proposal has to say that the series is.
export function locate(
  { name, columns }: SeriesOutput,
  { list, columns: found }: Series,
): SeriesLocation {
  return {
    name,
    list,
    columns: columns.map(({ name, scope }, i) => ({
      name,
      scope,
      path: found[i].selection.path as [string, ...string[]],
    })),
  };
}

// Every row, in the order of the reply. One bad row refuses them all, because a chart with a row
// missing looks complete.
export function decodeSeries(
  body: unknown,
  { target, list, key, columns }: Series,
  stage: FailureStage,
): Row[] {
  const items = lookUp(body, list, stage, target);
  if (!Array.isArray(items)) {
    throw new ReadError('invalid_reply', stage, 'invalid list', { target });
  }
  const keys = new Set<unknown>();
  // Unlike `map`, this does not skip an item that is absent.
  return Array.from(items, item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ReadError('invalid_reply', stage, 'invalid row', { target });
    }
    const row: Row = Object.fromEntries(
      columns.map(({ target, selection }) => [
        selection.name,
        decodeValue(item, selection, stage, target),
      ]),
    );
    if (key === null) return row;
    if (row[key] === null || keys.has(row[key])) {
      throw new ReadError('invalid_reply', stage, 'missing or repeated key', {
        target: { ...target, column: key },
      });
    }
    keys.add(row[key]);
    return row;
  });
}
