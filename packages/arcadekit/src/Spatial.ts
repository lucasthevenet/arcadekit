/**
 * Who is near a place, among the entities of a query, on a plane: the
 * enemies of a horde that push each other apart, the nearest target in a
 * weapon's range, the enemies a shot hits.
 *
 *   const Crowd = Singleton.define(
 *     "game/Crowd",
 *     { near: Field.transient<Spatial.Index>() },
 *     { near: undefined }
 *   )
 *
 *   const crowd = yield* Singleton.Write(Crowd)
 *   crowd.near ??= Spatial.make({ cell: 2 })
 *   const near = crowd.near
 *   Spatial.rebuild(near, yield* Query.View(Enemies), "x", "z")
 *
 *   const found: number[] = []
 *   const count = Spatial.within(near, hero.x, hero.z, 3, found)
 *   for (let i = 0; i < count; i++) {
 *     const row = found[i]!
 *     near.entities[row]                   // an enemy within 3 of the hero
 *     near.x[row]; near.y[row]             // where it is: its x and its z
 *   }
 *
 * An index puts each entity in a square cell of the plane, by where it is
 * when the index is rebuilt, and a query looks only in the cells its circle
 * covers. The plane is two number fields of the query's first term: `x` and
 * `y` of `Transform2d.Position`, or `x` and `z`, the ground, of
 * `Transform3d.Position`.
 *
 * An index is a cache of the world: rebuild it in each tick, before the tick
 * asks it. Keep it in a `Field.transient` field of a singleton. No save holds
 * it and the hash leaves it out, and the tick that finds it undefined after a
 * load makes it again. The arithmetic is the same on every machine, and the
 * order a query finds entities in depends only on where they are and on
 * their ids, so every peer finds the same entities in the same order.
 */
import { INDEX_MASK, entitiesOf, entityIndex, idOf } from "./Ecs/component.ts";
import type {
  ComponentDef,
  FieldDef,
  ReadonlyColumn,
} from "./Ecs/component.ts";
import type { EntityColumn, QueryView } from "./Ecs/query.ts";

declare const IndexBrand: unique symbol;

/**
 * Where the entities of a query were when the index was last rebuilt, by
 * cells of the plane: `Spatial.make` makes one, `Spatial.rebuild` fills it,
 * and `Spatial.within` asks it. It has a row for each entity it indexed.
 * `Spatial.within` hands out rows, and `entities`, `x` and `y` say each
 * row's entity and place.
 *
 * @category Models
 */
export interface Index {
  /** @internal Holds no value. Only `Spatial.make` makes an index. */
  readonly [IndexBrand]: true;
  /** The side of a cell, in the game's units. */
  readonly cell: number;
  /** How many rows it has: the entities of the last rebuild. */
  readonly count: number;
  /** Each row's entity. */
  readonly entities: EntityColumn;
  /** Where each row's entity was at the last rebuild, by the plane's first field. */
  readonly x: ReadonlyColumn<number>;
  /** And by its second field, which is `z` on the ground. */
  readonly y: ReadonlyColumn<number>;
}

/**
 * The terms of a query `Spatial.rebuild` takes: a component with the two
 * number fields that are the plane, such as `Transform2d.Position`, then any
 * others.
 *
 * @category Type-level
 */
export type Planar<X extends string, Y extends string> = readonly [
  ComponentDef<{ readonly [K in X | Y]: FieldDef<number, unknown> }>,
  ...ComponentDef[],
];

/** What `entityIndex` is under: a key is a bucket times this, plus the index. */
const INDEXES = INDEX_MASK + 1;

/** Two odd numbers that spread a cell's column and row over the buckets. */
const ACROSS = 73_856_093;
const ALONG = 19_349_663;

class Cells implements Index {
  declare readonly [IndexBrand]: true;
  count = 0;
  /** By row, sorted by bucket and, in a bucket, by the entity's index. */
  ids = new Float64Array(0);
  entities = entitiesOf(this.ids);
  x = new Float64Array(0);
  y = new Float64Array(0);
  cellX = new Float64Array(0);
  cellY = new Float64Array(0);
  /** Where a bucket's rows start: bucket `b` ends where `b + 1` starts. */
  starts = new Int32Array(1);
  mask = 0;
  /** The cells the entities span. A query looks in none outside them. */
  left = Infinity;
  right = -Infinity;
  bottom = Infinity;
  top = -Infinity;
  // What a rebuild reads from the query, in the query's order, then sorts.
  readX = new Float64Array(0);
  readY = new Float64Array(0);
  keys = new Float64Array(0);
  /** By an entity's index, where the query had it. */
  byIndex = new Int32Array(0);

  constructor(readonly cell: number) {}
}

/** Returns `old` if it is `size` long or longer, and else a longer copy. */
const atLeast = <A extends Float64Array | Int32Array>(
  old: A,
  size: number,
  make: (size: number) => A
): A => {
  if (old.length >= size) {
    return old;
  }
  const grown = make(Math.max(size, old.length * 2));
  grown.set(old);
  return grown;
};

const float64 = (size: number) => new Float64Array(size);
const int32 = (size: number) => new Int32Array(size);

/**
 * Returns an index with no entities, of square cells `cell` wide in the
 * game's units. It throws for a cell that is not a number above 0.
 *
 * A cell as wide as the circle most queries ask about, twice its radius,
 * works well: such a circle covers four cells at most. A query looks in
 * every cell of the square around its circle, so a radius of 3 cells looks
 * in 49.
 *
 * @category Constructors
 */
export const make = (options: { readonly cell: number }): Index => {
  const { cell } = options;
  if (!(cell > 0 && cell < Infinity)) {
    throw new Error(
      `A spatial index's cell is a number of the game's units above 0, and ${cell} is not one.`
    );
  }
  return new Cells(cell);
};

let fieldX = "x";
let fieldY = "y";
let filling: Cells | undefined;
let read = 0;

const place: (
  position: Readonly<Record<string, number>>,
  ...rest: unknown[]
) => void = (position) => {
  filling!.readX[read] = position[fieldX]!;
  filling!.readY[read] = position[fieldY]!;
  read++;
};

/**
 * Indexes the entities of `view` where they are now, in place of those of
 * the last rebuild. `x` and `y` name the two fields of the query's first
 * term that are the plane: `"x"` and `"y"` for `Transform2d.Position`, and
 * `"x"` and `"z"` for the ground of `Transform3d.Position`.
 *
 *   Spatial.rebuild(index, yield* Query.View(Enemies), "x", "z")
 *
 * **Details**
 *
 * - An entity whose place is not a finite number is in no row.
 * - It reads every entity of the query, then sorts them: about 130 µs for
 *   2,000. It makes one array of the query's ids, and its own arrays only
 *   when the query has more entities than they hold.
 *
 * **Gotchas**
 *
 * - A change query throws: it would visit only what changed. So does a query
 *   whose first term is `Query.maybe`.
 *
 * @category Utilities
 */
export const rebuild = <X extends string, Y extends string>(
  index: Index,
  view: QueryView<Planar<NoInfer<X>, NoInfer<Y>>>,
  x: X,
  y: Y
): void => {
  const { spec } = view;
  const [placed] = spec.terms;
  if ((spec.changedDefs?.length ?? 0) + (spec.addedDefs?.length ?? 0) > 0) {
    throw new Error(
      "Spatial.rebuild was given a change query, which would visit only what changed. Give it a query of every entity to index."
    );
  }
  if (spec.maybeDefs?.includes(placed) === true) {
    throw new Error(
      `Spatial.rebuild was given a query whose first term, "${placed.name}", is a Query.maybe term. Every entity it indexes has a place: make it a term the entity has.`
    );
  }
  const cells = index as Cells;
  const { cell } = cells;
  const entities = view.entities();
  const n = entities.length;
  cells.readX = atLeast(cells.readX, n, float64);
  cells.readY = atLeast(cells.readY, n, float64);
  cells.keys = atLeast(cells.keys, n, float64);
  fieldX = x;
  fieldY = y;
  filling = cells;
  read = 0;
  view.each(place);
  filling = undefined;
  // At least twice as many buckets as entities, so that few cells share
  // one. They only grow, so a horde that shrinks makes no new array.
  let buckets = cells.starts.length - 1;
  while (buckets < n * 2) {
    buckets = Math.max(buckets * 2, 16);
  }
  if (buckets + 1 > cells.starts.length) {
    cells.starts = new Int32Array(buckets + 1);
  } else {
    cells.starts.fill(0);
  }
  const mask = buckets - 1;
  const { readX, readY, keys, starts } = cells;
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const px = readX[i]!;
    const py = readY[i]!;
    if (!(Number.isFinite(px) && Number.isFinite(py))) {
      continue;
    }
    const column = Math.floor(px / cell);
    const row = Math.floor(py / cell);
    const bucket = (Math.imul(column, ACROSS) ^ Math.imul(row, ALONG)) & mask;
    const slot = entityIndex(entities[i]!);
    cells.byIndex = atLeast(cells.byIndex, slot + 1, int32);
    cells.byIndex[slot] = i;
    keys[count++] = bucket * INDEXES + slot;
    starts[bucket + 1]!++;
    left = column < left ? column : left;
    right = column > right ? column : right;
    bottom = row < bottom ? row : bottom;
    top = row > top ? row : top;
  }
  // By bucket, and in a bucket by index, whatever order the query had.
  keys.subarray(0, count).sort();
  for (let b = 1; b <= buckets; b++) {
    starts[b]! += starts[b - 1]!;
  }
  if (cells.ids.length < count) {
    cells.ids = atLeast(cells.ids, count, float64);
    cells.entities = entitiesOf(cells.ids);
  }
  cells.x = atLeast(cells.x, count, float64);
  cells.y = atLeast(cells.y, count, float64);
  cells.cellX = atLeast(cells.cellX, count, float64);
  cells.cellY = atLeast(cells.cellY, count, float64);
  const { byIndex, ids } = cells;
  for (let k = 0; k < count; k++) {
    const i = byIndex[keys[k]! % INDEXES]!;
    const px = readX[i]!;
    const py = readY[i]!;
    ids[k] = idOf(entities[i]!);
    cells.x[k] = px;
    cells.y[k] = py;
    cells.cellX[k] = Math.floor(px / cell);
    cells.cellY[k] = Math.floor(py / cell);
  }
  cells.count = count;
  cells.mask = mask;
  cells.left = left;
  cells.right = right;
  cells.bottom = bottom;
  cells.top = top;
};

/**
 * Writes to `found` the rows of the index whose entity is within `radius`
 * of `(x, y)`, its edge included, and returns how many it wrote. A row's
 * entity is `index.entities[row]`, and where the entity was at the last
 * rebuild is `index.x[row]` and `index.y[row]`.
 *
 *   const found: number[] = []
 *   const count = Spatial.within(index, shot.x, shot.z, 0.5, found)
 *   for (let i = 0; i < count; i++) hit(index.entities[found[i]!]!)
 *
 * **Details**
 *
 * - The order depends only on where the entities are and on their ids, not
 *   on the order of the query that rebuilt the index, so every peer and
 *   every replay finds them in the same order. It goes cell by cell, and is
 *   not nearest first.
 * - An entity of the index within the circle around it finds itself.
 * - `found` grows when it is too short, and keeps what is past the count.
 *   Give it the same array each time, and a query allocates nothing.
 * - It looks in every cell of the square around the circle, but in none
 *   outside the cells the entities span. A negative radius finds none.
 * - Among 2,000 entities on 100 by 100, in cells of 4, 2,000 queries of a
 *   radius of 2 take about 340 µs. Testing every entity for each takes
 *   5.3 ms.
 *
 * @category Utilities
 */
export const within = (
  index: Index,
  x: number,
  y: number,
  radius: number,
  found: number[]
): number => {
  if (!(radius >= 0)) {
    return 0;
  }
  const cells = index as Cells;
  const { cell, x: xs, y: ys, cellX, cellY, starts, mask } = cells;
  const { left, right, bottom, top } = cells;
  const fromColumn = Math.max(Math.floor((x - radius) / cell), left);
  const toColumn = Math.min(Math.floor((x + radius) / cell), right);
  const fromRow = Math.max(Math.floor((y - radius) / cell), bottom);
  const toRow = Math.min(Math.floor((y + radius) / cell), top);
  const reach = radius * radius;
  let count = 0;
  for (let row = fromRow; row <= toRow; row++) {
    for (let column = fromColumn; column <= toColumn; column++) {
      const bucket = (Math.imul(column, ACROSS) ^ Math.imul(row, ALONG)) & mask;
      const end = starts[bucket + 1]!;
      for (let k = starts[bucket]!; k < end; k++) {
        if (cellX[k] === column && cellY[k] === row) {
          const dx = xs[k]! - x;
          const dy = ys[k]! - y;
          if (dx * dx + dy * dy <= reach) {
            found[count++] = k;
          }
        }
      }
    }
  }
  return count;
};
