/**
 * What a world holds at one moment, described once, and the three walks that
 * read it: the hash, the snapshot and the contents. The world as it is gives
 * a holding that points at its own tables, sets and singletons, and a moment
 * gives one of what it kept, so that each walk reads the world now and a
 * moment it has left alike, and reads nothing else of it.
 *
 * No Effect dependency.
 */
import { GENERATIONS, INDEX_MASK, isBoxed, makeEntity } from "./component.ts";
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
 * and each store with its moment. The hash, a snapshot and the contents read
 * this and nothing else.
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
      // A copy, as a snapshot holds it: `saved` may hold a store's own
      // payloads.
      stores[store.name] =
        typeof saved === "object" && saved !== null
          ? JSON.parse(JSON.stringify(saved))
          : saved;
    }
  }
  return { entities, singletons, stores };
};
