/// <reference types="node" />
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { World as EcsWorld } from "../src/Ecs/index.ts";
import {
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Random,
  Save,
  Seed,
  Singleton,
  Spatial,
  System,
  Timeline,
  Transform2d,
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";

/** A seeded generator, so that a failure repeats. */
const generator = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const Placed = Query.all(Transform2d.Position);

/** What `Spatial.within` finds, in its order: each row's entity and place. */
const nearOf = (
  index: Spatial.Index,
  x: number,
  y: number,
  radius: number
): (readonly [Entity, number, number])[] => {
  const found: number[] = [];
  const count = Spatial.within(index, x, y, radius, found);
  return found
    .slice(0, count)
    .map((row) => [index.entities[row]!, index.x[row]!, index.y[row]!]);
};

/** Every entity within `radius` of `(x, y)`, by testing each. */
const byHand = (
  world: EcsWorld,
  x: number,
  y: number,
  radius: number
): Entity[] =>
  world
    .view(Placed)
    .entities()
    .filter((entity) => {
      const at = world.get(entity, Transform2d.Position)!;
      return Math.hypot(at.x - x, at.y - y) <= radius;
    });

const sorted = (entities: readonly Entity[]) =>
  [...entities].toSorted((a, b) => Number(a) - Number(b));

describe("who is near a place", () => {
  it("is who a test of every entity finds, at every radius, on cells' edges too", () => {
    const next = generator(7);
    const world = new EcsWorld();
    for (let i = 0; i < 400; i++) {
      world.spawn(
        Transform2d.Position.of({
          x: next() * 60 - 30,
          y: next() * 60 - 30,
        })
      );
    }
    // On the edges of cells of 2, and on each other.
    for (const [x, y] of [
      [0, 0],
      [2, 0],
      [-2, 0],
      [0, 2],
      [2, 2],
      [2, 2],
      [-4, -6],
      [3, 0],
    ] as const) {
      world.spawn(Transform2d.Position.of({ x, y }));
    }
    const index = Spatial.make({ cell: 2 });
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    const places: (readonly [number, number])[] = [
      [0, 0],
      [1, 0],
      [-1, -1],
      [-30, 30],
      [45, 0],
    ];
    for (let i = 0; i < 100; i++) {
      places.push([next() * 70 - 35, next() * 70 - 35]);
    }
    let found = 0;
    for (const radius of [0, 0.5, 1, 2, 2.5, 7, 100]) {
      for (const [x, y] of places) {
        const near = nearOf(index, x, y, radius).map(([entity]) => entity);
        expect(sorted(near), `${radius} from (${x}, ${y})`).toEqual(
          sorted(byHand(world, x, y, radius))
        );
        found += near.length;
      }
    }
    // A circle whose edge meets an entity finds it: (2, 0) from (0, 0).
    expect(nearOf(index, 0, 0, 2).map(([, x, y]) => [x, y])).toEqual(
      expect.arrayContaining([
        [0, 0],
        [2, 0],
        [-2, 0],
        [0, 2],
      ])
    );
    expect(nearOf(index, 0, 0, 1.999)).toHaveLength(1);
    expect(found).toBeGreaterThan(10_000);
  });

  it("is where each entity was at the rebuild, until the next", () => {
    const world = new EcsWorld();
    const a = world.spawn(Transform2d.Position.of({ x: 1, y: 1 }));
    const b = world.spawn(Transform2d.Position.of({ x: 9, y: 9 }));
    const index = Spatial.make({ cell: 4 });
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    world.set(a, Transform2d.Position, { x: 9, y: 8 });
    expect(nearOf(index, 1, 1, 1)).toEqual([[a, 1, 1]]);
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    expect(nearOf(index, 1, 1, 1)).toEqual([]);
    // One cell: by the entities' indexes, a's first.
    expect(nearOf(index, 9, 9, 1)).toEqual([
      [a, 9, 8],
      [b, 9, 9],
    ]);
    world.despawn(b);
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    expect(nearOf(index, 9, 9, 1)).toEqual([[a, 9, 8]]);
  });

  it("comes in the same order whatever order the query visits the entities in", () => {
    const Tagged = Component.tag("sp/Tagged");
    const next = generator(11);
    const world = new EcsWorld();
    const all: Entity[] = [];
    for (let i = 0; i < 300; i++) {
      // Crowded, so that a cell holds several.
      all.push(
        world.spawn(Transform2d.Position.of({ x: next() * 12, y: next() * 12 }))
      );
    }
    const index = Spatial.make({ cell: 1.5 });
    const asked = () => {
      Spatial.rebuild(index, world.view(Placed), "x", "y");
      return [0, 3, 6, 9, 12].flatMap((x) =>
        [0, 4, 8, 12].map((y) => nearOf(index, x, y, 2.5))
      );
    };
    const before = asked();
    const order = world.view(Placed).entities();
    // Every third into a table of its own, in an order of their own: the
    // query visits them in another order, with the same ids and places.
    for (let i = all.length - 1; i >= 0; i -= 3) {
      world.add(all[i]!, Tagged);
    }
    expect(world.view(Placed).entities()).not.toEqual(order);
    expect(asked()).toEqual(before);
    expect(before.flat().length).toBeGreaterThan(300);
  });

  it("reads the plane from the fields it is given, such as the ground of a 3D place", () => {
    const Spot = Component.define("sp/Spot", {
      x: Field.f64,
      y: Field.f64,
      z: Field.f64,
    });
    const world = new EcsWorld();
    const low = world.spawn(Spot.of({ x: 1, y: 50, z: 1 }));
    world.spawn(Spot.of({ x: 1, y: 1, z: 50 }));
    const index = Spatial.make({ cell: 2 });
    Spatial.rebuild(index, world.view(Query.all(Spot)), "x", "z");
    expect(nearOf(index, 0, 0, 2)).toEqual([[low, 1, 1]]);
  });

  it("leaves out an entity whose place is not a finite number", () => {
    const world = new EcsWorld();
    const Spot = Component.define("sp/Far", { x: Field.f64, y: Field.f64 });
    const here = world.spawn(Spot.of({ x: 0, y: 0 }));
    world.spawn(Spot.of({ x: Number.NaN, y: 0 }));
    world.spawn(Spot.of({ x: Infinity, y: 0 }));
    world.spawn(Spot.of({ x: 0, y: -Infinity }));
    const index = Spatial.make({ cell: 1 });
    Spatial.rebuild(index, world.view(Query.all(Spot)), "x", "y");
    expect(nearOf(index, 0, 0, Infinity).map(([entity]) => entity)).toEqual([
      here,
    ]);
    expect(nearOf(index, 0, 0, -1)).toEqual([]);
    expect(nearOf(index, Number.NaN, 0, 1)).toEqual([]);
  });

  it("finds none in an index never rebuilt, or rebuilt from no entity", () => {
    const index = Spatial.make({ cell: 1 });
    expect(nearOf(index, 0, 0, Infinity)).toEqual([]);
    const world = new EcsWorld();
    world.spawn(Transform2d.Position.of({ x: 0, y: 0 }));
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    Spatial.rebuild(
      index,
      world.view(Placed.pipe(Query.without(Transform2d.Position))),
      "x",
      "y"
    );
    expect(nearOf(index, 0, 0, Infinity)).toEqual([]);
  });

  it("allocates nothing for a query, given the same array each time", () => {
    setFlagsFromString("--expose-gc");
    const gc = runInNewContext("gc") as () => void;
    const next = generator(3);
    const world = new EcsWorld();
    for (let i = 0; i < 2000; i++) {
      world.spawn(
        Transform2d.Position.of({ x: next() * 100, y: next() * 100 })
      );
    }
    const index = Spatial.make({ cell: 2 });
    Spatial.rebuild(index, world.view(Placed), "x", "y");
    const found: number[] = [];
    const ask = () => {
      let rows = 0;
      for (let i = 0; i < 200_000; i++) {
        rows += Spatial.within(index, (i * 7) % 100, (i * 13) % 100, 2, found);
      }
      return rows;
    };
    ask();
    gc();
    const before = process.memoryUsage().heapUsed;
    const rows = ask();
    const grown = process.memoryUsage().heapUsed - before;
    // An object a query made would be 16 bytes or more: 3.2 MB here.
    expect(grown).toBeLessThan(256 * 1024);
    expect(rows).toBeGreaterThan(200_000);
  });

  it("refuses a cell that is not a number above 0", () => {
    for (const cell of [0, -1, Number.NaN, Infinity]) {
      expect(() => Spatial.make({ cell })).toThrow(
        `A spatial index's cell is a number of the game's units above 0, and ${cell} is not one.`
      );
    }
  });

  it("refuses a change query, and a first term that may be missing", () => {
    const world = new EcsWorld();
    const index = Spatial.make({ cell: 1 });
    expect(() =>
      Spatial.rebuild(
        index,
        world.view(Placed.pipe(Query.changed(Transform2d.Position))),
        "x",
        "y"
      )
    ).toThrow("Spatial.rebuild was given a change query");
    expect(() =>
      Spatial.rebuild(
        index,
        world.view(
          Query.all(Query.maybe(Transform2d.Position), Transform2d.Rotation)
        ),
        "x",
        "y"
      )
    ).toThrow('"arcadekit/Transform2d.Position", is a Query.maybe term');
  });

  it("does not compile with fields the first term doesn't have", () => {
    const world = new EcsWorld();
    const index = Spatial.make({ cell: 1 });
    // @ts-expect-error Transform2d.Position has no z
    Spatial.rebuild(index, world.view(Placed), "x", "z");
    expect(nearOf(index, 0, 0, 1)).toEqual([]);
  });
});

// --- a horde kept apart, in a game -------------------------------------------

const Spot = Component.define("sp/Enemy", {
  x: Field.f64,
  y: Field.f64,
  z: Field.f64,
});
const Enemies = Query.all(Spot);
const Pushed = Query.all(Spot).pipe(Query.writes(Spot));
const Crowd = Singleton.define(
  "sp/Crowd",
  { near: Field.transient<Spatial.Index>() },
  { near: undefined }
);
let made = 0;

/** Each enemy steps away from the others within 1 of it, on the ground. */
const Separate = System.tick("sp/Separate", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  if (crowd.near === undefined) {
    made++;
    crowd.near = Spatial.make({ cell: 1 });
  }
  const { near } = crowd;
  Spatial.rebuild(near, yield* Query.View(Enemies), "x", "z");
  const found: number[] = [];
  (yield* Query.View(Pushed)).each((spot, self) => {
    const count = Spatial.within(near, spot.x, spot.z, 1, found);
    let away = 0;
    let aside = 0;
    for (let i = 0; i < count; i++) {
      const row = found[i]!;
      if (near.entities[row] !== self) {
        away += (spot.x - near.x[row]!) * 0.1;
        aside += (spot.z - near.y[row]!) * 0.1;
      }
    }
    spot.x += away;
    spot.z += aside;
  });
});

const Horde = Plugin.make("sp/Horde", {
  systems: [Separate],
  setup: Effect.gen(function* () {
    const random = yield* Random;
    const commands = yield* Commands.spawns(Spot);
    for (let i = 0; i < 150; i++) {
      commands.spawn(
        Spot.of({ x: random.next() * 6, y: 0, z: random.next() * 6 })
      );
    }
  }),
});

const Game = App.define({ plugins: [Horde] });

/** How many pairs of enemies are within 1 of each other. */
const crowded = (app: Pick<App.Any, "read">) =>
  Effect.gen(function* () {
    const world = yield* app.read(World);
    const places = (yield* app.read(Query.View(Enemies)))
      .entities()
      .map((entity) => world.get(entity, Spot)!);
    let pairs = 0;
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        const a = places[i]!;
        const b = places[j]!;
        pairs += Math.hypot(a.x - b.x, a.z - b.z) <= 1 ? 1 : 0;
      }
    }
    return pairs;
  });

describe("an index in a transient field of a singleton", () => {
  it.effect(
    "keeps a horde apart, and plays the same after a rewind and after a load",
    () =>
      Effect.gen(function* () {
        made = 0;
        const straight = yield* App.make(Game).pipe(Seed.withSeed(9));
        const before = yield* crowded(straight);
        for (let i = 0; i < 40; i++) {
          yield* straight.tick(1);
        }
        const hash = (yield* straight.read(World)).hash();
        // The enemies moved apart, so the index found them.
        expect(yield* crowded(straight)).toBeLessThan(before / 4);
        expect(made).toBe(1);

        const broken = yield* App.make(Game).pipe(Seed.withSeed(9));
        for (let i = 0; i < 20; i++) {
          yield* broken.tick(1);
        }
        const moment = yield* Timeline.capture(broken);
        const save = yield* Save.make(broken);
        for (let i = 0; i < 20; i++) {
          yield* broken.tick(1);
        }
        expect((yield* broken.read(World)).hash()).toBe(hash);

        yield* Timeline.rewind(broken, moment);
        for (let i = 0; i < 20; i++) {
          yield* broken.tick(1);
        }
        expect((yield* broken.read(World)).hash()).toBe(hash);

        const loaded = yield* App.make(Game, {
          save: yield* Save.decode(Save.encode(save)),
        }).pipe(Seed.withSeed(0));
        expect(
          (yield* loaded.read(Singleton.Read(Crowd))).near
        ).toBeUndefined();
        for (let i = 0; i < 20; i++) {
          yield* loaded.tick(1);
        }
        expect((yield* loaded.read(World)).hash()).toBe(hash);
      })
  );
});
