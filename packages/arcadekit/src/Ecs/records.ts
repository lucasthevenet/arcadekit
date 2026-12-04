/**
 * What a world keeps beside its tables: where an entity that is not placed
 * stands, the instance of a singleton, what a moment keeps of a singleton,
 * and what a transaction saved.
 *
 * No Effect dependency.
 */
import { makeColumn } from "./Column.ts";
import type { Column } from "./Column.ts";
import type { ComponentDef } from "./component.ts";
import { isKept } from "./fieldKinds.ts";
import type { HeldSingle } from "./Holding.ts";
import type { Columns, SparseSet, Table } from "./Table.ts";

/** Where the record of an entity whose spawn is not applied yet points. */
export const NOT_PLACED = -1;
/** In a `Saved`, the row value that means "every row". */
export const WHOLE = -1;

/** The single instance of a singleton that a world holds. @internal */
export interface Single {
  readonly def: ComponentDef;
  /** One row. */
  readonly columns: Columns;
  /**
   * Its value in a world that hasn't written it, once the world has been given
   * it: what `restore` puts back when the snapshot doesn't hold it.
   */
  initial: Readonly<Record<string, unknown>> | undefined;
  /**
   * False until it is first written. Until then it holds its initial value and
   * behaves as if absent: it isn't saved, and isn't in the hash.
   */
  written: boolean;
  /** What `World.singleton` returns: reads and writes go to `columns`. */
  readonly value: object;
  /** The world's version when it was last written, and its cached hash. */
  version: number;
  hash: number;
  hashedAt: number;
  /** Whether it has a `Field.array`, which is written in place. */
  readonly arrays: boolean;
  /** What the last moment kept of it, and the version it was kept at. */
  kept: KeptSingle | undefined;
  keptAt: number;
}

/**
 * A singleton as a moment holds it: its row of values, which nothing writes,
 * and whether the world had written it. A later moment holds the same one
 * while the singleton is not written. It is the `HeldSingle` its moment's
 * holding lists, and gives the walks its row as one-row columns, which it
 * makes the first time a walk asks for them, and keeps. A capture and a
 * rewind make none, so that a capture copies only a `Field.array`.
 *
 * @internal
 */
export class KeptSingle implements HeldSingle {
  readonly def: ComponentDef;
  /** The one-row columns, once a walk has asked for them. */
  private made: Columns | undefined = undefined;

  constructor(
    /** The singleton it is of. */
    readonly single: Single,
    /**
     * Its value by field: a field's value, a copy of a `Field.array`, and
     * nothing of a field of a kind a moment keeps no copy of, a `transient`
     * one.
     */
    readonly row: Readonly<Record<string, unknown>>,
    readonly written: boolean
  ) {
    this.def = single.def;
  }

  /** Its row as one-row columns, without a field it has nothing of. */
  get columns(): Readonly<Columns> {
    if (this.made === undefined) {
      const { def, row } = this;
      const made: Columns = {};
      for (let f = 0; f < def.fields.length; f++) {
        const kind = def.kinds[f]!;
        if (!isKept(kind)) {
          continue;
        }
        const name = def.fields[f]!;
        if (def.lengths[f] === undefined) {
          const column = makeColumn(kind, 1);
          column[0] = row[name];
          made[name] = column;
        } else {
          // The copy is the column of a `Field.array`'s one row.
          made[name] = row[name] as Column;
        }
      }
      this.made = made;
    }
    return this.made;
  }
}

/** What a transaction saved before a write: one row, or whole columns. @internal */
export interface Saved {
  readonly cols: Columns;
  /** Whose columns they are: a rollback notes that it wrote them. */
  readonly owner: Table | SparseSet | Single;
  readonly def: ComponentDef;
  /** `WHOLE`, or the one row that was saved. */
  readonly row: number;
  /** How many rows `copies` holds when it holds whole columns. */
  readonly count: number;
  /**
   * For each field, a copy of the column's first `count` rows (the array may be
   * longer, since it is reused), or the single row's value.
   */
  readonly copies: unknown[];
}
