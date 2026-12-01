import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import { World as EcsWorld } from "../src/Ecs/index.ts";
import type { ReadonlyColumn } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  EntityId,
  Field,
  Plugin,
  Query,
  Save,
  Singleton,
  Spatial,
  System,
  Timeline,
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";

const Spot = Component.define("rw/Spot", { x: Field.f64, z: Field.f64 });
const Health = Component.define("rw/Health", { hp: Field.f64 });
/** A rock has a spot and no health: it is in a table of its own. */
const Rock = Component.tag("rw/Rock");

/** Every spot, rocks and enemies, as the index holds them. */
const Placed = Query.all(Spot);
const Horde = Query.all(Spot, Health).pipe(Query.writes(Health));

// --- a horde that shots hit, in a game -----------------------------------------

const Crowd = Singleton.define(
  "rw/Crowd",
  { near: Field.transient<Spatial.Index>() },
  { near: undefined }
);

/** Where the shots land each tick. A rock stands at each. */
const shots = [
  [2, 2],
  [5, 1],
  [3, 6],
  [7, 7],
] as const;
const REACH = 1.5;

/** Where the enemies stand: a fixed spread over 8 by 8, rocks first in the index. */
const enemySpots = Array.from({ length: 120 }, (_, i) => ({
  x: ((i * 37) % 80) / 10,
  z: ((i * 53) % 80) / 10,
}));

const Field8 = Plugin.make("rw/Field", {
  setup: Effect.gen(function* () {
    const rocks = yield* Commands.spawns(Spot, Rock);
    for (const [x, z] of shots) {
      rocks.spawn(Spot.of({ x, z }), Rock);
    }
    const enemies = yield* Commands.spawns(Spot, Health);
    for (const spot of enemySpots) {
      enemies.spawn(Spot.of(spot), Health.of({ hp: 10 }));
    }
  }),
});

/** Each shot takes 1 from every enemy the index finds within reach. */
const Shoot = System.tick("rw/Shoot", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  crowd.near ??= Spatial.make({ cell: 2 });
  const { near } = crowd;
  Spatial.rebuild(near, yield* Query.View(Placed), "x", "z");
  const horde = (yield* Query.View(Horde)).rows();
  const { hp } = horde.columns(Health);
  const found: number[] = [];
  for (const [x, z] of shots) {
    const count = Spatial.within(near, x, z, REACH, found);
    for (let i = 0; i < count; i++) {
      const row = horde.rowOf(near.entities[found[i]!]!);
      if (row !== -1) {
        hp[row]! -= 1;
      }
    }
  }
});

/** The same as `Shoot`, written with `world.get` and `world.set`. */
const ShootBySet = System.tick("rw/ShootBySet", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  crowd.near ??= Spatial.make({ cell: 2 });
  const { near } = crowd;
  Spatial.rebuild(near, yield* Query.View(Placed), "x", "z");
  const world = yield* World.writes(Health);
  const found: number[] = [];
  for (const [x, z] of shots) {
    const count = Spatial.within(near, x, z, REACH, found);
    for (let i = 0; i < count; i++) {
      const entity = near.entities[found[i]!]!;
      const health = world.get(entity, Health);
      if (health !== undefined) {
        world.set(entity, Health, { hp: health.hp - 1 });
      }
    }
  }
});

/** Despawns the enemies with no health left, by row. */
const Bury = System.tick("rw/Bury", function* () {
  const horde = (yield* Query.View(Horde)).rows();
  const { hp } = horde.columns(Health);
  const commands = yield* Commands;
  for (let row = 0; row < horde.count; row++) {
    if (hp[row]! <= 0) {
      commands.despawn(horde.entities[row]!);
    }
  }
});

const Shot = App.define({ plugins: [Field8], systems: [Shoot, Bury] });
const ShotBySet = App.define({
  plugins: [Field8],
  systems: [ShootBySet, Bury],
});

/** Each enemy's health, by where it stands. */
const healthOf = (app: Pick<App.Any, "read">) =>
  Effect.gen(function* () {
    const world = yield* app.read(World);
    return (yield* app.read(Query.View(Query.all(Spot, Health))))
      .entities()
      .map((entity) => ({
        ...world.get(entity, Spot)!,
        hp: world.get(entity, Health)!.hp,
      }));
  });

describe("a view's rows, in a game", () => {
  it.effect(
    "let a shot write hp on the enemies the index found, by their ids, and on no rock",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Shot);
        yield* app.tick(1 / 60);
        const hits = (x: number, z: number) =>
          shots.filter(
            ([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 <= REACH ** 2
          ).length;
        const health = yield* healthOf(app);
        expect(health).toEqual(
          enemySpots.map((spot) => ({ ...spot, hp: 10 - hits(spot.x, spot.z) }))
        );
        // Some were hit and some not, and the rocks were found and skipped.
        expect(health.some(({ hp }) => hp < 10)).toBe(true);
        expect(health.some(({ hp }) => hp === 10)).toBe(true);
      })
  );

  it.effect(
    "hash, rewind and load as world.set's writes do, and lose the dead",
    () =>
      Effect.gen(function* () {
        const shot = yield* App.make(Shot, { seed: 4 });
        const bySet = yield* App.make(ShotBySet, { seed: 4 });
        const hashes: number[] = [];
        for (let i = 0; i < 12; i++) {
          yield* shot.tick(1 / 60);
          yield* bySet.tick(1 / 60);
          const hash = (yield* shot.read(World)).hash();
          expect(hash).toBe((yield* bySet.read(World)).hash());
          hashes.push(hash);
        }
        // Ten hits kill, and the dead were despawned.
        expect((yield* healthOf(shot)).length).toBeLessThan(enemySpots.length);

        const again = yield* App.make(Shot, { seed: 4 });
        for (let i = 0; i < 6; i++) {
          yield* again.tick(1 / 60);
        }
        const moment = yield* Timeline.capture(again);
        const save = yield* Save.make(again);
        for (let i = 0; i < 6; i++) {
          yield* again.tick(1 / 60);
        }
        expect((yield* again.read(World)).hash()).toBe(hashes[11]);
        yield* Timeline.rewind(again, moment);
        for (let i = 0; i < 6; i++) {
          yield* again.tick(1 / 60);
        }
        expect((yield* again.read(World)).hash()).toBe(hashes[11]);

        const loaded = yield* App.make(Shot, {
          save: yield* Save.decode(Save.encode(save)),
        });
        for (let i = 0; i < 6; i++) {
          yield* loaded.tick(1 / 60);
        }
        expect((yield* loaded.read(World)).hash()).toBe(hashes[11]);
      })
  );

  it.effect(
    "count every row of what the query writes as written, for a change query, and none of what it reads",
    () =>
      Effect.gen(function* () {
        const plan: ("write" | "read" | "none")[] = [];
        const Strike = System.tick("rw/Strike", function* () {
          const step = plan.shift();
          if (step === "write") {
            const horde = (yield* Query.View(Horde)).rows();
            horde.columns(Health).hp[0]! -= 1;
          } else if (step === "read") {
            const horde = (yield* Query.View(Query.all(Spot, Health))).rows();
            expect(horde.columns(Health).hp[0]).toBe(10);
          }
        });
        const visits: number[] = [];
        const Watch = System.tick("rw/Watch", function* () {
          visits.push(
            (yield* Query.View(
              Query.all(Health).pipe(Query.changed(Health))
            )).entities().length
          );
        });
        const app = yield* App.make(
          App.define({ plugins: [Field8], systems: [Strike, Watch] })
        );
        plan.push("none", "read", "write", "none");
        for (let i = 0; i < 4; i++) {
          yield* app.tick(1 / 60);
        }
        // The first visit sees everything; a change query can't be told
        // which rows raw columns wrote, so it sees them all.
        const all = enemySpots.length;
        expect(visits).toEqual([all, 0, all, 0]);
      })
  );

  it.effect("hold for the system that asked, while its commands wait", () =>
    Effect.gen(function* () {
      const seen: number[] = [];
      let gone: Entity | undefined;
      const Cull = System.tick("rw/Cull", function* () {
        const horde = (yield* Query.View(Horde)).rows();
        if (gone === undefined) {
          gone = horde.entities[0]!;
          (yield* Commands).despawn(gone);
          (yield* Commands.spawns(Spot, Health)).spawn(
            Spot.of({ x: 0, z: 0 }),
            Health.of({ hp: 1 })
          );
        }
        // Until the commands are applied, after this system.
        seen.push(horde.count, horde.rowOf(gone));
      });
      const app = yield* App.make(
        App.define({ plugins: [Field8], systems: [Cull] })
      );
      yield* app.tick(1 / 60);
      yield* app.tick(1 / 60);
      const all = enemySpots.length;
      expect(seen).toEqual([all, 0, all, -1]);
    })
  );

  it.effect("are put back when an action's handler is refused", () =>
    Effect.gen(function* () {
      class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
      const Hit = Action.define("rw/Hit", {
        payload: Schema.Struct({ target: EntityId, refuse: Schema.Boolean }),
        error: Refused,
      });
      const hit = Action.handler(Hit, function* ({ refuse, target }) {
        const horde = (yield* Query.View(Horde)).rows();
        const row = horde.rowOf(target);
        horde.columns(Health).hp[row]! -= 4;
        if (refuse) {
          return yield* Refused.make({});
        }
      });
      const app = yield* App.make(
        App.define({ plugins: [Field8], handlers: [hit] })
      );
      const target = (yield* app.read(
        Query.View(Placed.pipe(Query.with(Health)))
      )).entities()[3]!;
      const world = yield* app.read(World);
      expect(
        yield* Effect.exit(app.dispatch(Hit, { target, refuse: true }))
      ).toEqual(Exit.fail(Refused.make({})));
      expect(world.get(target, Health)!.hp).toBe(10);
      yield* app.dispatch(Hit, { target, refuse: false });
      expect(world.get(target, Health)!.hp).toBe(6);
    })
  );
});

// --- the storage core ----------------------------------------------------------

const Elite = Component.tag("rw/Elite");
const Burning = Component.tag("rw/Burning", { storage: "sparse" });
const Other = Component.define("rw/Other", { n: Field.u8 });

/** A world of three enemies and a rock, rock first. */
const field = () => {
  const world = new EcsWorld();
  const rock = world.spawn(Spot.of({ x: 9, z: 9 }), Rock);
  const enemies = [1, 2, 3].map((n) =>
    world.spawn(Spot.of({ x: n, z: n }), Health.of({ hp: n }))
  );
  return { world, rock, enemies };
};

describe("a view's rows, in the storage core", () => {
  it("find each enemy's row by id, and no row for a rock, a dead enemy or one its slot went to", () => {
    const { world, rock, enemies } = field();
    const view = world.view(Horde);
    let rows = view.rows();
    for (const enemy of enemies) {
      expect(rows.entities[rows.rowOf(enemy)]).toBe(enemy);
    }
    expect(rows.rowOf(rock)).toBe(-1);

    const [, dead] = enemies;
    world.despawn(dead!);
    const heir = world.spawn(Spot.of({ x: 5, z: 5 }), Health.of({ hp: 5 }));
    rows = view.rows();
    expect(rows.rowOf(dead!)).toBe(-1);
    expect(rows.entities[rows.rowOf(heir)]).toBe(heir);
    expect(rows.columns(Health).hp[rows.rowOf(heir)]).toBe(5);
    expect(rows.count).toBe(3);
  });

  it("give no row to an enemy that left for another table, whatever its old row holds", () => {
    const world = new EcsWorld();
    world.spawn(Spot.of({ x: 0, z: 0 }), Health.of({ hp: 1 }), Elite);
    const [kept, promoted] = [1, 2].map((n) =>
      world.spawn(Spot.of({ x: n, z: n }), Health.of({ hp: n }))
    );
    // It is the second row of either table.
    world.add(promoted!, Elite);
    const rows = world.view(Horde.pipe(Query.without(Elite))).rows();
    expect([rows.count, rows.rowOf(kept!), rows.rowOf(promoted!)]).toEqual([
      1, 0, -1,
    ]);
  });

  it("write what a later read sees, and throw once the world's entities change", () => {
    const { world, enemies } = field();
    const view = world.view(Horde);
    const rows = view.rows();
    rows.columns(Health).hp[rows.rowOf(enemies[0]!)]! += 10;
    expect(world.get(enemies[0]!, Health)!.hp).toBe(11);
    // A write is no change of the entities.
    world.set(enemies[1]!, Health, { hp: 0 });
    expect(rows.columns(Health).hp[rows.rowOf(enemies[1]!)]).toBe(0);

    world.spawn(Spot.of({ x: 0, z: 0 }), Health.of({ hp: 1 }));
    expect(() => rows.count).toThrow(/entities changed/);
    expect(() => rows.entities).toThrow(/entities changed/);
    expect(() => rows.rowOf(enemies[0]!)).toThrow(/entities changed/);
    expect(() => rows.columns(Health)).toThrow(/entities changed/);
    expect(view.rows().count).toBe(4);

    const snapshot = world.snapshot();
    const held = view.rows();
    world.restore(snapshot);
    expect(() => held.count).toThrow(/entities changed/);
    expect(world.view(Horde).rows().count).toBe(4);
  });

  it("hand out a term the query only reads as read-only, and refuse a component that is no term", () => {
    const { world } = field();
    const rows = world.view(Horde).rows();
    expectTypeOf(rows.columns(Health).hp).toEqualTypeOf<Float64Array>();
    expectTypeOf(rows.columns(Spot).x).toEqualTypeOf<ReadonlyColumn<number>>();
    // @ts-expect-error Other is not one of the query's terms
    expect(() => rows.columns(Other)).toThrow(/not one of the query's terms/);
  });

  it("are empty for a view with no entities, and refuse entities in more than one table", () => {
    const world = new EcsWorld();
    const view = world.view(Horde);
    const empty = view.rows();
    expect([empty.count, empty.columns(Health).hp.length]).toEqual([0, 0]);

    const plain = world.spawn(Spot.of({ x: 0, z: 0 }), Health.of({ hp: 1 }));
    const elite = world.spawn(
      Spot.of({ x: 1, z: 1 }),
      Health.of({ hp: 2 }),
      Elite
    );
    expect(() => view.rows()).toThrow(/in 2 tables/);
    // A table left empty doesn't count.
    world.despawn(elite);
    const rows = view.rows();
    expect(rows.entities[rows.rowOf(plain)]).toBe(plain);
  });

  it("refuse a change query and a query that names a sparse component", () => {
    const { world } = field();
    expect(() =>
      world.view(Query.all(Health).pipe(Query.changed(Health))).rows()
    ).toThrow(/change query/);
    expect(() => world.view(Horde.pipe(Query.without(Burning))).rows()).toThrow(
      /sparse component/
    );
  });
});
