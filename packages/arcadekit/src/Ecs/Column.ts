/**
 * The columns a table holds a field in: a typed array for a number, an array
 * for any other value. A `Field.array` of n numbers is a typed array of n
 * numbers a row, row after row: row r is its numbers [r × n, r × n + n).
 *
 * No Effect dependency.
 */
import type { FieldKind, NumberColumn } from "./component.ts";
import { FIELD_KINDS } from "./fieldKinds.ts";

export type Column =
  | Float32Array
  | Float64Array
  | Int32Array
  | Uint32Array
  | Uint16Array
  | Uint8Array
  | unknown[];

/** A column of `capacity` values of a kind, the array `FIELD_KINDS` says. */
export const makeColumn = (kind: FieldKind, capacity: number): Column => {
  const { column } = FIELD_KINDS[kind];
  switch (column) {
    case "f32": {
      return new Float32Array(capacity);
    }
    case "f64": {
      return new Float64Array(capacity);
    }
    case "i32": {
      return new Int32Array(capacity);
    }
    case "u32": {
      return new Uint32Array(capacity);
    }
    case "u16": {
      return new Uint16Array(capacity);
    }
    case "u8": {
      return new Uint8Array(capacity);
    }
    case "values": {
      return Array.from({ length: capacity }, () => undefined);
    }
    default: {
      const never: never = column;
      throw new Error(`A column is of ${String(never)}, which no array is.`);
    }
  }
};

export const growColumn = (
  kind: FieldKind,
  old: Column,
  capacity: number
): Column => {
  const next = makeColumn(kind, capacity);
  if (Array.isArray(old)) {
    const from = old as unknown[];
    const to = next as unknown[];
    for (let i = 0; i < from.length; i++) {
      to[i] = from[i];
    }
  } else {
    (next as Float32Array).set(old as Float32Array);
  }
  return next;
};

/**
 * Copies row `from` of a column into row `to` of another of the same field:
 * one value, or `length` numbers of a `Field.array`.
 */
export const copyRow = (
  source: Column,
  from: number,
  target: Column,
  to: number,
  length: number | undefined
): void => {
  if (length === undefined) {
    target[to] = source[from];
  } else {
    (target as NumberColumn).set(
      (source as NumberColumn).subarray(from * length, from * length + length),
      to * length
    );
  }
};

/** Copies row `from` of a column into its row `to`: one value, or `length` numbers of a `Field.array`. */
export const moveRow = (
  column: Column,
  from: number,
  to: number,
  length: number | undefined
): void => {
  if (length === undefined) {
    column[to] = column[from];
  } else {
    (column as NumberColumn).copyWithin(
      to * length,
      from * length,
      from * length + length
    );
  }
};
