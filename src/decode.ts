import type { Field } from './document';
import { type FailureStage, type FailureTarget, ReadError } from './errors';

export type Value = number | string | null;
// One row of a series, with each column under the name that the caller gave it.
export type Row = Record<string, Value>;

// Where a reply holds one value or column, and what the contract and the caller allow there.
export type Selection = Pick<Field, 'type' | 'nullable' | 'nullableParents' | 'values'> & {
  name: string;
  path: string[];
  accepted?: string[];
  basis: string;
};

// A null parent ends the path before the leaf. A null at the leaf still needs its own declaration.
const nullParent = Symbol();

// What a reply holds at a path of the contract.
export function lookUp(
  body: unknown,
  path: string[],
  stage: FailureStage,
  target: FailureTarget,
  nullableParents?: number[],
): unknown {
  let value = body;
  for (const [depth, k] of path.entries()) {
    if (value === null && nullableParents?.includes(depth)) return nullParent;
    if (
      !value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, k)
    ) throw new ReadError('invalid_reply', stage, 'missing output', { target });
    value = (value as Record<string, unknown>)[k];
  }
  return value;
}

export function decodeValue(
  body: unknown,
  { path, type, nullable, nullableParents, values, accepted }: Selection,
  stage: FailureStage,
  target: FailureTarget,
): Value {
  const value = lookUp(body, path, stage, target, nullableParents);
  if (value === nullParent) return null;
  if (accepted) {
    const listed = values?.find(item => item === value);
    if (listed === undefined) {
      throw new ReadError('invalid_reply', stage, 'unlisted value', { target });
    }
    // The publisher and its reply are right. The caller does not know this value.
    if (!accepted.includes(listed)) {
      throw new ReadError('incompatible_definition', stage, 'value not accepted', { target });
    }
    return listed;
  }
  const fits = type === 'integer' ? Number.isInteger(value) : Number.isFinite(value);
  if (!fits && !(value === null && nullable)) {
    throw new ReadError('invalid_reply', stage, 'invalid scalar', { target });
  }
  return value as number | null;
}
