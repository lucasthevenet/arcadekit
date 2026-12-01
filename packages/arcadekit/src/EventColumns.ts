/**
 * The rows of an event kept in columns, as `Event.columns` defines one: a
 * typed array for each field, in the order the event defines them, and how
 * many rows they hold. The world keeps an event's waiting rows in one, the
 * outbox keeps a copy of what each run emitted in another, and each reader
 * reads into one of its own, the `Event.Batch` it hands out.
 *
 * No Effect dependency.
 */
import type { FieldKind } from "./Ecs/component.ts";
import { addColumn } from "./Ecs/hash.ts";
import type { Batch, ColumnFields, Columns } from "./Event.ts";

/** The typed array of each kind of number a field holds. */
const ARRAYS = {
  f32: Float32Array,
  f64: Float64Array,
  i32: Int32Array,
  u32: Uint32Array,
  u16: Uint16Array,
  u8: Uint8Array,
};

/** A column of numbers, of whichever kind its field is. */
type Numbers = InstanceType<(typeof ARRAYS)[keyof typeof ARRAYS]>;

/** The typed array of a field's kind, which `Event.columns` checked is a number. */
const arrayOf = (kind: FieldKind) => ARRAYS[kind as keyof typeof ARRAYS];

/**
 * The most fields an event kept in columns has: `push` takes one number for
 * each, and no array.
 *
 * @internal
 */
export const MOST_FIELDS = 8;

/** The fields of an event kept in columns, in order. */
interface Shape {
  readonly names: readonly string[];
  readonly kinds: readonly FieldKind[];
}

const shapeOf = (fields: ColumnFields): Shape => {
  const names = Object.keys(fields);
  return { names, kinds: names.map((name) => fields[name]!.kind) };
};

/**
 * Rows of one event kept in columns.
 *
 * @internal
 */
export class Rows implements Batch<ColumnFields> {
  readonly def: Columns<ColumnFields>;
  count = 0;
  /** The columns by field name, as a reader reads them. */
  readonly columns: Record<string, Numbers>;
  private readonly shape: Shape;
  /** The same columns, in the order of the fields. */
  private readonly list: Numbers[];
  private capacity: number;

  constructor(
    def: Columns<ColumnFields>,
    capacity = 0,
    shape: Shape = shapeOf(def.fields),
    list: Numbers[] = shape.kinds.map((kind) => new (arrayOf(kind))(capacity))
  ) {
    this.def = def;
    this.shape = shape;
    this.capacity = capacity;
    this.list = list;
    this.columns = {};
    this.named();
  }

  /** Points `columns` at the columns of `list`. */
  private named(): void {
    const { list, columns } = this;
    const { names } = this.shape;
    for (let f = 0; f < names.length; f++) {
      columns[names[f]!] = list[f]!;
    }
  }

  /** Makes room for `rows` rows, keeping those it holds. */
  private reserve(rows: number): void {
    if (rows <= this.capacity) {
      return;
    }
    const capacity = Math.max(rows, this.capacity * 2, 16);
    const { kinds } = this.shape;
    for (let f = 0; f < kinds.length; f++) {
      const grown = new (arrayOf(kinds[f]!))(capacity);
      grown.set(this.list[f]!);
      this.list[f] = grown;
    }
    this.capacity = capacity;
    this.named();
  }

  /**
   * Adds a row: one number for each field, in order. Its arguments are
   * named, not gathered into an array, so that a call makes nothing.
   */
  push(
    a: number,
    b: number,
    c: number,
    d: number,
    e: number,
    f: number,
    g: number,
    h: number
  ): void {
    const at = this.count;
    if (at === this.capacity) {
      this.reserve(at + 1);
    }
    const { list } = this;
    const n = list.length;
    if (n > 0) list[0]![at] = a;
    if (n > 1) list[1]![at] = b;
    if (n > 2) list[2]![at] = c;
    if (n > 3) list[3]![at] = d;
    if (n > 4) list[4]![at] = e;
    if (n > 5) list[5]![at] = f;
    if (n > 6) list[6]![at] = g;
    if (n > 7) list[7]![at] = h;
    this.count = at + 1;
  }

  /** Adds rows `[start, end)` of `from`, rows of the same event, after its own. */
  append(from: Rows, start: number, end: number): void {
    const at = this.count;
    this.reserve(at + end - start);
    const { list } = this;
    for (let f = 0; f < list.length; f++) {
      const to = list[f]!;
      const source = from.list[f]!;
      for (let i = start, j = at; i < end; i++, j++) {
        to[j] = source[i]!;
      }
    }
    this.count = at + end - start;
  }

  /**
   * Returns a copy of rows `[start, end)`. Its columns share one buffer: a
   * buffer costs a few microseconds to make, whatever its size.
   */
  slice(start: number, end: number): Rows {
    const rows = end - start;
    const { kinds } = this.shape;
    // Each column begins on a multiple of eight bytes, as its kind needs.
    const sizes = kinds.map(
      (kind) => Math.ceil((arrayOf(kind).BYTES_PER_ELEMENT * rows) / 8) * 8
    );
    const buffer = new ArrayBuffer(sizes.reduce((sum, size) => sum + size, 0));
    let at = 0;
    const list = kinds.map((kind, f) => {
      const column = new (arrayOf(kind))(buffer, at, rows);
      column.set(this.list[f]!.subarray(start, end));
      at += sizes[f]!;
      return column;
    });
    const copy = new Rows(this.def, rows, this.shape, list);
    copy.count = rows;
    return copy;
  }

  /** Drops the `rows` oldest rows. */
  drop(rows: number): void {
    const { list } = this;
    for (let f = 0; f < list.length; f++) {
      list[f]!.copyWithin(0, rows, this.count);
    }
    this.count -= rows;
  }

  /** Keeps no more than the `rows` oldest rows. */
  truncate(rows: number): void {
    this.count = Math.min(this.count, rows);
  }

  /** Row `i` as an object of its fields, by name: `into`, filled, when given. */
  row(i: number, out: Record<string, number> = {}): Record<string, number> {
    const { names } = this.shape;
    for (let f = 0; f < names.length; f++) {
      out[names[f]!] = this.list[f]![i]!;
    }
    return out;
  }

  /** Every row, as `row` gives it. */
  objects(): Record<string, number>[] {
    const out: Record<string, number>[] = [];
    for (let i = 0; i < this.count; i++) {
      out.push(this.row(i));
    }
    return out;
  }

  /** Adds a row given as an object of its fields, by name. */
  add(row: Readonly<Record<string, number>>): void {
    const at = this.count;
    this.reserve(at + 1);
    const { names } = this.shape;
    for (let f = 0; f < names.length; f++) {
      this.list[f]![at] = row[names[f]!]!;
    }
    this.count = at + 1;
  }

  /** Row `i` as its numbers, in the order of the fields. */
  numbers(i: number): number[] {
    return this.list.map((column) => column[i]!);
  }

  /** Whether row `i` holds `numbers`, as `numbers` gives them. */
  holds(i: number, numbers: readonly number[]): boolean {
    const { list } = this;
    for (let f = 0; f < list.length; f++) {
      if (!Object.is(list[f]![i], numbers[f])) {
        return false;
      }
    }
    return true;
  }

  /** Folds the rows into a hash state, a column at a time. */
  hash(state: number): number {
    const { kinds } = this.shape;
    let h = state;
    for (let f = 0; f < kinds.length; f++) {
      h = addColumn(h, kinds[f]!, this.list[f]!, this.count);
    }
    return h;
  }
}
