import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import { World as EcsWorld } from "../src/Ecs/index.ts";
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
import { Entity, Seed } from "../src/index.ts";

const Spot = Component.define("at/Spot", { x: Field.f64, z: Field.f64 });
const Health = Component.define("at/Health", { hp: Field.f64 });
/** A rock has a spot and no health: it is in a table of its own. */
const Rock = Component.tag("at/Rock");
/** Some enemies are elite, which puts them in a table of their own. */
const Elite = Component.tag("at/Elite");

/** Every spot, rocks and enemies, as the index holds them. */
const Placed = Query.all(Spot);
const Horde = Query.all(Spot, Health).pipe(Query.writes(Health));

// --- a horde that shots hit, in a game -----------------------------------------

const Crowd = Singleton.define(
  "at/Crowd",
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
/** Every third enemy is elite, so the horde is in two tables. */
const isElite = (i: number) => i % 3 === 0;

const Field8 = Plugin.make("at/Field", {
  setup: Effect.gen(function* () {
    const rocks = yield* Commands.spawns(Spot, Rock);
    for (const [x, z] of shots) {
      rocks.spawn(Spot.of({ x, z }), Rock);
    }
    const enemies = yield* Commands.spawns(Spot, Health);
    const elites = yield* Commands.spawns(Spot, Health, Elite);
    for (const [i, spot] of enemySpots.entries()) {
      if (isElite(i)) {
        elites.spawn(Spot.of(spot), Health.of({ hp: 10 }), Elite);
      } else {
        enemies.spawn(Spot.of(spot), Health.of({ hp: 10 }));
      }
    }
  }),
});

/** Each shot takes 1 from every enemy the index finds within reach. */
const Shoot = System.tick("at/Shoot", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  crowd.near ??= Spatial.make({ cell: 2 });
  const { near } = crowd;
  Spatial.rebuild(near, yield* Query.View(Placed), "x", "z");
  const horde = yield* Query.View(Horde);
  const found: number[] = [];
  for (const [x, z] of shots) {
    const count = Spatial.within(near, x, z, REACH, found);
    for (let i = 0; i < count; i++) {
      const hit = horde.at(near.entities[found[i]!]!);
      if (hit !== undefined) {
        const [, health] = hit;
        health.hp -= 1;
      }
    }
  }
});

/** The same as `Shoot`, written with `world.get` and `world.set`. */
const ShootBySet = System.tick("at/ShootBySet", function* () {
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

/** Despawns the enemies with no health left. */
const Bury = System.tick("at/Bury", function* () {
  const commands = yield* Commands;
  (yield* Query.View(Horde)).each((_spot, health, entity) => {
    if (health.hp <= 0) {
      commands.despawn(entity);
    }
  });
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
        elite: world.has(entity, Elite),
        hp: world.get(entity, Health)!.hp,
      }));
  });

describe("a view's entity by id, in a game", () => {
  it.effect(
    "lets a shot write hp on the enemies the index found, in either table, and on no rock",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Shot).pipe(Seed.withSeed(0));
        yield* app.tick(1 / 60);
        const hits = (x: number, z: number) =>
          shots.filter(
            ([sx, sz]) => (sx - x) ** 2 + (sz - z) ** 2 <= REACH ** 2
          ).length;
        const health = yield* healthOf(app);
        // Each enemy by where it stands, since a loop visits the elite in
        // their own table: "x,z,elite=hp".
        const said = (one: {
          elite: boolean;
          hp: number;
          x: number;
          z: number;
        }) => `${one.x},${one.z},${one.elite}=${one.hp}`;
        expect(health.map(said).sort()).toEqual(
          enemySpots
            .map((spot, i) =>
              said({
                ...spot,
                elite: isElite(i),
                hp: 10 - hits(spot.x, spot.z),
              })
            )
            .sort()
        );
        // Some were hit and some not, and the rocks were found and skipped.
        expect(health.some(({ hp }) => hp < 10)).toBe(true);
        expect(health.some(({ hp }) => hp === 10)).toBe(true);
        // Both tables of the horde were written, which rows of one table
        // could not reach.
        for (const elite of [true, false]) {
          expect(health.some((one) => one.elite === elite && one.hp < 10)).toBe(
            true
          );
        }
      })
  );

  it.effect(
    "hashes, rewinds and loads as world.set's writes do, and loses the dead",
    () =>
      Effect.gen(function* () {
        const shot = yield* App.make(Shot).pipe(Seed.withSeed(4));
        const bySet = yield* App.make(ShotBySet).pipe(Seed.withSeed(4));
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

        const again = yield* App.make(Shot).pipe(Seed.withSeed(4));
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
        }).pipe(Seed.withSeed(0));
        for (let i = 0; i < 6; i++) {
          yield* loaded.tick(1 / 60);
        }
        expect((yield* loaded.read(World)).hash()).toBe(hashes[11]);
      })
  );

  it.effect("has a change query visit the entities written and no others", () =>
    Effect.gen(function* () {
      const plan: ("write" | "read" | "none")[] = [];
      /** The three enemies the strike hits, by their place in the horde. */
      const struck = [1, 7, 60];
      let hit: Entity[] = [];
      const Strike = System.tick("at/Strike", function* () {
        const step = plan.shift();
        const horde = yield* Query.View(Horde);
        const all = (yield* Query.View(Query.all(Spot, Health))).entities();
        hit = struck.map((i) => all[i]!);
        if (step === "write") {
          for (const enemy of hit) {
            const found = horde.at(enemy)!;
            found[1].hp -= 1;
          }
        } else if (step === "read") {
          for (const enemy of hit) {
            expect(
              (yield* Query.View(Query.all(Spot, Health))).at(enemy)![1].hp
            ).toBe(10);
          }
        }
      });
      const visits: Entity[][] = [];
      const Watch = System.tick("at/Watch", function* () {
        visits.push(
          (yield* Query.View(
            Query.all(Health).pipe(Query.changed(Health))
          )).entities()
        );
      });
      const app = yield* App.make(
        App.define({ plugins: [Field8], systems: [Strike, Watch] })
      ).pipe(Seed.withSeed(0));
      plan.push("none", "read", "write", "none");
      for (let i = 0; i < 4; i++) {
        yield* app.tick(1 / 60);
      }
      const all = enemySpots.length;
      // The first visit sees everything, and the write is then the three
      // entities it was made through, where raw columns would be every row.
      expect(visits.map((seen) => seen.length)).toEqual([all, 0, 3, 0]);
      expect(new Set(visits[2])).toEqual(new Set(hit));
    })
  );

  it.effect("holds for the system that asked, while its commands wait", () =>
    Effect.gen(function* () {
      const seen: (number | undefined)[] = [];
      let gone: Entity | undefined;
      const Cull = System.tick("at/Cull", function* () {
        const horde = yield* Query.View(Horde);
        const first = (yield* Query.View(
          Query.all(Spot, Health)
        )).entities()[0]!;
        if (gone === undefined) {
          gone = first;
          (yield* Commands).despawn(gone);
        }
        // Until the commands are applied, after this system.
        seen.push(horde.at(gone)?.[1].hp);
      });
      const app = yield* App.make(
        App.define({ plugins: [Field8], systems: [Cull] })
      ).pipe(Seed.withSeed(0));
      yield* app.tick(1 / 60);
      yield* app.tick(1 / 60);
      expect(seen).toEqual([10, undefined]);
    })
  );

  it.effect("is put back when an action's handler is refused", () =>
    Effect.gen(function* () {
      class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
      const Hit = Action.define("at/Hit", {
        payload: Schema.Struct({ target: EntityId, refuse: Schema.Boolean }),
        error: Refused,
      });
      const hit = Action.handler(Hit, function* ({ refuse, target }) {
        const [, health] = (yield* Query.View(Horde)).at(target)!;
        health.hp -= 4;
        if (refuse) {
          return yield* Refused.make({});
        }
      });
      const app = yield* App.make(
        App.define({ plugins: [Field8], handlers: [hit] })
      ).pipe(Seed.withSeed(0));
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

const Burning = Component.tag("at/Burning", { storage: "sparse" });
const Heat = Component.define(
  "at/Heat",
  { degrees: Field.f64 },
  { storage: "sparse" }
);
const Shield = Component.define("at/Shield", { left: Field.f64 });

/** A world of three enemies and a rock, rock first. */
const field = () => {
  const world = new EcsWorld();
  const rock = world.spawn(Spot.of({ x: 9, z: 9 }), Rock);
  const enemies = [1, 2, 3].map((n) =>
    world.spawn(Spot.of({ x: n, z: n }), Health.of({ hp: n }))
  );
  return { enemies, rock, world };
};

describe("a view's entity by id, in the storage core", () => {
  it("finds an enemy whatever table holds it, and nobody else", () => {
    const { enemies, rock, world } = field();
    const elite = world.spawn(
      Spot.of({ x: 4, z: 4 }),
      Health.of({ hp: 4 }),
      Elite
    );
    const view = world.view(Horde);
    for (const [n, enemy] of [...enemies, elite].entries()) {
      const found = view.at(enemy);
      expect(found?.[1].hp).toBe(n + 1);
      expect(found?.[2]).toBe(enemy);
    }
    // A rock has no health, and no entity is the id of none.
    expect(view.at(rock)).toBeUndefined();
    expect(view.at(Entity.none)).toBeUndefined();

    // Narrowed, the elite's table is no longer the view's.
    const plain = world.view(Horde.pipe(Query.without(Elite)));
    expect(plain.at(enemies[0]!)?.[1].hp).toBe(1);
    expect(plain.at(elite)).toBeUndefined();
  });

  it("gives nothing for a dead enemy, or for the one its slot went to", () => {
    const { enemies, world } = field();
    const view = world.view(Horde);
    const [, dead] = enemies;
    world.despawn(dead!);
    expect(view.at(dead!)).toBeUndefined();
    const heir = world.spawn(Spot.of({ x: 5, z: 5 }), Health.of({ hp: 5 }));
    expect(view.at(dead!)).toBeUndefined();
    expect(view.at(heir)?.[1].hp).toBe(5);
  });

  it("writes what a later read sees, and throws once the world's entities change", () => {
    const { enemies, world } = field();
    const view = world.view(Horde);
    const [, health] = view.at(enemies[0]!)!;
    health.hp += 10;
    expect(world.get(enemies[0]!, Health)!.hp).toBe(11);
    // A write is no change of the entities.
    world.set(enemies[1]!, Health, { hp: 7 });
    expect(view.at(enemies[1]!)![1].hp).toBe(7);

    world.spawn(Spot.of({ x: 0, z: 0 }), Health.of({ hp: 1 }));
    expect(() => health.hp).toThrow(/before the world's entities last changed/);
    expect(() => {
      health.hp = 1;
    }).toThrow(/before the world's entities last changed/);
    expect(view.at(enemies[0]!)![1].hp).toBe(11);
  });

  it("notes its write for the world's hash, as world.set's write is noted", () => {
    const { enemies, world } = field();
    const before = world.hash();
    world.view(Horde).at(enemies[0]!)![1].hp = 9;
    const after = world.hash();
    expect(after).not.toBe(before);
    // The same world, written with world.set, hashes the same.
    const twin = field();
    expect(twin.world.hash()).toBe(before);
    twin.world.set(twin.enemies[0]!, Health, { hp: 9 });
    expect(twin.world.hash()).toBe(after);
  });

  it("points the accessors it handed out at the entity asked for last", () => {
    const { enemies, world } = field();
    const view = world.view(Horde);
    const [, first] = view.at(enemies[0]!)!;
    const [, second] = view.at(enemies[1]!)!;
    // One set of accessors, pointed at the second enemy now.
    expect([first.hp, second.hp]).toEqual([2, 2]);
    second.hp = 9;
    expect(world.get(enemies[1]!, Health)!.hp).toBe(9);
    expect(world.get(enemies[0]!, Health)!.hp).toBe(1);
  });

  it("reaches another entity inside a loop of the same view", () => {
    const { enemies, world } = field();
    const view = world.view(Horde);
    const looped: number[] = [];
    const drained = enemies[0]!;
    view.each((_spot, health, entity) => {
      // Every enemy takes 1 from the first, by id.
      view.at(drained)![1].hp -= 1;
      // The loop's own accessors are where the loop left them.
      looped.push(health.hp, entity as unknown as number);
    });
    expect(looped).toEqual([
      0,
      drained as unknown as number,
      2,
      enemies[1]! as unknown as number,
      3,
      enemies[2]! as unknown as number,
    ]);
    expect(world.get(drained, Health)!.hp).toBe(-2);
  });

  it("hands out a term the query only reads as read-only, and a term an entity may lack as undefined", () => {
    const { enemies, world } = field();
    const shielded = world.spawn(
      Spot.of({ x: 8, z: 8 }),
      Health.of({ hp: 8 }),
      Shield.of({ left: 2 })
    );
    const view = world.view(
      Query.all(Spot, Health, Query.maybe(Shield)).pipe(Query.writes(Health))
    );
    expect(view.at(shielded)![2]?.left).toBe(2);
    expect(view.at(enemies[0]!)![2]).toBeUndefined();
    const [spot] = view.at(enemies[0]!)!;
    expectTypeOf(spot.x).toEqualTypeOf<number>();
    expect(() => {
      // @ts-expect-error Spot is a term the query only reads
      spot.x = 1;
    }).toThrow(/only reads "at\/Spot"/);
  });

  it("reads a sparse term's own row, and skips an entity the sparse filter excludes", () => {
    const { enemies, world } = field();
    world.add(enemies[0]!, Heat.of({ degrees: 40 }));
    world.add(enemies[1]!, Burning);
    const warm = world.view(Query.all(Spot, Heat).pipe(Query.writes(Heat)));
    expect(warm.at(enemies[0]!)![1].degrees).toBe(40);
    warm.at(enemies[0]!)![1].degrees = 50;
    expect(world.get(enemies[0]!, Heat)!.degrees).toBe(50);
    // A sparse term is required, as in each.
    expect(warm.at(enemies[1]!)).toBeUndefined();

    const calm = world.view(Horde.pipe(Query.without(Burning)));
    expect(calm.at(enemies[0]!)![1].hp).toBe(1);
    expect(calm.at(enemies[1]!)).toBeUndefined();
  });

  it("refuses a write in a frozen world, and a change query", () => {
    const { enemies, world } = field();
    expect(() =>
      world.view(Query.all(Health).pipe(Query.changed(Health))).at(enemies[0]!)
    ).toThrow(/change query/);
    world.freeze();
    const [, health] = world.view(Horde).at(enemies[0]!)!;
    expect(health.hp).toBe(1);
    expect(() => {
      health.hp = 2;
    }).toThrow(/frozen/);
  });
});
