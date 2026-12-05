/**
 * What a world holds at one moment, described once, and the walks that read
 * it: the hash, the snapshot, the contents, and the difference, which reads
 * two. The world as it is gives a holding that points at its own tables,
 * sets and singletons, and a moment gives one of what it kept, so that each
 * walk reads the world now and a moment it has left alike, and reads nothing
 * else of it.
 *
 * No Effect dependency.
 */
import {
  GENERATIONS,
  INDEX_MASK,
  entityOf,
  idOf,
  isBoxed,
  makeEntity,
} from "./component.ts";
import type { ComponentDef, Entity } from "./component.ts";
import { widthOf } from "./fieldKinds.ts";
import { write } from "./format.ts";
import type { SnapshotStore } from "./format.ts";
import {
  add,
  addColumn,
  addColumnPerRow,
  addData,
  addString,
  finish,
  markDiffering,
  sameData,
} from "./hash.ts";
import type { Single } from "./records.ts";
import { SnapshotError } from "./snapshot.ts";
import type { Store } from "./Store.ts";
import { byName, readRow } from "./Table.ts";
import type { Columns, SparseSet, Table } from "./Table.ts";

/**
 * A table as a holding describes it: its components in order of name, its
 * rows, and its columns by component id. A world's `Table` is one, and a
 * moment's `Kept`, whose columns are copies, is another.
 *
 * @internal
 */
export interface HeldTable {
  readonly components: readonly ComponentDef[];
  readonly count: number;
  /** The id of the entity in each row, in its first `count` elements. */
  readonly entities: Float64Array;
  readonly columns: readonly (Readonly<Columns> | undefined)[];
}

/**
 * A sparse set as a holding describes it. A world's `SparseSet` is one, and
 * a moment's `KeptSet` another.
 *
 * @internal
 */
export interface HeldSet {
  readonly def: ComponentDef;
  readonly count: number;
  /** The index of each member, in its first `count` elements. */
  readonly dense: Uint32Array;
  readonly columns: Readonly<Columns>;
}

/**
 * A singleton as a holding describes it: its one row, as columns, and
 * whether the world had written it. A world's `Single` is one, and a
 * moment's `KeptSingle` another, which makes its columns the first time a
 * walk reads them. A walk reads them only of a singleton whose row it reads.
 *
 * @internal
 */
export interface HeldSingle {
  readonly def: ComponentDef;
  readonly columns: Readonly<Columns>;
  readonly written: boolean;
}

/**
 * Where the world as it is keeps the hash of each part it hashed last: on its
 * own tables, sets and singletons, the same ones its holding lists, in the
 * same order.
 *
 * @internal
 */
export interface HashCache {
  readonly tables: readonly Table[];
  readonly sets: readonly SparseSet[];
  readonly singles: readonly Single[];
}

/**
 * What a world holds at one moment: the ids to come, the tables in order with
 * their rows and columns, the sparse sets, the singletons, the random state,
 * and each store with its moment. The hash, a snapshot, the contents and a
 * difference read this and nothing else.
 *
 * @internal
 */
export interface Holding {
  /** Whether it is of a moment, whose columns are copies, less those of a kind a moment keeps no copy of. */
  readonly past: boolean;
  /** How many slots have ever been used: every index is below it. */
  readonly slots: number;
  /** How many entities are alive. */
  readonly alive: number;
  /** The freed slots, in the order they will be used again. */
  readonly freed: readonly number[];
  /** The generation of every slot, in its first `slots` elements. */
  readonly generations: Uint32Array;
  /** Every table, in the order queries visit them, the empty ones too. */
  readonly tables: readonly HeldTable[];
  /** Every sparse set, in order of name, the empty ones too. */
  readonly sets: readonly HeldSet[];
  /** Every singleton the world has read or written, in order of name. */
  readonly singles: readonly HeldSingle[];
  /** The random generator's four words. */
  readonly random: Uint32Array;
  /** Every store attached, in order of name. */
  readonly stores: readonly Store[];
  /** The moment of the store at place `s` of `stores`: what it captured. */
  heldBy(s: number): unknown;
  /** By component id: what the hash folds in for the component itself. */
  readonly shapes: readonly number[];
  /** Where the world as it is keeps its hashes, and none for a moment. */
  readonly cache: HashCache | undefined;
}

/** What `hash` folds in before each singleton, to tell it from a sparse set. */
const SINGLETON = 0x53_49_4e_47;

/** How a component is stored, as the byte a snapshot writes for it. @internal */
export const storageOf = (def: ComponentDef): 0 | 1 | 2 =>
  def.single ? 2 : def.storage === "sparse" ? 1 : 0;

/** The hash of rows `[0, count)` of a component's columns, on its own. */
const rowsHash = (
  def: ComponentDef,
  columns: Readonly<Columns>,
  count: number
): number => {
  let h = 0;
  for (let f = 0; f < def.fields.length; f++) {
    h = addColumn(
      h,
      def.kinds[f]!,
      columns[def.fields[f]!]!,
      count * (def.lengths[f] ?? 1),
      def.codecs[f]
    );
  }
  return finish(h);
};

/** Scratch space for the hash: one state per member of a sparse set. */
let memberStates = new Int32Array(64);

/**
 * What `hashOf` covers beyond the holding: whether it keeps what it works out
 * in the cache and reads it, and which parts it leaves out.
 *
 * @internal
 */
export interface Hashing {
  /** The version a part hashed now is noted at, in the cache. */
  readonly at: number;
  /** True to hash every part again, reading nothing of the cache and keeping nothing in it. */
  readonly full: boolean;
  /** False to leave out the stores the stages between ticks may change. */
  readonly betweenTicks: boolean;
  /** A singleton to leave out. */
  readonly without: ComponentDef | undefined;
}

/**
 * The hash of a holding: what `World.hash` says it covers, in the order it
 * covers it. A part the cache holds the hash of, and that did not change since,
 * is not hashed again.
 *
 * @internal
 */
export const hashOf = (holding: Holding, hashing: Hashing): number => {
  const { at, betweenTicks, full, without } = hashing;
  const cache = full ? undefined : holding.cache;
  const { shapes } = holding;
  // The ids to come: the next unused index, then the freed slots in the
  // order they will be reused, each with the generation it will get.
  let h = add(add(0, holding.slots), holding.alive);
  const { freed } = holding;
  h = add(h, freed.length);
  if (freed.length > 0) {
    const { generations } = holding;
    for (let i = 0; i < freed.length; i++) {
      const index = freed[i]!;
      h = add(add(h, index), generations[index]!);
    }
  }

  // Tables, in the order queries visit them. An empty table is included:
  // where it stands decides where its future entities are visited.
  // Each column is hashed on its own and folded in as one word, so a
  // column that did not change since the last hash is not hashed again.
  const { tables } = holding;
  const tablesCached = cache?.tables;
  h = add(h, tables.length);
  for (let t = 0; t < tables.length; t++) {
    const table = tables[t]!;
    const { components, count } = table;
    const cached = tablesCached?.[t];
    h = add(add(h, components.length), count);
    // An entity's id carries its generation.
    if (cached === undefined || cached.shaped > cached.entitiesHashedAt) {
      const sub = finish(addColumn(0, "entity", table.entities, count));
      if (cached !== undefined) {
        cached.entitiesHash = sub;
        cached.entitiesHashedAt = at;
      }
      h = add(h, sub);
    } else {
      h = add(h, cached.entitiesHash);
    }
    for (let d = 0; d < components.length; d++) {
      const def = components[d]!;
      const id = def.id;
      h = add(h, shapes[id]!);
      if (cached === undefined || cached.changedAt(id) > cached.hashedAt[id]!) {
        const sub = rowsHash(def, table.columns[id]!, count);
        if (cached !== undefined) {
          cached.hashes[id] = sub;
          cached.hashedAt[id] = at;
        }
        h = add(h, sub);
      } else {
        h = add(h, cached.hashes[id]!);
      }
    }
  }

  // Sparse components, in order of name. The order of a set's members is
  // not something a query shows, so each member is hashed on its own and
  // the results are added up. A set nobody is in is as good as absent.
  const { sets } = holding;
  const setsCached = cache?.sets;
  for (let s = 0; s < sets.length; s++) {
    const set = sets[s]!;
    const { count, def } = set;
    if (count === 0) {
      continue;
    }
    const shape = shapes[def.id]!;
    const cached = setsCached?.[s];
    if (cached !== undefined && cached.changed <= cached.hashedAt) {
      h = add(add(add(h, shape), count), cached.hash);
      continue;
    }
    if (memberStates.length < count) {
      memberStates = new Int32Array(Math.max(count, memberStates.length * 2));
    }
    const states = memberStates;
    const { dense } = set;
    for (let i = 0; i < count; i++) {
      states[i] = add(shape, dense[i]!);
    }
    for (let f = 0; f < def.fields.length; f++) {
      addColumnPerRow(
        states,
        def.kinds[f]!,
        set.columns[def.fields[f]!]!,
        count,
        def.codecs[f],
        def.lengths[f]
      );
    }
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum = (sum + finish(states[i]!)) | 0;
    }
    if (cached !== undefined) {
      cached.hash = sum;
      cached.hashedAt = at;
    }
    h = add(add(add(h, shape), count), sum);
  }

  // Singletons that have been written, in order of name. One that has
  // only been read holds its initial value, which no simulation can tell
  // from its not being there.
  const { singles } = holding;
  const singlesCached = cache?.singles;
  for (let g = 0; g < singles.length; g++) {
    const single = singles[g]!;
    const { def } = single;
    if (!single.written || def === without) {
      continue;
    }
    h = add(add(h, SINGLETON), shapes[def.id]!);
    const cached = singlesCached?.[g];
    if (cached === undefined || cached.version > cached.hashedAt) {
      const sub = rowsHash(def, single.columns, 1);
      if (cached !== undefined) {
        cached.hash = sub;
        cached.hashedAt = at;
      }
      h = add(h, sub);
    } else {
      h = add(h, cached.hash);
    }
  }

  const { random } = holding;
  h = add(add(add(add(h, random[0]!), random[1]!), random[2]!), random[3]!);

  // The stores that hold anything, so that a world whose stores are all
  // empty hashes as one that has none.
  let held = 0;
  const { stores } = holding;
  for (let s = 0; s < stores.length; s++) {
    const store = stores[s]!;
    if (!store.hashed || (!betweenTicks && store.betweenTicks)) {
      continue;
    }
    const data = store.encode(holding.heldBy(s))?.hashed;
    if (data !== undefined) {
      h = addData(addString(h, store.name), data);
      held++;
    }
  }
  if (held > 0) {
    h = add(h, held);
  }
  return finish(h);
};

/**
 * The snapshot of a holding, with what its stores hold or without it: what
 * `World.snapshot` says it holds. It throws as `World.snapshot` says.
 *
 * @internal
 */
export const snapshotOf = (
  holding: Holding,
  withStores: boolean
): Uint8Array => {
  const { tables } = holding;
  let placed = 0;
  for (let t = 0; t < tables.length; t++) {
    placed += tables[t]!.count;
  }
  const unplaced = holding.alive - placed;
  if (unplaced > 0) {
    throw new SnapshotError(
      "cannot be saved",
      `${unplaced} entities were spawned through a CommandBuffer that has not been applied yet. Apply it, or roll it back, and take the snapshot then.`
    );
  }
  let estimate = 256 + holding.slots * 4 + holding.freed.length * 4;
  for (const table of tables) {
    estimate += 64 + table.count * 8;
    for (const def of table.components) {
      for (let f = 0; f < def.kinds.length; f++) {
        const kind = def.kinds[f]!;
        estimate +=
          table.count *
          (isBoxed(kind) ? 8 : widthOf(kind) * (def.lengths[f] ?? 1));
      }
    }
  }
  const sets = holding.sets.filter((set) => set.count > 0);
  const singles = holding.singles.filter((single) => single.written);

  // The components that hold anything, or have a table.
  const used = new Set<ComponentDef>();
  for (const table of tables) {
    for (const def of table.components) {
      used.add(def);
    }
  }
  for (const set of sets) {
    used.add(set.def);
  }
  for (const single of singles) {
    used.add(single.def);
  }
  const stores: SnapshotStore[] = [];
  if (withStores) {
    for (let s = 0; s < holding.stores.length; s++) {
      const store = holding.stores[s]!;
      const encoded = store.encode(holding.heldBy(s));
      if (encoded?.refused !== undefined) {
        throw new SnapshotError("cannot be saved", encoded.refused);
      }
      if (encoded?.saved !== undefined) {
        stores.push({ name: store.name, data: encoded.saved });
      }
    }
  }
  return write<ComponentDef, HeldTable>({
    estimate,
    random: holding.random,
    generations: holding.generations,
    slots: holding.slots,
    freed: holding.freed,
    components: Array.from(used).toSorted(byName),
    storage: storageOf,
    singletons: singles.map((single) => ({
      component: single.def,
      columns: single.columns,
    })),
    stores,
    tables,
    columns: (table, def) => table.columns[def.id]!,
    sparse: sets.map((set) => ({
      component: set.def,
      count: set.count,
      members: set.dense,
      columns: set.columns,
    })),
  });
};

/**
 * What `World.contents` gives: every live entity with its components, the
 * singletons and what the stores hold.
 *
 * @internal
 */
export interface Contents {
  readonly entities: readonly {
    readonly id: Entity;
    readonly components: Readonly<Record<string, object>>;
  }[];
  readonly singletons: Readonly<Record<string, object>>;
  readonly stores: Readonly<Record<string, unknown>>;
}

/**
 * The contents of a holding, in objects made for the call: what
 * `World.contents` says it gives. A holding of a moment shows nothing of a
 * field it keeps no copy of.
 *
 * @internal
 */
export const contentsOf = (holding: Holding): Contents => {
  const { generations, past, slots } = holding;
  // Each live slot: not freed, and not used up.
  const byIndex: (Record<string, object> | undefined)[] = Array.from({
    length: slots,
  });
  const free = new Uint8Array(slots);
  for (const index of holding.freed) {
    free[index] = 1;
  }
  for (let index = 0; index < slots; index++) {
    if (free[index] === 0 && generations[index] !== GENERATIONS) {
      byIndex[index] = {};
    }
  }
  // Its table's components in order of name, then its sparse ones.
  for (const table of holding.tables) {
    const { components, count, entities } = table;
    for (let row = 0; row < count; row++) {
      const held = byIndex[entities[row]! & INDEX_MASK]!;
      for (const def of components) {
        held[def.name] = readRow(def, table.columns[def.id]!, row, past);
      }
    }
  }
  for (const set of holding.sets) {
    const { count, def, dense } = set;
    for (let i = 0; i < count; i++) {
      byIndex[dense[i]!]![def.name] = readRow(def, set.columns, i, past);
    }
  }
  const entities: { id: Entity; components: Record<string, object> }[] = [];
  for (let index = 0; index < slots; index++) {
    const components = byIndex[index];
    if (components !== undefined) {
      entities.push({
        id: makeEntity(index, generations[index]!),
        components,
      });
    }
  }
  const singletons: Record<string, object> = {};
  for (const single of holding.singles) {
    singletons[single.def.name] = readRow(single.def, single.columns, 0, past);
  }
  const stores: Record<string, unknown> = {};
  for (let s = 0; s < holding.stores.length; s++) {
    const store = holding.stores[s]!;
    const saved = store.encode(holding.heldBy(s))?.saved;
    if (saved !== undefined) {
      stores[store.name] = copyOf(saved);
    }
  }
  return { entities, singletons, stores };
};

/**
 * A copy of what a snapshot holds of a store, as a snapshot holds it: what
 * `encode` gave may hold a store's own payloads.
 */
const copyOf = (saved: unknown): unknown =>
  typeof saved === "object" && saved !== null
    ? JSON.parse(JSON.stringify(saved))
    : saved;

/**
 * What one moment or the other held of a part: `before` what the first held,
 * `after` what the second held, each absent where that moment held none of
 * it.
 *
 * @internal
 */
export interface Sides<A> {
  readonly before?: A;
  readonly after?: A;
}

/**
 * What `differenceOf` gives: what one holding holds that another does not,
 * and the other way, each part as `contentsOf` shows it.
 *
 * @internal
 */
export interface Difference {
  /** The entities the second holds and the first does not, in order of index. */
  readonly added: Contents["entities"];
  /** The entities the first holds and the second does not, in order of index. */
  readonly removed: Contents["entities"];
  /**
   * The entities both hold of which a component differs, in order of index,
   * each with the components that differ.
   */
  readonly changed: readonly {
    readonly id: Entity;
    readonly components: Readonly<Record<string, Sides<object>>>;
  }[];
  readonly singletons: Readonly<Record<string, Sides<object>>>;
  readonly stores: Readonly<Record<string, Sides<unknown>>>;
}

/** An entity one holding holds and the other does not, with its components. */
interface Alone {
  readonly id: Entity;
  readonly components: Record<string, object>;
}

/** An entity both holdings hold, with its components that differ. */
interface Changed {
  readonly id: Entity;
  readonly components: Record<string, Sides<object>>;
}

/**
 * The numbers from 0 up, as rows: each row of a table paired with itself.
 * Every difference shares it, since a call writes nothing to it but to grow
 * it.
 */
let ordinal = new Int32Array(0);

/** The numbers from 0 up to `count`, and more. */
const upTo = (count: number): Int32Array => {
  if (ordinal.length < count) {
    ordinal = new Int32Array(Math.max(count, ordinal.length * 2));
    for (let i = 0; i < ordinal.length; i++) {
      ordinal[i] = i;
    }
  }
  return ordinal;
};

/** The parts of `mine` that `theirs` does not hold too. */
const unshared = <P>(mine: readonly P[], theirs: readonly P[]): P[] => {
  const shared = new Set(theirs);
  return mine.filter((part) => !shared.has(part));
};

/**
 * Calls `each` with the part of each name in `inA`, in `inB` or in both,
 * with where it is in each, in order of name: both are in order of name.
 */
const byNames = <P>(
  inA: readonly P[],
  inB: readonly P[],
  nameOf: (part: P) => string,
  each: (a: P | undefined, b: P | undefined, i: number, j: number) => void
): void => {
  let i = 0;
  let j = 0;
  while (i < inA.length || j < inB.length) {
    const a = inA[i];
    const b = inB[j];
    const x = a === undefined ? undefined : nameOf(a);
    const y = b === undefined ? undefined : nameOf(b);
    if (y === undefined || (x !== undefined && x < y)) {
      each(a, undefined, i++, j);
    } else if (x === undefined || y < x) {
      each(undefined, b, i, j++);
    } else {
      each(a, b, i++, j++);
    }
  }
};

/**
 * The rows of one holding's tables that the other does not hold alike: the
 * id, table and row of each, and by index where each is.
 */
class Rows {
  /** By the index of the entity in a row, where its row is listed. */
  readonly at = new Map<number, number>();
  readonly ids: number[] = [];
  readonly tables: HeldTable[] = [];
  readonly rows: number[] = [];
  /** By where its row is listed, an entity the other holding does not hold. */
  readonly alone: (Alone | undefined)[] = [];

  add(table: HeldTable): void {
    const { count, entities } = table;
    for (let row = 0; row < count; row++) {
      const id = entities[row]!;
      this.at.set(id & INDEX_MASK, this.ids.length);
      this.ids.push(id);
      this.tables.push(table);
      this.rows.push(row);
    }
  }
}

/** The difference of two holdings, as `differenceOf` says it works it out. */
class Differ {
  readonly added: Alone[] = [];
  readonly removed: Alone[] = [];
  readonly changed: Changed[] = [];
  private readonly past: boolean;
  /** The rows of each holding that the other does not hold alike. */
  private readonly a = new Rows();
  private readonly b = new Rows();
  /** The tables whose rows both hold alike, in two objects. */
  private readonly alike: HeldTable[] = [];
  /** The tables both share, one object. */
  private readonly shared: HeldTable[] = [];
  /** By index, the entities of `changed`, once a sparse set asks for one. */
  private byIndex: Map<number, Changed> | undefined;
  /**
   * A mark for each pair of rows that differs, which the next comparison
   * writes over. A codec's `encode` or a value's `toJSON` may ask for
   * another difference while this one compares, so each has its own.
   */
  private marks = new Uint8Array(64);
  /**
   * The sparse components that differ of entities both hold in a table that
   * both hold alike or share, whose id is not known yet.
   */
  private readonly unnamed: {
    readonly index: number;
    readonly name: string;
    readonly sides: Sides<object>;
  }[] = [];

  constructor(
    private readonly before: Holding,
    private readonly after: Holding
  ) {
    this.past = before.past;
  }

  walk(): Difference {
    this.tables();
    this.pairs();
    const { after, before } = this;
    const sets = [
      unshared(before.sets, after.sets),
      unshared(after.sets, before.sets),
    ] as const;
    byNames(
      sets[0],
      sets[1],
      (set) => set.def.name,
      (a, b) => {
        this.compareSet(a, b);
      }
    );
    this.name();
    const inOrder = (p: { readonly id: Entity }, q: { readonly id: Entity }) =>
      (idOf(p.id) & INDEX_MASK) - (idOf(q.id) & INDEX_MASK);
    return {
      added: this.added.sort(inOrder),
      removed: this.removed.sort(inOrder),
      changed: this.changed.sort(inOrder),
      singletons: this.singletons(),
      stores: this.stores(),
    };
  }

  /** A record of an entity both hold, listed in `changed`. */
  private record(id: number): Changed {
    const changed: Changed = { id: entityOf(id), components: {} };
    this.changed.push(changed);
    this.byIndex?.set(id & INDEX_MASK, changed);
    return changed;
  }

  /** The record of the entity at `index`, if `changed` lists it. */
  private changedAt(index: number): Changed | undefined {
    if (this.byIndex === undefined) {
      this.byIndex = new Map();
      for (const changed of this.changed) {
        this.byIndex.set(idOf(changed.id) & INDEX_MASK, changed);
      }
    }
    return this.byIndex.get(index);
  }

  /** Each of an entity's table components, as `contentsOf` shows them. */
  private read(table: HeldTable, row: number): Record<string, object> {
    const components: Record<string, object> = {};
    for (const def of table.components) {
      components[def.name] = readRow(
        def,
        table.columns[def.id]!,
        row,
        this.past
      );
    }
    return components;
  }

  /**
   * Which of `pairs` pairs of rows of a component differ, in a field the
   * hash tells apart, as 1 in the mark of each.
   */
  private compareRows(
    def: ComponentDef,
    a: Readonly<Columns>,
    rowsA: ArrayLike<number>,
    b: Readonly<Columns>,
    rowsB: ArrayLike<number>,
    pairs: number
  ): Uint8Array {
    if (this.marks.length < pairs) {
      this.marks = new Uint8Array(Math.max(pairs, this.marks.length * 2));
    } else {
      this.marks.fill(0, 0, pairs);
    }
    const { marks } = this;
    for (let f = 0; f < def.fields.length; f++) {
      const name = def.fields[f]!;
      markDiffering(
        marks,
        def.kinds[f]!,
        a[name]!,
        rowsA,
        b[name]!,
        rowsB,
        pairs,
        def.lengths[f],
        def.codecs[f]
      );
    }
    return marks;
  }

  /**
   * Sorts the tables: shared, held alike, whose components it compares
   * where their columns are not shared, or else listed by row.
   */
  private tables(): void {
    const inA = this.before.tables;
    const inB = this.after.tables;
    const count = Math.max(inA.length, inB.length);
    for (let t = 0; t < count; t++) {
      const a = inA[t];
      const b = inB[t];
      if (a === b) {
        this.shared.push(b!);
      } else if (
        a !== undefined &&
        b !== undefined &&
        a.entities === b.entities
      ) {
        this.alike.push(b);
        this.compareAlike(a, b);
      } else {
        if (a !== undefined) {
          this.a.add(a);
        }
        if (b !== undefined) {
          this.b.add(b);
        }
      }
    }
  }

  /** Compares a table's components where both hold its rows alike. */
  private compareAlike(a: HeldTable, b: HeldTable): void {
    const { components, count, entities } = b;
    const rows = upTo(count);
    let records: (Changed | undefined)[] | undefined;
    for (const def of components) {
      const from = a.columns[def.id]!;
      const to = b.columns[def.id]!;
      if (from === to) {
        continue;
      }
      const differ = this.compareRows(def, from, rows, to, rows, count);
      for (let row = 0; row < count; row++) {
        if (differ[row] === 1) {
          records ??= [];
          const record = (records[row] ??= this.record(entities[row]!));
          record.components[def.name] = {
            before: readRow(def, from, row, this.past),
            after: readRow(def, to, row, this.past),
          };
        }
      }
    }
  }

  /**
   * Pairs the rows listed by id: an entity both hold, an entity the second
   * holds alone, and one the first holds alone. It compares the components
   * of those both hold, by the two tables they are in.
   */
  private pairs(): void {
    const { a, b } = this;
    let k = 0;
    while (k < b.ids.length) {
      const table = b.tables[k]!;
      const groups = new Map<
        HeldTable,
        { rowsA: number[]; rowsB: number[]; ids: number[] }
      >();
      for (; k < b.ids.length && b.tables[k] === table; k++) {
        const id = b.ids[k]!;
        const ka = a.at.get(id & INDEX_MASK);
        if (ka !== undefined && a.ids[ka] === id) {
          const from = a.tables[ka]!;
          let group = groups.get(from);
          if (group === undefined) {
            group = { rowsA: [], rowsB: [], ids: [] };
            groups.set(from, group);
          }
          group.rowsA.push(a.rows[ka]!);
          group.rowsB.push(b.rows[k]!);
          group.ids.push(id);
        } else {
          const alone = {
            id: entityOf(id),
            components: this.read(table, b.rows[k]!),
          };
          b.alone[k] = alone;
          this.added.push(alone);
        }
      }
      for (const [from, group] of groups) {
        this.compareMoved(from, table, group);
      }
    }
    for (let ka = 0; ka < a.ids.length; ka++) {
      const id = a.ids[ka]!;
      const kb = b.at.get(id & INDEX_MASK);
      if (kb === undefined || b.ids[kb] !== id) {
        const alone = {
          id: entityOf(id),
          components: this.read(a.tables[ka]!, a.rows[ka]!),
        };
        a.alone[ka] = alone;
        this.removed.push(alone);
      }
    }
  }

  /**
   * Compares the components of entities both hold, in table `from` of the
   * first and `to` of the second, at rows `rowsA` and `rowsB`: a component
   * of one table alone is one the entity lost or gained.
   */
  private compareMoved(
    from: HeldTable,
    to: HeldTable,
    group: {
      readonly rowsA: readonly number[];
      readonly rowsB: readonly number[];
      readonly ids: readonly number[];
    }
  ): void {
    const { ids, rowsA, rowsB } = group;
    const { past } = this;
    const records: Changed[] = [];
    const recordOf = (p: number): Changed =>
      (records[p] ??= this.record(ids[p]!));
    byNames(
      from.components,
      to.components,
      (def) => def.name,
      (lost, gained) => {
        if (gained === undefined) {
          const columns = from.columns[lost!.id]!;
          for (let p = 0; p < ids.length; p++) {
            recordOf(p).components[lost!.name] = {
              before: readRow(lost!, columns, rowsA[p]!, past),
            };
          }
        } else if (lost === undefined) {
          const columns = to.columns[gained.id]!;
          for (let p = 0; p < ids.length; p++) {
            recordOf(p).components[gained.name] = {
              after: readRow(gained, columns, rowsB[p]!, past),
            };
          }
        } else {
          const a = from.columns[lost.id]!;
          const b = to.columns[gained.id]!;
          const differ = this.compareRows(lost, a, rowsA, b, rowsB, ids.length);
          for (let p = 0; p < ids.length; p++) {
            if (differ[p] === 1) {
              recordOf(p).components[lost.name] = {
                before: readRow(lost, a, rowsA[p]!, past),
                after: readRow(gained, b, rowsB[p]!, past),
              };
            }
          }
        }
      }
    );
  }

  /**
   * Compares a sparse set that the two do not share, member by member by
   * index: either may be undefined, where that holding has none of it.
   */
  private compareSet(a: HeldSet | undefined, b: HeldSet | undefined): void {
    const { def } = (a ?? b)!;
    const { name } = def;
    const { past } = this;
    const countA = a?.count ?? 0;
    const countB = b?.count ?? 0;
    const rowOf = new Map<number, number>();
    for (let i = 0; i < countA; i++) {
      rowOf.set(a!.dense[i]!, i);
    }
    const kept = new Uint8Array(countA);
    const rowsA: number[] = [];
    const rowsB: number[] = [];
    const indexes: number[] = [];
    for (let j = 0; j < countB; j++) {
      const index = b!.dense[j]!;
      const i = rowOf.get(index);
      if (i === undefined) {
        const value = readRow(def, b!.columns, j, past);
        const kb = this.b.at.get(index);
        const alone = kb === undefined ? undefined : this.b.alone[kb];
        if (alone === undefined) {
          this.sparse(index, name, { after: value });
        } else {
          alone.components[name] = value;
        }
        continue;
      }
      kept[i] = 1;
      const ka = this.a.at.get(index);
      const kb = this.b.at.get(index);
      const slotUsedAgain =
        ka !== undefined &&
        kb !== undefined &&
        this.a.ids[ka] !== this.b.ids[kb];
      if (slotUsedAgain) {
        this.a.alone[ka]!.components[name] = readRow(def, a!.columns, i, past);
        this.b.alone[kb]!.components[name] = readRow(def, b!.columns, j, past);
      } else {
        rowsA.push(i);
        rowsB.push(j);
        indexes.push(index);
      }
    }
    if (indexes.length > 0) {
      const differ = this.compareRows(
        def,
        a!.columns,
        rowsA,
        b!.columns,
        rowsB,
        indexes.length
      );
      for (let p = 0; p < indexes.length; p++) {
        if (differ[p] === 1) {
          this.sparse(indexes[p]!, name, {
            before: readRow(def, a!.columns, rowsA[p]!, past),
            after: readRow(def, b!.columns, rowsB[p]!, past),
          });
        }
      }
    }
    for (let i = 0; i < countA; i++) {
      if (kept[i] === 1) {
        continue;
      }
      const index = a!.dense[i]!;
      const value = readRow(def, a!.columns, i, past);
      const ka = this.a.at.get(index);
      const alone = ka === undefined ? undefined : this.a.alone[ka];
      if (alone === undefined) {
        this.sparse(index, name, { before: value });
      } else {
        alone.components[name] = value;
      }
    }
  }

  /**
   * Lists a sparse component that differs of the entity both hold at
   * `index`: now, where a row listed by id gives its id, and once `name`
   * has found it otherwise. Both list the row of an entity both hold, or
   * neither does, so the second's rows alone tell.
   */
  private sparse(index: number, name: string, sides: Sides<object>): void {
    const kb = this.b.at.get(index);
    if (kb === undefined) {
      this.unnamed.push({ index, name, sides });
      return;
    }
    const record = this.changedAt(index) ?? this.record(this.b.ids[kb]!);
    record.components[name] = sides;
  }

  /**
   * Lists the sparse components `sparse` could not name the entity of. A
   * set holds each member's index and no generation, and an entity whose
   * row neither lists sits in a table both hold alike or share: the id of
   * one not listed yet is in the entities of one of them. It reads those of
   * the tables held alike first, then those of the tables shared, and
   * stops once each index is named, so a difference reads the entities of
   * shared tables only for a sparse component that differs of an entity in
   * one of them, and of none after the last it names. Each index sought is
   * marked in `sought`, so a row costs a read of a typed array: the pass of
   * `differenceSparse`, over 99,001 ids, measured 0.25 to 0.29 ms, against
   * 1.4 to 1.6 ms with a `Set` of the indexes sought, in fifteen runs each.
   */
  private name(): void {
    const { unnamed } = this;
    if (unnamed.length === 0) {
      return;
    }
    // By index, 1 for an entity whose id it seeks: one both moments hold, so
    // below the slots of either.
    const sought = new Uint8Array(this.after.slots);
    let left = 0;
    for (const { index } of unnamed) {
      if (sought[index] === 0) {
        sought[index] = 1;
        left++;
      }
    }
    const found = new Map<number, number>();
    for (const tables of [this.alike, this.shared]) {
      for (let t = 0; t < tables.length && left > 0; t++) {
        const { count, entities } = tables[t]!;
        for (let row = 0; row < count && left > 0; row++) {
          const id = entities[row]!;
          if (sought[id & INDEX_MASK] === 1) {
            found.set(id & INDEX_MASK, id);
            left--;
          }
        }
      }
    }
    for (const { index, name, sides } of unnamed) {
      const record = this.changedAt(index) ?? this.record(found.get(index)!);
      record.components[name] = sides;
    }
  }

  /** The singletons that differ, those that one holding alone lists too. */
  private singletons(): Record<string, Sides<object>> {
    const { after, before, past } = this;
    const singletons: Record<string, Sides<object>> = {};
    byNames(
      unshared(before.singles, after.singles),
      unshared(after.singles, before.singles),
      (single) => single.def.name,
      (a, b) => {
        const { def } = (a ?? b)!;
        if (a === undefined) {
          singletons[def.name] = { after: readRow(def, b!.columns, 0, past) };
        } else if (b === undefined) {
          singletons[def.name] = {
            before: readRow(def, a.columns, 0, past),
          };
        } else {
          const row = upTo(1);
          if (
            this.compareRows(def, a.columns, row, b.columns, row, 1)[0] === 1
          ) {
            singletons[def.name] = {
              before: readRow(def, a.columns, 0, past),
              after: readRow(def, b.columns, 0, past),
            };
          }
        }
      }
    );
    return singletons;
  }

  /**
   * The stores whose encodings differ, of those whose moments the two do not
   * share: what a snapshot holds of each, copied as `contentsOf` copies it.
   */
  private stores(): Record<string, Sides<unknown>> {
    const { after, before } = this;
    const stores: Record<string, Sides<unknown>> = {};
    byNames(
      before.stores,
      after.stores,
      (store) => store.name,
      (a, b, i, j) => {
        const held = [
          a === undefined ? undefined : before.heldBy(i),
          b === undefined ? undefined : after.heldBy(j),
        ] as const;
        if (a !== undefined && b !== undefined && held[0] === held[1]) {
          return;
        }
        const was = a?.encode(held[0])?.saved;
        const is = b?.encode(held[1])?.saved;
        if (
          was === undefined
            ? is === undefined
            : is !== undefined && sameData(was, is)
        ) {
          return;
        }
        stores[(a ?? b)!.name] = {
          ...(was === undefined ? {} : { before: copyOf(was) }),
          ...(is === undefined ? {} : { after: copyOf(is) }),
        };
      }
    );
    return stores;
  }
}

/**
 * What `before` holds that `after` does not, and the other way: the entities
 * `after` holds alone and those `before` holds alone, each with its
 * components, the entities both hold of which a component differs, with what
 * it was and what it is, the singletons that differ and the stores whose
 * encodings differ. Each part is as `contentsOf` shows it, and a side is
 * absent where that holding holds none of it. An entity is its id, its
 * generation with it.
 *
 * Two values of a part differ where the hash tells them apart, as
 * `markDiffering` and `sameData` say. A `Field.bool` that a loop gave 2
 * differs from one that holds 1, though both show as true. The hash covers
 * what a difference does not list: the random state, the ids to come, and
 * whether a singleton was written, so one only read, then written with its
 * initial value, is not listed. A difference lists what the hash does not
 * tell apart in two cases: a singleton that one holding lists and the other
 * does not has one side, so a first read lists it with its initial value,
 * and a store the hash leaves out is listed where its encodings differ.
 *
 * It costs what changed between the two. Of a part both share, one object
 * in each, it reads nothing: a component's columns in a table whose rows
 * both hold alike, a sparse set, a singleton and a store's moment, which it
 * does not encode. Of a table both share it reads no column, and its
 * entities in one case alone, which costs more: a set holds each member's
 * index and no generation, so a sparse component that differs of an entity
 * in a table both share has the walk read the entities of shared tables to
 * name it, as `name` says. What the two do not share it compares row by
 * row, by entity id, so an entity that moved from one table to another with
 * a component unchanged does not list it.
 *
 * @internal
 */
export const differenceOf = (before: Holding, after: Holding): Difference =>
  new Differ(before, after).walk();
