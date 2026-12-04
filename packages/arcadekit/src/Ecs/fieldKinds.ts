/**
 * What each kind of field is to the core: the array a column of it is, what
 * it holds where no value is given, what the hash covers of it, what a
 * snapshot writes and reads of it, what a moment copies of it and what a
 * world's contents show of it. The columns, the hash, a snapshot, a moment
 * and the contents read it here.
 *
 * What else a part decides by kind is not in this table: how an accessor
 * reads and writes a field (`DEFINE_FIELD`), what a component given bare holds
 * beyond a `blank` (`bareField`), which kinds give a component a bare value of
 * its own, `json` and `ref` (`bareOf`), the numbers a migration lets a field
 * take (`rangeOf`), that a migration stores an entity as its id (`storedOf`),
 * and the kinds a load widens a field to (`WIDER`).
 *
 * A kind added to `FieldKind` is a compile error here until it has its rules,
 * and in `DEFINE_FIELD`, `WIDER` and the test of this table until each says
 * it, and in `rangeOf` too when its column holds numbers. A value added to a
 * rule is a compile error in each part that reads the rule by its values: a
 * switch that ends with a `never` check, or a record keyed by them.
 *
 * - `column`: `makeColumn`, `isBoxed`, and `BYTES` here.
 * - `hashed`: `addColumn` and `addColumnPerRow`.
 * - `saved`: `writeColumn`, `readColumn`, `skipRow`, `isSaved`, and in
 *   `format.ts` `refusal`, the message of a value refused, and
 *   `isSavedAsValues`, which `refuseUnsaved` asks.
 * - `kept`: `isKept`.
 *
 * `blank` is a value that is read as it is, so nothing switches over it.
 *
 * No Effect dependency.
 */
import type { FieldKind } from "./component.ts";

/**
 * What a `Field.entity` holds where no entity was given to it, in a
 * component given bare or in a value that leaves it out: the `blank` of the
 * kind `entity`. It is no id: its generation would be -1, which no slot has,
 * so `isAlive` is false for it and `live` returns undefined. The id 0 is the
 * first entity a world spawns.
 *
 * It is here because this module imports nothing at run time. `component.ts`
 * imports this table, so a constant of `component.ts` that the table read
 * would not be set yet when `component.ts` loads first.
 *
 * @internal
 */
export const NO_ENTITY = -1;

/** The array a column is: a typed array of one type of number, or `values`, an array of any values. */
export type ColumnType =
  | "f32"
  | "f64"
  | "i32"
  | "u32"
  | "u16"
  | "u8"
  | "values";

/**
 * What the hash folds in of a column:
 *
 * - `float32`: each number's 32 bits, every NaN as the same NaN.
 * - `float64`: each number's 64 bits, low word first, every NaN as the same NaN.
 * - `words`: each number's 32 bits as they are.
 * - `id`: each entity id's 64 bits as they are, low word first.
 * - `small`: each number as a word.
 * - `data`: each value as plain data.
 * - `encoded`: each value as plain data, once its codec has encoded it.
 * - `nothing`: nothing.
 */
export type HashedAs =
  | "float32"
  | "float64"
  | "words"
  | "id"
  | "small"
  | "data"
  | "encoded"
  | "nothing";

/**
 * What a snapshot writes and reads of a column:
 *
 * - `bytes`: its numbers' bytes, as they are in memory.
 * - `id`: its ids' bytes, eight each, and four each in a snapshot older than
 *   format 3.
 * - `data`: each value as plain data, a tag byte and the value.
 * - `encoded`: each value as its codec encodes it, as plain data. A reader
 *   that has no codec holds it in that form.
 * - `nothing`: nothing. It reads as undefined.
 */
export type SavedAs = "bytes" | "id" | "data" | "encoded" | "nothing";

/**
 * What a moment copies of a column, and so what a world's contents show of
 * it:
 *
 * - `rows`: a copy of its rows. The contents show its value, in the world and
 *   in a moment alike.
 * - `nothing`: no copy. The contents show its value in the world as it is,
 *   and nothing of it in a moment.
 */
export type KeptAs = "rows" | "nothing";

/** What every part of the core that reads a field by its kind does with it. */
export interface FieldRules {
  /**
   * The byte a snapshot writes for the kind, and one less than the word the
   * hash folds in for it. A save holds it, so it never changes.
   */
  readonly code: number;
  /** The array a column of it is. */
  readonly column: ColumnType;
  /**
   * What it holds where no value is given: 0, the id of no entity, or
   * undefined. It is read as it is, so nothing switches over it.
   */
  readonly blank: 0 | typeof NO_ENTITY | undefined;
  /** Whether `Field.array` takes it. */
  readonly arrays: boolean;
  readonly hashed: HashedAs;
  readonly saved: SavedAs;
  readonly kept: KeptAs;
}

/** The rules of each kind of field, with the type of each value as it is. */
const RULES = {
  f32: {
    code: 0,
    column: "f32",
    blank: 0,
    arrays: true,
    hashed: "float32",
    saved: "bytes",
    kept: "rows",
  },
  f64: {
    code: 1,
    column: "f64",
    blank: 0,
    arrays: true,
    hashed: "float64",
    saved: "bytes",
    kept: "rows",
  },
  i32: {
    code: 2,
    column: "i32",
    blank: 0,
    arrays: true,
    hashed: "words",
    saved: "bytes",
    kept: "rows",
  },
  u32: {
    code: 3,
    column: "u32",
    blank: 0,
    arrays: true,
    hashed: "words",
    saved: "bytes",
    kept: "rows",
  },
  u16: {
    code: 4,
    column: "u16",
    blank: 0,
    arrays: true,
    hashed: "small",
    saved: "bytes",
    kept: "rows",
  },
  u8: {
    code: 5,
    column: "u8",
    blank: 0,
    arrays: true,
    hashed: "small",
    saved: "bytes",
    kept: "rows",
  },
  // An id is a whole number below 2^53, which a 64-bit float holds.
  entity: {
    code: 6,
    column: "f64",
    blank: NO_ENTITY,
    arrays: false,
    hashed: "id",
    saved: "id",
    kept: "rows",
  },
  json: {
    code: 7,
    column: "values",
    blank: undefined,
    arrays: false,
    hashed: "data",
    saved: "data",
    kept: "rows",
  },
  ref: {
    code: 8,
    column: "values",
    blank: undefined,
    arrays: false,
    hashed: "encoded",
    saved: "encoded",
    kept: "rows",
  },
  transient: {
    code: 9,
    column: "values",
    blank: undefined,
    arrays: false,
    hashed: "nothing",
    saved: "nothing",
    kept: "nothing",
  },
} as const satisfies Readonly<Record<FieldKind, FieldRules>>;

/**
 * The rules of each kind of field.
 *
 * @internal
 */
export const FIELD_KINDS: Readonly<Record<FieldKind, FieldRules>> = RULES;

/**
 * A kind whose column `FIELD_KINDS` says is a typed array of numbers.
 *
 * @internal
 */
export type NumberKind = {
  [K in FieldKind]: (typeof RULES)[K]["column"] extends "values" ? never : K;
}[FieldKind];

/**
 * The error of a rule that no case handles: what a switch over a rule of
 * `FIELD_KINDS` ends with, so that a value added to the rule is a compile
 * error there.
 *
 * @internal
 */
export const unhandledRule = (rule: never): Error =>
  new Error(`No case handles the field rule "${String(rule)}".`);

/** Bytes per number of each typed array, and none for an array of values. */
const BYTES: Readonly<Record<ColumnType, number>> = {
  f32: 4,
  f64: 8,
  i32: 4,
  u32: 4,
  u16: 2,
  u8: 1,
  values: 0,
};

/**
 * Bytes per number of a column of the kind, and 0 for a column of values.
 *
 * @internal
 */
export const widthOf = (kind: FieldKind): number =>
  BYTES[FIELD_KINDS[kind].column];

/**
 * Whether a moment copies a column of the kind.
 *
 * @internal
 */
export const isKept = (kind: FieldKind): boolean => {
  const { kept } = FIELD_KINDS[kind];
  switch (kept) {
    case "rows": {
      return true;
    }
    case "nothing": {
      return false;
    }
    default: {
      throw unhandledRule(kept);
    }
  }
};

/**
 * Whether a snapshot writes anything of a column of the kind.
 *
 * @internal
 */
export const isSaved = (kind: FieldKind): boolean => {
  const { saved } = FIELD_KINDS[kind];
  switch (saved) {
    case "bytes":
    case "id":
    case "data":
    case "encoded": {
      return true;
    }
    case "nothing": {
      return false;
    }
    default: {
      throw unhandledRule(saved);
    }
  }
};

/**
 * The kind a snapshot writes the byte `code` for, or undefined for a byte of
 * no kind.
 *
 * @internal
 */
export const kindOfCode: readonly (FieldKind | undefined)[] = (() => {
  const kinds: FieldKind[] = [];
  for (const [kind, { code }] of Object.entries(FIELD_KINDS)) {
    kinds[code] = kind as FieldKind;
  }
  return kinds;
})();
