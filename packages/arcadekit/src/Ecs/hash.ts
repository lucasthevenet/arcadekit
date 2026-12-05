/**
 * The arithmetic behind `World.hash`: a 32-bit hash built one 32-bit word at a
 * time, using only 32-bit integer arithmetic, so it produces the same number on
 * every machine and in every JavaScript engine.
 *
 * `add` is the MurmurHash3 mixing step. For a given state, two different words
 * always produce two different states, and for a given word, so do two
 * different states. A change to one word of the input therefore always changes
 * the result: it can't cancel out later.
 *
 * No Effect dependency.
 */
import type { Column } from "./Column.ts";
import type { FieldKind, NumberColumn, RefCodec } from "./component.ts";
import { FIELD_KINDS, unhandledRule } from "./fieldKinds.ts";

/** Folds one 32-bit word into a hash state. */
export const add = (state: number, word: number): number => {
  let k = Math.imul(word, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  const h = state ^ k;
  return (Math.imul((h << 13) | (h >>> 19), 5) + 0xe6546b64) | 0;
};

/** Scrambles a state so every bit of it depends on every bit of the input. */
export const finish = (state: number): number => {
  let h = state;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

export const addString = (state: number, text: string): number => {
  let h = add(state, text.length);
  for (let i = 0; i < text.length; i++) {
    h = add(h, text.charCodeAt(i));
  }
  return h;
};

// A float is hashed by its bits. Every NaN counts as the same NaN, because
// which bits a NaN carries is the one thing engines do not agree on.
const NAN_32 = 0x7fc00000;
const NAN_64_HIGH = 0x7ff80000;
const isNan32 = (bits: number): boolean =>
  (bits & 0x7f800000) === 0x7f800000 && (bits & 0x007fffff) !== 0;
const isNan64 = (low: number, high: number): boolean =>
  (high & 0x7ff00000) === 0x7ff00000 && ((high & 0x000fffff) | low) !== 0;

// Which half of a 64-bit float comes first in memory depends on the machine.
const LOW_FIRST = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const LOW = LOW_FIRST ? 0 : 1;
const HIGH = LOW_FIRST ? 1 : 0;

const float64 = new Float64Array(1);
const float64Words = new Uint32Array(float64.buffer);

const addFloat64 = (state: number, value: number): number => {
  float64[0] = value;
  const low = float64Words[LOW]!;
  const high = float64Words[HIGH]!;
  return isNan64(low, high)
    ? add(add(state, 0), NAN_64_HIGH)
    : add(add(state, low), high);
};

// What kind of value a field holds is part of its hash, so that the number
// 1, the string "1" and `true` are three different things.
const DATA_UNDEFINED = 1;
const DATA_NULL = 2;
const DATA_BOOLEAN = 3;
const DATA_NUMBER = 4;
const DATA_STRING = 5;
const DATA_BIGINT = 6;
const DATA_JSON = 7;

/** Returns the JSON text of an array or an object. A function or a symbol has none. */
const jsonText = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? "";
  } catch (error) {
    throw new Error(
      `A json field holds a value that JSON cannot write, so the world cannot be hashed or saved: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * Folds one value of plain data into a hash state. Strings, numbers, booleans,
 * bigints, null and undefined are hashed by value. An array or an object is
 * hashed as its `JSON.stringify` text, which is the form a snapshot saves it
 * in.
 */
export const addData = (state: number, value: unknown): number => {
  switch (typeof value) {
    case "undefined": {
      return add(state, DATA_UNDEFINED);
    }
    case "boolean": {
      return add(add(state, DATA_BOOLEAN), value ? 1 : 0);
    }
    case "number": {
      return addFloat64(add(state, DATA_NUMBER), value);
    }
    case "string": {
      return addString(add(state, DATA_STRING), value);
    }
    case "bigint": {
      return addString(add(state, DATA_BIGINT), value.toString());
    }
    default: {
      if (value === null) {
        return add(state, DATA_NULL);
      }
      return addString(add(state, DATA_JSON), jsonText(value));
    }
  }
};

/**
 * Whether two values of plain data are the same to `addData`: of one type,
 * two numbers whose bits are the same, every NaN the same and 0 apart from
 * -0, and two arrays or objects of the same JSON text. One object is the same
 * as itself, and is not written. It throws for two arrays or objects, not one
 * object, of which JSON cannot write one.
 */
export const sameData = (x: unknown, y: unknown): boolean => {
  switch (typeof x) {
    case "number": {
      return typeof y === "number" && Object.is(x, y);
    }
    case "undefined":
    case "boolean":
    case "string":
    case "bigint": {
      return x === y;
    }
    default: {
      if (x === null || y === null) {
        return x === y;
      }
      const other = typeof y;
      return (
        (other === "object" || other === "function" || other === "symbol") &&
        (x === y || jsonText(x) === jsonText(y))
      );
    }
  }
};

/**
 * Folds `count` 32-bit words into a hash state, in order.
 *
 * Four states each take every fourth word, and are folded together at the end.
 * A single state would wait for each step to finish before starting the next;
 * four overlap, which measured about a third faster. A changed word still
 * always changes the result.
 */
const addWords = (state: number, words: Uint32Array, count: number): number => {
  let a = state;
  let b = state ^ 1;
  let c = state ^ 2;
  let d = state ^ 3;
  let i = 0;
  for (; i + 3 < count; i += 4) {
    a = add(a, words[i]!);
    b = add(b, words[i + 1]!);
    c = add(c, words[i + 2]!);
    d = add(d, words[i + 3]!);
  }
  for (; i < count; i++) {
    a = add(a, words[i]!);
  }
  return add(add(add(a, b), c), d);
};

/** Like `addWords`, for the bits of 32-bit floats. */
const addFloat32s = (
  state: number,
  words: Uint32Array,
  count: number
): number => {
  let a = state;
  let b = state ^ 1;
  let c = state ^ 2;
  let d = state ^ 3;
  let i = 0;
  for (; i + 3 < count; i += 4) {
    const w0 = words[i]!;
    const w1 = words[i + 1]!;
    const w2 = words[i + 2]!;
    const w3 = words[i + 3]!;
    a = add(a, isNan32(w0) ? NAN_32 : w0);
    b = add(b, isNan32(w1) ? NAN_32 : w1);
    c = add(c, isNan32(w2) ? NAN_32 : w2);
    d = add(d, isNan32(w3) ? NAN_32 : w3);
  }
  for (; i < count; i++) {
    const w = words[i]!;
    a = add(a, isNan32(w) ? NAN_32 : w);
  }
  return add(add(add(a, b), c), d);
};

/**
 * Folds rows `[0, count)` of a column into a hash state, in order, as
 * `FIELD_KINDS` says the hash covers its kind. This loop determines what
 * hashing a large world costs.
 */
export const addColumn = (
  state: number,
  kind: FieldKind,
  column: Column,
  count: number,
  codec?: RefCodec<unknown>
): number => {
  let h = state;
  const { hashed } = FIELD_KINDS[kind];
  switch (hashed) {
    case "float32": {
      const { buffer, byteOffset } = column as Float32Array;
      return addFloat32s(h, new Uint32Array(buffer, byteOffset, count), count);
    }
    case "words": {
      // The same bits, read as unsigned so that one loop serves both.
      const { buffer, byteOffset } = column as Int32Array | Uint32Array;
      return addWords(h, new Uint32Array(buffer, byteOffset, count), count);
    }
    case "small": {
      const values = column as Uint8Array | Uint16Array;
      for (let i = 0; i < count; i++) {
        h = add(h, values[i]!);
      }
      return h;
    }
    case "id": {
      // An entity's id is a whole number kept as a 64-bit float, and never
      // NaN: its two words as they are, low word first, in the loop that
      // takes words four at a time. Going through the loop for floats,
      // which looks at each for NaN, made hashing a world of four float
      // fields half as slow again.
      const { buffer, byteOffset } = column as Float64Array;
      const words = new Uint32Array(buffer, byteOffset, count * 2);
      if (LOW_FIRST) {
        return addWords(h, words, count * 2);
      }
      // A machine that keeps the high word first: the same words, in the
      // order every other machine has them.
      const ordered = new Uint32Array(count * 2);
      for (let i = 0; i < count; i++) {
        ordered[2 * i] = words[2 * i + 1]!;
        ordered[2 * i + 1] = words[2 * i]!;
      }
      return addWords(h, ordered, count * 2);
    }
    case "float64": {
      const { buffer, byteOffset } = column as Float64Array;
      const words = new Uint32Array(buffer, byteOffset, count * 2);
      for (let i = 0; i < count; i++) {
        const low = words[2 * i + LOW]!;
        const high = words[2 * i + HIGH]!;
        h = isNan64(low, high)
          ? add(add(h, 0), NAN_64_HIGH)
          : add(add(h, low), high);
      }
      return h;
    }
    case "data": {
      const values = column as unknown[];
      for (let i = 0; i < count; i++) {
        h = addData(h, values[i]);
      }
      return h;
    }
    case "encoded": {
      const values = column as unknown[];
      for (let i = 0; i < count; i++) {
        h = addData(h, codec!.encode(values[i]));
      }
      return h;
    }
    case "nothing": {
      // Not part of the game's state: not saved, so not hashed.
      return h;
    }
    default: {
      throw unhandledRule(hashed);
    }
  }
};

/**
 * Like `addColumn`, but folds each row into its own state, `states[i]`. Used
 * where the order of the rows must not matter. A row of a `Field.array` is
 * its `length` numbers, folded in as `addColumn` folds them.
 */
export const addColumnPerRow = (
  states: Int32Array,
  kind: FieldKind,
  column: Column,
  count: number,
  codec?: RefCodec<unknown>,
  length?: number
): void => {
  if (length !== undefined) {
    const numbers = column as NumberColumn;
    for (let i = 0; i < count; i++) {
      states[i] = addColumn(
        states[i]!,
        kind,
        numbers.subarray(i * length, i * length + length),
        length
      );
    }
    return;
  }
  const { hashed } = FIELD_KINDS[kind];
  switch (hashed) {
    case "float32": {
      const { buffer, byteOffset } = column as Float32Array;
      const words = new Uint32Array(buffer, byteOffset, count);
      for (let i = 0; i < count; i++) {
        const bits = words[i]!;
        states[i] = add(states[i]!, isNan32(bits) ? NAN_32 : bits);
      }
      return;
    }
    case "id":
    case "float64": {
      const values = column as Float64Array;
      for (let i = 0; i < count; i++) {
        states[i] = addFloat64(states[i]!, values[i]!);
      }
      return;
    }
    case "data": {
      const values = column as unknown[];
      for (let i = 0; i < count; i++) {
        states[i] = addData(states[i]!, values[i]);
      }
      return;
    }
    case "encoded": {
      const values = column as unknown[];
      for (let i = 0; i < count; i++) {
        states[i] = addData(states[i]!, codec!.encode(values[i]));
      }
      return;
    }
    case "nothing": {
      return;
    }
    case "words":
    case "small": {
      const values = column as Uint32Array;
      for (let i = 0; i < count; i++) {
        states[i] = add(states[i]!, values[i]!);
      }
      return;
    }
    default: {
      throw unhandledRule(hashed);
    }
  }
};

/**
 * Marks in `differs` each pair of rows whose values of one field the hash
 * tells apart, as `FIELD_KINDS` says it covers the kind: pair `p` is row
 * `rowsA[p]` of column `a` and row `rowsB[p]` of column `b`, and a row of a
 * `Field.array` is its `length` numbers. Two numbers differ when their bits
 * do, with every NaN the same and 0 apart from -0. Two values of plain data
 * differ unless `sameData` says they are the same, and two values a codec
 * encodes when they are not the same object and their encodings differ. A
 * field of a kind the hash covers nothing of never differs, and its columns
 * are not read.
 *
 * It reads the kind's rule once, and goes over the pairs in one loop.
 */
export const markDiffering = (
  differs: Uint8Array,
  kind: FieldKind,
  a: Column,
  rowsA: ArrayLike<number>,
  b: Column,
  rowsB: ArrayLike<number>,
  pairs: number,
  length: number | undefined,
  codec: RefCodec<unknown> | undefined
): void => {
  const { hashed } = FIELD_KINDS[kind];
  switch (hashed) {
    case "float32":
    case "float64":
    case "words":
    case "small":
    case "id": {
      const x = a as NumberColumn;
      const y = b as NumberColumn;
      const n = length ?? 1;
      for (let p = 0; p < pairs; p++) {
        const i = rowsA[p]! * n;
        const j = rowsB[p]! * n;
        for (let k = 0; k < n; k++) {
          if (!Object.is(x[i + k], y[j + k])) {
            differs[p] = 1;
            break;
          }
        }
      }
      return;
    }
    case "data": {
      const x = a as unknown[];
      const y = b as unknown[];
      for (let p = 0; p < pairs; p++) {
        if (!sameData(x[rowsA[p]!], y[rowsB[p]!])) {
          differs[p] = 1;
        }
      }
      return;
    }
    case "encoded": {
      const x = a as unknown[];
      const y = b as unknown[];
      for (let p = 0; p < pairs; p++) {
        const v = x[rowsA[p]!];
        const w = y[rowsB[p]!];
        if (v !== w && !sameData(codec!.encode(v), codec!.encode(w))) {
          differs[p] = 1;
        }
      }
      return;
    }
    case "nothing": {
      return;
    }
    default: {
      throw unhandledRule(hashed);
    }
  }
};

/** What a `Field.array`'s type is folded in with, before its length. */
const ARRAY = 0x41_52_52_59;

/**
 * Returns a component's identity as the hash sees it: its name, and the name
 * and type of each field, in definition order. A field's type is folded in as
 * one more than its code in `FIELD_KINDS`. A `Field.array`'s type is its
 * numbers' type and its length.
 */
export const shapeOf = (
  name: string,
  fields: readonly string[],
  kinds: readonly FieldKind[],
  lengths: readonly (number | undefined)[]
): number => {
  let h = addString(0, name);
  h = add(h, fields.length);
  for (let f = 0; f < fields.length; f++) {
    h = add(addString(h, fields[f]!), FIELD_KINDS[kinds[f]!].code + 1);
    const length = lengths[f];
    if (length !== undefined) {
      h = add(add(h, ARRAY), length);
    }
  }
  return finish(h);
};
