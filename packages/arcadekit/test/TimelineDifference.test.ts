import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { partsOf } from "../src/App/Parts.ts";
import { World as EcsWorld, entityIndex } from "../src/Ecs/index.ts";
import type { ComponentDef, Entity, RefCodec } from "../src/Ecs/index.ts";
import type { Moment as WorldMoment } from "../src/Ecs/World.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Message,
  Query,
  Save,
  Seed,
  Singleton,
  System,
  Time,
  Timeline,
} from "../src/index.ts";
import type { JsonValue } from "../src/index.ts";
import { Shouts } from "./stores.ts";
import {
  Aura,
  Body,
  Chilled,
  Follows,
  Marked,
  Orbits,
  Rules,
  Score,
  Sheet,
  sheetOf,
} from "./wholeWorld.ts";

const dates: RefCodec<Date> = {
  encode: (value) => value.toISOString(),
  decode: (data) => new Date(data as string),
};
const EPOCH = new Date(0);

// What the small cases hold: a table component, a tag, a sparse component, a
// singleton, and a component with a float of each width, an array, a json
// value, a ref value and a transient field.
const Spot = Component.define("td/Spot", { x: Field.f32, y: Field.f64 });
const Mark = Component.tag("td/Mark");
const Heat = Component.define(
  "td/Heat",
  { degrees: Field.f32 },
  { storage: "sparse" }
);
const Counter = Singleton.define("td/Counter", { n: Field.i32 }, { n: 0 });
const Probe = Component.define("td/Probe", {
  single: Field.f32,
  double: Field.f64,
  heights: Field.array(Field.f32, 3),
  note: Field.json<JsonValue>(null),
  when: Field.ref(dates, EPOCH),
  handle: Field.transient<{ readonly id: number }>(),
});

const Bumped = Message.define("td/Bumped", Schema.Struct({ n: Schema.Int }));
const Drop = Action.define("td/Drop", {
  payload: Schema.Struct({ x: Schema.Number }),
});
const drop = Action.handler(Drop, function* ({ x }) {
  (yield* Commands.spawns(Body)).spawn(Body.of({ x, y: 0 }));
});
// Reads the events every third tick, before they are emitted, so that they
// wait between ticks.
const Hear = System.tick("td/Hear", function* () {
  const reader = yield* Message.Reader(Bumped);
  if ((yield* Time).tick % 3 === 0) {
    reader.read();
  }
});
const Emit = System.tick("td/Emit", function* () {
  (yield* Message.Emitter(Bumped)).emit({ n: (yield* Time).tick });
});
const Moved = Query.all(Body).pipe(Query.changed(Body));
const Watch = System.tick("td/Watch", function* () {
  (yield* Query.View(Moved)).each(() => {});
});

const Game = App.define({ systems: [Hear, Emit, Watch], handlers: [drop] });

// A game whose one event is emitted at the first tick alone, and heard at
// the second.
const Once = System.tick("td/Once", function* () {
  if ((yield* Time).tick === 1) {
    (yield* Message.Emitter(Bumped)).emit({ n: 1 });
  }
});
const HearLate = System.tick("td/HearLate", function* () {
  const reader = yield* Message.Reader(Bumped);
  if ((yield* Time).tick === 2) {
    reader.read();
  }
});
const Small = App.define({ systems: [HearLate, Once], handlers: [drop] });

type Played = App.Any;

/** The world moment a moment of the timeline holds. */
const worldOf = (moment: Timeline.Moment): WorldMoment =>
  (moment as unknown as { readonly world: WorldMoment }).world;

/**
 * Each entity's id and its components, as lists in their order, which
 * `toStrictEqual` compares in order.
 */
const inOrder = (
  entities: readonly {
    readonly id: Entity;
    readonly components: Readonly<Record<string, unknown>>;
  }[]
) => entities.map(({ components, id }) => [id, Object.entries(components)]);

/** The entity `id` as `Timeline.contents` shows it at `moment`. */
const shownAt = (moment: Timeline.Moment, id: Entity) =>
  Timeline.contents(moment).entities.filter((entity) => entity.id === id);

// --- the slow difference: from the contents of the two moments -------------

/**
 * Whether two values of plain data are the same, as the hash tells them
 * apart: numbers by their bits, every NaN the same and 0 apart from -0, and
 * arrays and objects by their JSON text.
 */
const samePlain = (x: unknown, y: unknown): boolean =>
  typeof x === "object" && x !== null && typeof y === "object" && y !== null
    ? JSON.stringify(x) === JSON.stringify(y)
    : Object.is(x, y);

/**
 * Whether two values of a component, as contents shows them, differ as the
 * hash tells them apart.
 */
const valuesDiffer = (
  def: ComponentDef,
  x: Readonly<Record<string, unknown>>,
  y: Readonly<Record<string, unknown>>
): boolean =>
  def.fields.some((name, f) => {
    const kind = def.kinds[f];
    const was = x[name];
    const is = y[name];
    if (kind === "transient") {
      return false;
    }
    if (kind === "json") {
      return !samePlain(was, is);
    }
    if (kind === "ref") {
      const codec = def.codecs[f]!;
      return was !== is && !samePlain(codec.encode(was), codec.encode(is));
    }
    if (def.lengths[f] !== undefined) {
      const a = was as ArrayLike<number>;
      const b = is as ArrayLike<number>;
      return Array.from(a).some((n, i) => !Object.is(n, b[i]));
    }
    return !Object.is(was, is);
  });

/** A game's component or singleton, by name. */
type DefOf = (name: string) => ComponentDef;

/** The game's components and singletons, by name, as its world registered them. */
const defsOf =
  (app: Played): DefOf =>
  (name) =>
    partsOf(app).world.component(name)!;

const sidesOf = (
  defOf: DefOf,
  was: Readonly<Record<string, object>>,
  is: Readonly<Record<string, object>>
): Record<string, Timeline.Change<object>> => {
  const sides: Record<string, Timeline.Change<object>> = {};
  for (const name of new Set([...Object.keys(was), ...Object.keys(is)])) {
    const before = was[name];
    const after = is[name];
    if (before === undefined) {
      sides[name] = { after: after! };
    } else if (after === undefined) {
      sides[name] = { before };
    } else if (
      valuesDiffer(
        defOf(name),
        before as Record<string, unknown>,
        after as Record<string, unknown>
      )
    ) {
      sides[name] = { before, after };
    }
  }
  return sides;
};

/** The difference of two moments, worked out the slow way from their contents. */
const slowDifference = (
  defOf: DefOf,
  a: Timeline.Contents,
  b: Timeline.Contents
): Timeline.Difference => {
  const was = new Map(a.entities.map(({ components, id }) => [id, components]));
  const is = new Map(b.entities.map(({ components, id }) => [id, components]));
  const stores: Record<string, Timeline.Change<unknown>> = {};
  for (const name of new Set([
    ...Object.keys(a.stores),
    ...Object.keys(b.stores),
  ])) {
    const before = a.stores[name];
    const after = b.stores[name];
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      stores[name] = {
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      };
    }
  }
  return {
    tick: { before: a.tick, after: b.tick },
    added: b.entities.filter(({ id }) => !was.has(id)),
    removed: a.entities.filter(({ id }) => !is.has(id)),
    changed: b.entities.flatMap(({ components, id }) => {
      const before = was.get(id);
      if (before === undefined) {
        return [];
      }
      const sides = sidesOf(defOf, before, components);
      return Object.keys(sides).length === 0 ? [] : [{ id, components: sides }];
    }),
    singletons: sidesOf(defOf, a.singletons, b.singletons),
    stores,
  };
};

// --- a long random play ------------------------------------------------------

/** A generator of numbers in [0, 1) from a seed, the same on every run. */
const seeded = (seed: number) => {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/**
 * Changes the world as a random play does, between two ticks: spawns of
 * several shapes, despawns, which free slots that later spawns use again,
 * writes of every kind of field, NaN, -0, a `json` value made anew equal and
 * a `ref` value made anew that encodes the same among them, components gained
 * and lost in tables and in sparse sets, relations, and singletons written,
 * read, and written with their initial value.
 */
const churn = (app: Played, random: () => number, spawned: Entity[]): void => {
  const { world } = partsOf(app);
  const pick = <A>(list: readonly A[]): A | undefined =>
    list[Math.floor(random() * list.length)];
  const live = () => spawned.filter((entity) => world.isAlive(entity));
  for (let step = 0; step < 4; step++) {
    const roll = random();
    const n = Math.floor(random() * 12);
    const target = pick(live());
    const entity = pick(live());
    if (roll < 0.22 || entity === undefined) {
      const shape = Math.floor(random() * 5);
      const spawn =
        shape === 0
          ? world.spawn(Sheet.of(sheetOf(n, target)), Body.of({ x: n, y: -0 }))
          : shape === 1
            ? world.spawn(Body.of({ x: n, y: n / 3 }), Marked)
            : shape === 2
              ? world.spawn(
                  Body.of({ x: -n, y: 0 }),
                  Aura.of(sheetOf(n, target)),
                  Chilled
                )
              : shape === 3 && target !== undefined
                ? world.spawn(
                    Follows.of({ target }),
                    Orbits.of({ target, radius: n })
                  )
                : world.spawn(Marked);
      spawned.push(spawn);
    } else if (roll < 0.34) {
      world.despawn(entity);
    } else if (roll < 0.5 && world.has(entity, Sheet)) {
      const value = sheetOf(n, target);
      const now = world.get(entity, Sheet)!;
      // Written as it is, NaN and -0 among them, or made anew equal.
      world.set(
        entity,
        Sheet,
        random() < 0.3
          ? {
              single: Number.NaN,
              double: -0,
              note: JSON.parse(JSON.stringify(now.note ?? null)) as JsonValue,
              when: new Date(now.when.getTime()),
              heights: new Float32Array(now.heights),
            }
          : value
      );
    } else if (roll < 0.6 && world.has(entity, Body)) {
      // A number, NaN, or 0 and -0 in turn.
      world.set(
        entity,
        Body,
        random() < 0.5
          ? { x: random() < 0.5 ? n : Number.NaN }
          : { y: Object.is(world.get(entity, Body)!.y, -0) ? 0 : -0 }
      );
    } else if (roll < 0.68) {
      if (world.has(entity, Marked)) {
        world.remove(entity, Marked);
      } else {
        world.add(entity, Marked);
      }
    } else if (roll < 0.76) {
      if (world.has(entity, Chilled)) {
        world.remove(entity, Chilled);
      } else {
        world.add(entity, Chilled);
      }
    } else if (roll < 0.86) {
      if (world.has(entity, Aura) && random() < 0.5) {
        world.remove(entity, Aura);
      } else if (world.has(entity, Aura)) {
        world.set(entity, Aura, {
          double: n * 2,
          other: sheetOf(n, target).other,
        });
      } else {
        world.add(entity, Aura.of(sheetOf(n, target)));
      }
    } else if (roll < 0.94) {
      Object.assign(world.singleton(Score), { signed: n, handle: { id: n } });
    } else if (random() < 0.5) {
      void world.singleton(Rules).speed;
    } else {
      // Its initial value, as a write.
      world.singleton(Rules).speed = 2;
    }
  }
};

/** The game played at random from a seed, capturing a moment at each step and rewinding now and then. */
const playAtRandom = Effect.fnUntraced(function* (seed: number, steps: number) {
  const app = yield* App.make(Game).pipe(Seed.withSeed(0));
  const random = seeded(seed);
  const spawned: Entity[] = [];
  const moments: Timeline.Moment[] = [];
  let rewinds = 0;
  for (let step = 0; step < steps; step++) {
    churn(app, random, spawned);
    if (random() < 0.7) {
      yield* app.tick(1 / 60);
    }
    if (random() < 0.3) {
      yield* app.enqueue(Drop, { x: step });
    }
    moments.push(yield* Timeline.capture(app, { stages: random() < 0.2 }));
    if (random() < 0.08) {
      yield* Timeline.rewind(
        app,
        moments[Math.floor(random() * moments.length)]!
      );
      rewinds++;
    }
  }
  return { app, moments, rewinds };
});

// --- what a difference reads ---------------------------------------------------

/**
 * Makes each read of a part two world moments share throw, but for the first
 * `readable(t)` ids of shared table `t` and its count, and says how many
 * parts of each kind it made so. Each must be undone before the game reads
 * them again.
 */
const forbidShared = (
  a: WorldMoment,
  b: WorldMoment,
  readable: (table: number) => number
) => {
  const undone: (() => void)[] = [];
  const shared = { tables: 0, columns: 0, sets: 0, singles: 0, stores: 0 };
  const replace = (part: object, key: string, get: () => unknown) => {
    const own = Object.getOwnPropertyDescriptor(part, key);
    Object.defineProperty(part, key, { configurable: true, get });
    undone.push(() => {
      if (own === undefined) {
        delete (part as Record<string, unknown>)[key];
      } else {
        Object.defineProperty(part, key, own);
      }
    });
  };
  const forbid = (part: object, keys: readonly string[], what: string) => {
    for (const key of keys) {
      replace(part, key, () => {
        throw new Error(
          `A difference read ${key} of ${what}, which both moments share.`
        );
      });
    }
  };
  for (let t = 0; t < Math.min(a.tables.length, b.tables.length); t++) {
    const kept = a.tables[t]!;
    const other = b.tables[t]!;
    if (kept === other) {
      shared.tables++;
      const rows = readable(t);
      forbid(kept, ["table", "components", "columns"], `table ${t}`);
      if (rows === 0) {
        forbid(kept, ["count", "entities"], `table ${t}`);
      } else {
        const ids = new Proxy(kept.entities, {
          get: (target, key) => {
            if (typeof key === "string" && Number(key) >= rows) {
              throw new Error(
                `A difference read the id in row ${key} of table ${t}, which both moments share, past the ${rows} it may read.`
              );
            }
            return Reflect.get(target, key);
          },
        });
        replace(kept, "entities", () => ids);
      }
    } else if (kept.entities === other.entities) {
      for (const [id, columns] of kept.columns.entries()) {
        if (
          columns !== undefined &&
          columns === other.columns[id] &&
          Object.keys(columns).length > 0
        ) {
          shared.columns++;
          forbid(columns, Object.keys(columns), `a column of table ${t}`);
        }
      }
    }
  }
  // A set's `def` stays: the world reads it to put the sets in order.
  for (const set of a.sets) {
    if (b.sets.includes(set)) {
      shared.sets++;
      forbid(set, ["set", "count", "dense", "columns"], set.def.name);
    }
  }
  for (const single of a.singles) {
    if (b.singles.includes(single)) {
      shared.singles++;
      forbid(single, [...Object.keys(single), "columns"], "a singleton");
    }
  }
  for (const [s, [store, held]] of a.stores.entries()) {
    if (b.stores[s]?.[1] === held) {
      shared.stores++;
      const own = Object.getOwnPropertyDescriptor(store, "encode");
      const encode = store.encode.bind(store);
      store.encode = (moment) => {
        if (moment === held) {
          throw new Error(
            `A difference encoded the moment of ${store.name}, which both moments share.`
          );
        }
        return encode(moment);
      };
      undone.push(() => {
        if (own === undefined) {
          delete (store as { encode?: unknown }).encode;
        } else {
          Object.defineProperty(store, "encode", own);
        }
      });
    }
  }
  return {
    shared,
    undo: () => {
      for (const undo of undone.toReversed()) {
        undo();
      }
    },
  };
};

/**
 * A game of four tables, with sparse sets, a relation in each storage, a
 * singleton written and one only read, and an event that waits.
 */
const spread = Effect.fnUntraced(function* () {
  const app = yield* App.make(Game).pipe(Seed.withSeed(0));
  const { world } = partsOf(app);
  const sheet = world.spawn(
    Sheet.of(sheetOf(1, undefined)),
    Body.of({ x: 1, y: 1 })
  );
  const quiet = world.spawn(
    Sheet.of(sheetOf(2, undefined)),
    Body.of({ x: 2, y: 2 })
  );
  world.spawn(Body.of({ x: 2, y: 2 }), Marked);
  const aura = world.spawn(
    Body.of({ x: 3, y: 3 }),
    Aura.of(sheetOf(3, sheet)),
    Chilled
  );
  world.spawn(
    Follows.of({ target: sheet }),
    Orbits.of({ target: aura, radius: 1 })
  );
  Object.assign(world.singleton(Score), sheetOf(4, undefined));
  void world.singleton(Rules).speed;
  yield* app.tick(1 / 60);
  return { app, aura, quiet, sheet };
});

/** What `Timeline.contents` gives of `app.inspect()`. */
const contentsOf = ({
  entities,
  singletons,
  stores,
  tick,
}: App.Inspection): Timeline.Contents => ({
  entities,
  singletons,
  stores,
  tick,
});

/** What a game holds now, and what its world hashes. */
const now = Effect.fnUntraced(function* (app: App.Any) {
  const { world } = partsOf(app);
  return {
    hash: world.hash(),
    fullHash: world._fullHash(),
    saved: world.snapshot(),
    contents: contentsOf(yield* app.inspect()),
  };
});

describe("Timeline.difference", () => {
  it.effect(
    "equals the difference worked out from Timeline.contents of the two moments, for many pairs in both orders, across rewinds",
    () =>
      Effect.gen(function* () {
        const { app, moments, rewinds } = yield* playAtRandom(686, 160);
        const defOf = defsOf(app);
        expect(rewinds).toBeGreaterThan(3);
        const contents = moments.map((moment) => Timeline.contents(moment));
        const random = seeded(220);
        const pairs: [number, number][] = [];
        for (let i = 1; i < moments.length; i++) {
          pairs.push([i - 1, i]);
        }
        for (let k = 0; k < 300; k++) {
          pairs.push([
            Math.floor(random() * moments.length),
            Math.floor(random() * moments.length),
          ]);
        }
        const seen = {
          added: 0,
          removed: 0,
          changed: 0,
          sparse: 0,
          singletons: 0,
          stores: 0,
        };
        for (const [i, j] of pairs) {
          for (const [a, b] of [
            [i, j],
            [j, i],
          ] as const) {
            const difference = Timeline.difference(moments[a]!, moments[b]!);
            expect(difference).toStrictEqual(
              slowDifference(defOf, contents[a]!, contents[b]!)
            );
            seen.added += difference.added.length;
            seen.removed += difference.removed.length;
            seen.changed += difference.changed.length;
            seen.sparse += difference.changed.filter(
              ({ components }) =>
                Aura.name in components || Chilled.name in components
            ).length;
            seen.singletons += Object.keys(difference.singletons).length;
            seen.stores += Object.keys(difference.stores).length;
          }
        }
        for (const count of Object.values(seen)) {
          expect(count).toBeGreaterThan(20);
        }
      })
  );

  it.effect("is empty for two moments with nothing between them", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Game).pipe(Seed.withSeed(0));
      const { world } = partsOf(app);
      world.spawn(Spot.of({ x: 1, y: 2 }), Heat.of({ degrees: 3 }));
      yield* app.tick(1 / 60);
      yield* app.enqueue(Drop, { x: 1 });
      const before = yield* Timeline.capture(app);
      const after = yield* Timeline.capture(app);
      expect(Timeline.difference(before, after)).toStrictEqual({
        tick: { before: 1, after: 1 },
        added: [],
        removed: [],
        changed: [],
        singletons: {},
        stores: {},
      });
    })
  );

  it.effect(
    "lists an entity spawned under added and one despawned under removed, each with its components as Timeline.contents shows them at its moment, in their order",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const gone = world.spawn(
          Spot.of({ x: 1, y: 2 }),
          Mark,
          Heat.of({ degrees: 3 })
        );
        const first = yield* Timeline.capture(app);
        const come = world.spawn(
          Spot.of({ x: 4, y: 5 }),
          Mark,
          Heat.of({ degrees: 6 })
        );
        world.despawn(gone);
        const second = yield* Timeline.capture(app);
        const there = Timeline.difference(first, second);
        const back = Timeline.difference(second, first);
        const [shownCome, shownGone] = [
          inOrder(shownAt(second, come)),
          inOrder(shownAt(first, gone)),
        ];
        expect(inOrder(there.added)).toStrictEqual(shownCome);
        expect(inOrder(there.removed)).toStrictEqual(shownGone);
        expect(inOrder(back.added)).toStrictEqual(shownGone);
        expect(inOrder(back.removed)).toStrictEqual(shownCome);
        expect([there.changed, back.changed]).toStrictEqual([[], []]);
      })
  );

  it.effect(
    "takes a slot freed and used again for one entity removed and another added",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const gone = world.spawn(Spot.of({ x: 1, y: 2 }));
        const first = yield* Timeline.capture(app);
        world.despawn(gone);
        const come = world.spawn(Spot.of({ x: 1, y: 2 }));
        const second = yield* Timeline.capture(app);
        expect(entityIndex(come)).toBe(entityIndex(gone));
        expect(come).not.toBe(gone);
        const difference = Timeline.difference(first, second);
        expect(difference.added).toStrictEqual([
          { id: come, components: { [Spot.name]: { x: 1, y: 2 } } },
        ]);
        expect(difference.removed).toStrictEqual([
          { id: gone, components: { [Spot.name]: { x: 1, y: 2 } } },
        ]);
        expect(difference.changed).toStrictEqual([]);
      })
  );

  it.effect(
    "lists a component gained, lost and written of an entity both hold, with one side where the entity lacks it, its table's components in order of name, then its sparse ones",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const spot = world.spawn(
          Spot.of({ x: 1, y: 2 }),
          Probe.of({
            single: 1,
            double: 2,
            heights: new Float32Array([1, 2, 3]),
            note: null,
            when: EPOCH,
            handle: undefined,
          }),
          Heat.of({ degrees: 3 })
        );
        const first = yield* Timeline.capture(app);
        world.set(spot, Spot, { x: 7 });
        world.add(spot, Mark);
        world.remove(spot, Probe);
        world.set(spot, Heat, { degrees: 4 });
        const second = yield* Timeline.capture(app);
        const was = Timeline.contents(first).entities[0]!.components;
        const difference = Timeline.difference(first, second);
        expect(difference).toStrictEqual({
          tick: { before: 0, after: 0 },
          added: [],
          removed: [],
          changed: [
            {
              id: spot,
              components: {
                [Mark.name]: { after: {} },
                [Probe.name]: { before: was[Probe.name]! },
                [Spot.name]: {
                  before: { x: 1, y: 2 },
                  after: { x: 7, y: 2 },
                },
                [Heat.name]: {
                  before: { degrees: 3 },
                  after: { degrees: 4 },
                },
              },
            },
          ],
          singletons: {},
          stores: {},
        });
        expect(Object.keys(difference.changed[0]!.components)).toEqual([
          Mark.name,
          Probe.name,
          Spot.name,
          Heat.name,
        ]);
        expect(
          Timeline.difference(second, first).changed[0]!.components
        ).toStrictEqual({
          [Mark.name]: { before: {} },
          [Probe.name]: { after: was[Probe.name]! },
          [Spot.name]: { before: { x: 7, y: 2 }, after: { x: 1, y: 2 } },
          [Heat.name]: { before: { degrees: 4 }, after: { degrees: 3 } },
        });
      })
  );

  it.effect(
    "lists no component that an entity took unchanged to another table, but the one it gained",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const others = [1, 2, 3].map((x) => world.spawn(Spot.of({ x, y: x })));
        const spot = others[1]!;
        const first = yield* Timeline.capture(app);
        // Its row leaves the table, and the last row takes its place.
        world.add(spot, Mark);
        const second = yield* Timeline.capture(app);
        expect(Timeline.difference(first, second)).toStrictEqual({
          tick: { before: 0, after: 0 },
          added: [],
          removed: [],
          changed: [{ id: spot, components: { [Mark.name]: { after: {} } } }],
          singletons: {},
          stores: {},
        });
      })
  );

  it.effect(
    "lists one record of an entity two of whose table components were written where it is, its components in order of name",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const entity = world.spawn(
          Spot.of({ x: 1, y: 2 }),
          Body.of({ x: 3, y: 4 })
        );
        const first = yield* Timeline.capture(app);
        world.set(entity, Spot, { x: 7 });
        world.set(entity, Body, { y: 8 });
        const second = yield* Timeline.capture(app);
        expect(
          inOrder(Timeline.difference(first, second).changed)
        ).toStrictEqual([
          [
            entity,
            [
              [Spot.name, { before: { x: 1, y: 2 }, after: { x: 7, y: 2 } }],
              [Body.name, { before: { x: 3, y: 4 }, after: { x: 3, y: 8 } }],
            ],
          ],
        ]);
      })
  );

  it.effect("lists a sparse component gained, written and lost", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Small).pipe(Seed.withSeed(0));
      const { world } = partsOf(app);
      const spot = world.spawn(Spot.of({ x: 1, y: 2 }));
      const moments = [yield* Timeline.capture(app)];
      world.add(spot, Heat.of({ degrees: 3 }));
      moments.push(yield* Timeline.capture(app));
      world.set(spot, Heat, { degrees: 4 });
      moments.push(yield* Timeline.capture(app));
      world.remove(spot, Heat);
      moments.push(yield* Timeline.capture(app));
      const changes = [1, 2, 3].map(
        (m) =>
          Timeline.difference(moments[m - 1]!, moments[m]!).changed[0]
            ?.components
      );
      expect(changes).toStrictEqual([
        { [Heat.name]: { after: { degrees: 3 } } },
        { [Heat.name]: { before: { degrees: 3 }, after: { degrees: 4 } } },
        { [Heat.name]: { before: { degrees: 4 } } },
      ]);
    })
  );

  it.effect(
    "lists a singleton first written with the one side and written again with both, and not one written with what it holds",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const moments = [yield* Timeline.capture(app)];
        world.singleton(Counter).n = 1;
        moments.push(yield* Timeline.capture(app));
        world.singleton(Counter).n = 2;
        moments.push(yield* Timeline.capture(app));
        world.singleton(Counter).n = 2;
        moments.push(yield* Timeline.capture(app));
        expect(
          [1, 2, 3].map(
            (m) => Timeline.difference(moments[m - 1]!, moments[m]!).singletons
          )
        ).toStrictEqual([
          { [Counter.component.name]: { after: { n: 1 } } },
          { [Counter.component.name]: { before: { n: 1 }, after: { n: 2 } } },
          {},
        ]);
      })
  );

  it.effect(
    "lists a singleton first read with its initial value, though the hash is the same, and not one only read then written with its initial value, though the hash differs",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const moments = [yield* Timeline.capture(app)];
        void world.singleton(Counter).n;
        moments.push(yield* Timeline.capture(app));
        world.singleton(Counter).n = 0;
        moments.push(yield* Timeline.capture(app));
        const hashes = moments.map((moment) => world._hashAt(worldOf(moment)));
        expect([hashes[0] === hashes[1], hashes[1] === hashes[2]]).toEqual([
          true,
          false,
        ]);
        expect(
          [1, 2].map(
            (m) => Timeline.difference(moments[m - 1]!, moments[m]!).singletons
          )
        ).toStrictEqual([
          { [Counter.component.name]: { after: { n: 0 } } },
          {},
        ]);
      })
  );

  it.effect(
    "lists the actions queued under their store, as Timeline.contents shows them",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        yield* app.tick(1 / 60);
        const first = yield* Timeline.capture(app);
        yield* app.enqueue(Drop, { x: 1 });
        const second = yield* Timeline.capture(app);
        const difference = Timeline.difference(first, second);
        expect(difference.stores).toStrictEqual({
          [Action.INTAKE]: {
            after: { queued: [{ name: Drop.name, payload: { x: 1 } }] },
          },
        });
        expect(difference.stores[Action.INTAKE]!.after).toStrictEqual(
          Timeline.contents(second).stores[Action.INTAKE]
        );
        expect(difference.changed).toStrictEqual([]);
      })
  );

  it.effect(
    "lists an event waiting to be read, and then read, under their store, as Timeline.contents shows them",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const moments = [yield* Timeline.capture(app)];
        // Emitted, and waiting.
        yield* app.tick(1 / 60);
        moments.push(yield* Timeline.capture(app));
        // Read.
        yield* app.tick(1 / 60);
        moments.push(yield* Timeline.capture(app));
        const stores = [1, 2].map(
          (m) =>
            Timeline.difference(moments[m - 1]!, moments[m]!).stores[
              Message.STORE
            ]
        );
        const waiting = Timeline.contents(moments[1]!).stores[Message.STORE];
        expect(waiting).toStrictEqual([
          { name: Bumped.name, waiting: [{ n: 1 }], read: {} },
        ]);
        expect(stores).toStrictEqual([{ after: waiting }, { before: waiting }]);
      })
  );

  it.effect(
    "gives what a save holds of a store as a copy, which a write to does not reach the moment",
    () =>
      Effect.gen(function* () {
        const played = yield* App.make(Small).pipe(Seed.withSeed(0));
        yield* played.enqueue(Drop, { x: 1 });
        // An action a save loaded waits in its JSON form, and what a save
        // holds of the store is that form itself.
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        yield* Save.load(app, yield* Save.make(played));
        const first = yield* Timeline.capture(app);
        yield* app.enqueue(Drop, { x: 2 });
        const second = yield* Timeline.capture(app);
        const shown = Timeline.contents(second).stores[Action.INTAKE];
        const given = Timeline.difference(first, second).stores[Action.INTAKE]!
          .after as { queued: { payload: { x: number } }[] };
        given.queued[0]!.payload.x = 3;
        given.queued.length = 0;
        expect(Timeline.contents(second).stores[Action.INTAKE]).toStrictEqual(
          shown
        );
      })
  );

  it("lists a store the world attached between its two moments with the one side", () => {
    const world = new EcsWorld();
    const kept = new Shouts("td/kept");
    world._attach(kept);
    kept.values.push("one");
    const before = world._capture();
    const added = new Shouts("td/added");
    world._attach(added);
    added.values.push("two");
    kept.values.push("three");
    const after = world._capture();
    expect(world._differenceAt(before, after).stores).toStrictEqual({
      "td/added": { after: [{ said: "two" }] },
      "td/kept": {
        before: [{ said: "one" }],
        after: [{ said: "one" }, { said: "three" }],
      },
    });
  });

  const probe = {
    single: 1.5,
    double: 0,
    heights: new Float32Array([1, 2, 3]),
    note: { list: [1, 2] },
    when: new Date(Date.UTC(2026, 0, 1)),
    handle: { id: 1 },
  };
  const written: readonly (readonly [
    string,
    Partial<typeof probe>,
    Partial<typeof probe>,
    boolean,
  ])[] = [
    [
      "NaN against NaN, in an f32 and an f64",
      { single: Number.NaN, double: Number.NaN },
      { single: Number.NaN, double: Number.NaN },
      false,
    ],
    ["0 against -0, in an f64", { double: 0 }, { double: -0 }, true],
    [
      "a Field.array with one number changed",
      {},
      { heights: new Float32Array([1, 2, 4]) },
      true,
    ],
    [
      "a json value replaced by an equal one",
      {},
      { note: { list: [1, 2] } },
      false,
    ],
    [
      "a json value whose plain data differs",
      {},
      { note: { list: [1, 3] } },
      true,
    ],
    [
      "a ref value replaced by one that encodes the same",
      {},
      { when: new Date(Date.UTC(2026, 0, 1)) },
      false,
    ],
    [
      "a ref value replaced by one that encodes otherwise",
      {},
      { when: new Date(Date.UTC(2026, 0, 2)) },
      true,
    ],
  ];
  for (const [what, first, then, differs] of written) {
    it.effect(
      `${differs ? "lists" : "does not list"} ${what}, as the hash ${differs ? "tells them apart" : "takes them for the same"}`,
      () =>
        Effect.gen(function* () {
          const app = yield* App.make(Small).pipe(Seed.withSeed(0));
          const { world } = partsOf(app);
          const entity = world.spawn(Probe.of({ ...probe, ...first }));
          const before = yield* Timeline.capture(app);
          const hash = world._fullHash();
          world.set(entity, Probe, then);
          const after = yield* Timeline.capture(app);
          expect(world._fullHash() !== hash).toBe(differs);
          const { changed } = Timeline.difference(before, after);
          expect(changed).toStrictEqual(
            differs
              ? [
                  {
                    id: entity,
                    components: {
                      [Probe.name]: {
                        before:
                          Timeline.contents(before).entities[0]!.components[
                            Probe.name
                          ]!,
                        after:
                          Timeline.contents(after).entities[0]!.components[
                            Probe.name
                          ]!,
                      },
                    },
                  },
                ]
              : []
          );
        })
    );
  }

  it.effect(
    "lists no ref value that both moments hold as one object, and asks its codec nothing, though the codec would encode it otherwise now",
    () =>
      Effect.gen(function* () {
        let asked = 0;
        const Boxed = Component.define("td/Boxed", {
          box: Field.ref<{ count: number }>(
            {
              encode: (value) => {
                asked++;
                return value.count;
              },
              decode: (data) => ({ count: data as number }),
            },
            { count: 0 }
          ),
        });
        const app = yield* App.make(Small).pipe(Seed.withSeed(0));
        const { world } = partsOf(app);
        const box = { count: 1 };
        const entity = world.spawn(Boxed.of({ box }));
        const before = yield* Timeline.capture(app);
        box.count = 2;
        world.set(entity, Boxed, { box });
        const after = yield* Timeline.capture(app);
        asked = 0;
        expect(Timeline.difference(before, after).changed).toStrictEqual([]);
        expect(asked).toBe(0);
      })
  );

  it.effect("lists -0 as -0, and 0 as 0, each on its side", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Small).pipe(Seed.withSeed(0));
      const { world } = partsOf(app);
      const entity = world.spawn(Probe.of({ ...probe, double: 0 }));
      const before = yield* Timeline.capture(app);
      world.set(entity, Probe, { double: -0 });
      const after = yield* Timeline.capture(app);
      const sides = Timeline.difference(before, after).changed[0]!.components[
        Probe.name
      ] as Timeline.Change<{ double: number }>;
      expect(Object.is(sides.before!.double, 0)).toBe(true);
      expect(Object.is(sides.after!.double, -0)).toBe(true);
    })
  );

  it.effect(
    "reads nothing of a table, a component's columns, a sparse set, a singleton or a store's moment that the two moments share, and no entities of a shared table",
    () =>
      Effect.gen(function* () {
        const { app, aura, quiet, sheet } = yield* spread();
        const { world } = partsOf(app);
        const before = yield* Timeline.capture(app);
        // Without a tick: one component of a table written, and the other
        // not, a sparse component gained by an entity of that table whose
        // own row did not change, and a singleton written.
        world.set(sheet, Body, { x: -1 });
        world.add(quiet, Chilled);
        world.singleton(Score).signed = 9;
        const after = yield* Timeline.capture(app);
        const defOf = defsOf(app);
        const [was, is] = [before, after].map((m) => Timeline.contents(m));
        const expected = [
          slowDifference(defOf, was!, is!),
          slowDifference(defOf, is!, was!),
        ];
        const { shared, undo } = forbidShared(
          worldOf(before),
          worldOf(after),
          () => 0
        );
        try {
          expect(Timeline.difference(before, after)).toStrictEqual(expected[0]);
          expect(Timeline.difference(after, before)).toStrictEqual(expected[1]);
        } finally {
          undo();
        }
        expect(shared).toEqual({
          tables: expect.any(Number),
          columns: expect.any(Number),
          sets: 2,
          singles: expect.any(Number),
          stores: 2,
        });
        expect(Object.values(shared).every((count) => count > 0)).toBe(true);
        expect(expected[0]!.changed).toStrictEqual([
          {
            id: sheet,
            components: {
              [Body.name]: {
                before: { x: 1, y: 1 },
                after: { x: -1, y: 1 },
              },
            },
          },
          { id: quiet, components: { [Chilled.name]: { after: {} } } },
        ]);
        expect(Object.keys(expected[0]!.singletons)).toEqual([
          Score.component.name,
        ]);
        expect(world.isAlive(aura)).toBe(true);
      })
  );

  it.effect(
    "reads the ids of the shared tables up to an entity whose sparse components differ, and none after it and no column, to name it, and lists them in order of name",
    () =>
      Effect.gen(function* () {
        const { app, aura } = yield* spread();
        const { world } = partsOf(app);
        const next = world.spawn(Body.of({ x: 4, y: 4 }));
        const before = yield* Timeline.capture(app);
        world.set(aura, Aura, { double: 99 });
        world.remove(aura, Chilled);
        const after = yield* Timeline.capture(app);
        const { tables } = worldOf(after);
        const where = (entity: Entity): readonly [number, number] => {
          for (const [t, { count, entities }] of tables.entries()) {
            const row = Array.from(entities.subarray(0, count)).indexOf(
              entity as unknown as number
            );
            if (row !== -1) {
              return [t, row];
            }
          }
          throw new Error("No table of the moment holds the entity.");
        };
        const [at, row] = where(aura);
        expect(where(next)).toEqual([at, row + 1]);
        expect(
          tables.some(
            (kept, t) =>
              t > at && kept.count > 0 && kept === worldOf(before).tables[t]
          )
        ).toBe(true);
        const defOf = defsOf(app);
        const [was, is] = [before, after].map((m) => Timeline.contents(m));
        const { shared, undo } = forbidShared(
          worldOf(before),
          worldOf(after),
          (t) => (t < at ? Number.POSITIVE_INFINITY : t === at ? row + 1 : 0)
        );
        let differences: Timeline.Difference[];
        try {
          differences = [
            Timeline.difference(before, after),
            Timeline.difference(after, before),
          ];
        } finally {
          undo();
        }
        expect(shared.tables).toBe(tables.length);
        expect(differences).toStrictEqual([
          slowDifference(defOf, was!, is!),
          slowDifference(defOf, is!, was!),
        ]);
        expect(differences.map(({ changed }) => inOrder(changed))).toEqual([
          [
            [
              aura,
              [
                [Aura.name, expect.anything()],
                [Chilled.name, { before: {} }],
              ],
            ],
          ],
          [
            [
              aura,
              [
                [Aura.name, expect.anything()],
                [Chilled.name, { after: {} }],
              ],
            ],
          ],
        ]);
      })
  );

  it.effect(
    "leaves the game as one that asked for no difference: its hash, its contents and its next ticks are the same",
    () =>
      Effect.gen(function* () {
        const games = [
          yield* App.make(Game).pipe(Seed.withSeed(0)),
          yield* App.make(Game).pipe(Seed.withSeed(0)),
        ] as const;
        const randoms = [seeded(9), seeded(9)];
        const spawned: [Entity[], Entity[]] = [[], []];
        const moments: Timeline.Moment[] = [];
        let asked = 0;
        for (let step = 0; step < 40; step++) {
          for (const g of [0, 1] as const) {
            churn(games[g], randoms[g]!, spawned[g]);
            yield* games[g].tick(1 / 60);
          }
          moments.push(yield* Timeline.capture(games[0]));
          yield* Timeline.capture(games[1]);
          for (const other of [moments[step - 1], moments[0]]) {
            if (other !== undefined) {
              Timeline.difference(other, moments[step]!);
              Timeline.difference(moments[step]!, other);
              asked += 2;
            }
          }
          expect(yield* now(games[0])).toStrictEqual(yield* now(games[1]));
        }
        expect(asked).toBe(158);
      })
  );

  for (const [what, field, anew] of [
    [
      "a codec's encode",
      (ask: () => void) =>
        Field.ref<Date>(
          {
            encode: (value) => {
              ask();
              return value.toISOString();
            },
            decode: (data) => new Date(data as string),
          },
          EPOCH
        ),
      () => new Date(EPOCH),
    ],
    [
      "a json value's toJSON",
      () => Field.json<JsonValue>(null),
      (ask: () => void) =>
        ({
          toJSON: () => {
            ask();
            return 1;
          },
        }) as unknown as JsonValue,
    ],
  ] as const) {
    it.effect(
      `gives the difference worked out from Timeline.contents while ${what} asks for another difference`,
      () =>
        Effect.gen(function* () {
          const elsewhere = yield* App.make(Small).pipe(Seed.withSeed(0));
          const spots = [1, 2, 3].map((x) =>
            partsOf(elsewhere).world.spawn(Spot.of({ x, y: x }))
          );
          const there = [yield* Timeline.capture(elsewhere)];
          partsOf(elsewhere).world.set(spots[2]!, Spot, { x: 9 });
          there.push(yield* Timeline.capture(elsewhere));
          let asked = 0;
          const ask = () => {
            asked++;
            Timeline.difference(there[0]!, there[1]!);
          };
          const Asking = Component.define(`td/Asking ${what}`, {
            n: Field.f64,
            value: field(ask),
          });

          const app = yield* App.make(Small).pipe(Seed.withSeed(0));
          const { world } = partsOf(app);
          const entities = [0, 1, 2].map((n) =>
            world.spawn(Asking.of({ n, value: anew(ask) }))
          );
          const before = yield* Timeline.capture(app);
          world.set(entities[0]!, Asking, { n: 50 });
          for (const entity of entities) {
            world.set(entity, Asking, { value: anew(ask) });
          }
          const after = yield* Timeline.capture(app);
          const expected = slowDifference(
            defsOf(app),
            Timeline.contents(before),
            Timeline.contents(after)
          );
          expect(expected.changed.map(({ id }) => id)).toEqual([entities[0]]);
          asked = 0;
          expect(Timeline.difference(before, after)).toStrictEqual(expected);
          expect(asked).toBeGreaterThan(0);
        })
    );
  }

  it.effect("throws for two moments of two apps", () =>
    Effect.gen(function* () {
      const one = yield* App.make(Small).pipe(Seed.withSeed(0));
      const other = yield* App.make(Small).pipe(Seed.withSeed(0));
      const moment = yield* Timeline.capture(one);
      const theirs = yield* Timeline.capture(other);
      expect(() => Timeline.difference(moment, theirs)).toThrow(
        "Timeline.difference() was given moments of two apps."
      );
      expect(() => Timeline.difference(theirs, moment)).toThrow(
        /moments of two apps/
      );
    })
  );

  it.effect("throws for a moment Timeline.capture did not take", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Small).pipe(Seed.withSeed(0));
      const moment = yield* Timeline.capture(app);
      expect(() => Timeline.difference(moment, { tick: 0 })).toThrow(
        "Timeline.difference() was given a moment that Timeline.capture did not take."
      );
      expect(() => Timeline.difference({ tick: 0 }, moment)).toThrow(
        /did not take/
      );
    })
  );
});
