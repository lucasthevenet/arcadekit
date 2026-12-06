import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  Entities,
  Field,
  Plugin,
  Query,
  Random,
  Replay,
  Save,
  Seed,
  Singleton,
  Spatial,
  State,
  System,
  Time,
  Timeline,
  World,
} from "../src/index.ts";
import type { ChangingEntities, Entity, Spawned } from "../src/index.ts";
import { thrown } from "./checks.ts";

const Position = Component.define("en/Position", {
  x: Field.f64,
  z: Field.f64,
});
const Hero = Component.tag("en/Hero");
const Rock = Component.tag("en/Rock");
const Shrine = Component.tag("en/Shrine");
const Mossy = Component.tag("en/Mossy");

const Heroes = Query.all(Position).pipe(Query.with(Hero));
const Rocks = Query.all(Position).pipe(Query.with(Rock));
const Shrines = Query.all(Position).pipe(Query.with(Shrine));
const NewRocks = Query.all(Position).pipe(Query.with(Rock), Query.added(Rock));

/** Where each entity a view matches stands along x, in order. */
const xs = (view: Query.ViewOf<typeof Rocks>): number[] => {
  const found: number[] = [];
  view.each((at) => {
    found.push(at.x);
  });
  return found.toSorted((a, b) => a - b);
};

/** A rock one step east of each hero. */
const placeRocks = (
  entities: ChangingEntities<"en/Rock" | "en/Position">,
  heroes: Query.ViewOf<typeof Heroes>
): void => {
  const beside: number[] = [];
  heroes.each((at) => {
    beside.push(at.x + 1);
  });
  for (const x of beside) {
    entities.spawn(Rock, Position.of({ x, z: 0 }));
  }
};

/** A shrine on each spot from 0 to 5 that no rock stands on. */
const placeShrines = (
  entities: ChangingEntities<"en/Shrine" | "en/Position">,
  rocks: Query.ViewOf<typeof Rocks>
): void => {
  const taken = new Set(xs(rocks));
  for (let x = 0; x <= 5; x++) {
    if (!taken.has(x)) {
      entities.spawn(Shrine, Position.of({ x, z: 0 }));
    }
  }
};

/**
 * Spawns two heroes, notes what the world and a query say of them at once,
 * then places rocks by the heroes and shrines by the rocks.
 */
const beginStage = (seen: unknown[]) =>
  Effect.gen(function* () {
    const entities = yield* Entities.spawns(Hero, Rock, Shrine, Position);
    const world = yield* World;
    const first = entities.spawn(Hero, Position.of({ x: 0, z: 0 }));
    entities.spawn(Hero, Position.of({ x: 3, z: 0 }));
    seen.push(world.get(first, Position), (yield* Query.View(Heroes)).count());
    placeRocks(entities, yield* Query.View(Heroes));
    placeShrines(entities, yield* Query.View(Rocks));
  });

/** Two rocks, one of them mossy, and a hero. */
const Quarry = Plugin.make("en/Quarry", {
  setup: Effect.gen(function* () {
    const entities = yield* Entities.spawns(Hero, Rock, Position, Mossy);
    entities.spawn(Rock, Position.of({ x: 1, z: 0 }), Mossy);
    entities.spawn(Rock, Position.of({ x: 2, z: 0 }));
    entities.spawn(Hero, Position.of({ x: 0, z: 0 }));
  }),
});

/** What a begun stage holds: the rocks' places, then the shrines'. */
const stageOf = (app: Pick<App.Any, "read">) =>
  Effect.gen(function* () {
    return [
      xs(yield* app.read(Query.View(Rocks))),
      xs(yield* app.read(Query.View(Shrines))),
    ];
  });

describe("Entities", () => {
  it.effect(
    "lets a plugin's setup spawn heroes, read them back, and place rocks and shrines by what it spawned",
    () =>
      Effect.gen(function* () {
        const seen: unknown[] = [];
        const app = yield* App.make(
          App.define({
            plugins: [Plugin.make("en/Stage", { setup: beginStage(seen) })],
          })
        ).pipe(Seed.withSeed(0));
        expect(seen).toEqual([{ x: 0, z: 0 }, 2]);
        expect(yield* stageOf(app)).toEqual([
          [1, 4],
          [0, 2, 3, 5],
        ]);
      })
  );

  it.effect("begins the same stage from a state's enter hook", () =>
    Effect.gen(function* () {
      const seen: unknown[] = [];
      const Level = State.define("en/Level", ["menu", "stage"]);
      const Start = Action.define("en/Start");
      const start = Action.handler(Start, function* () {
        (yield* State.Setter(Level)).set("stage");
      });
      const app = yield* App.make(
        App.define({
          systems: [
            State.onEnter(Level, "stage", "en/Begin", function* () {
              yield* beginStage(seen);
            }),
          ],
          handlers: [start],
        })
      ).pipe(Seed.withSeed(0));
      yield* app.tick(1);
      expect(seen).toEqual([]);
      yield* app.dispatch(Start);
      yield* app.tick(1);
      expect(seen).toEqual([{ x: 0, z: 0 }, 2]);
      expect(yield* stageOf(app)).toEqual([
        [1, 4],
        [0, 2, 3, 5],
      ]);
    })
  );

  it.effect(
    "applies what a loop queued on Commands at flush, so an index finds a boss's summons in the tick they are called",
    () =>
      Effect.gen(function* () {
        const Boss = Component.define("en/Boss", { calls: Field.u8 });
        const Summoned = Component.tag("en/Summoned");
        const Bosses = Query.all(Position, Boss).pipe(Query.writes(Boss));
        const Summons = Query.all(Position).pipe(Query.with(Summoned));
        const Crowd = Singleton.define(
          "en/Crowd",
          { near: Field.transient<Spatial.Index>(), found: Field.u32 },
          { near: undefined, found: 0 }
        );
        const game = (apply: boolean, placed: unknown[]) =>
          App.define({
            plugins: [
              Plugin.make("en/Lair", {
                setup: Effect.gen(function* () {
                  (yield* Entities.spawns(Boss, Position)).spawn(
                    Boss.of({ calls: 2 }),
                    Position.of({ x: 10, z: 0 })
                  );
                }),
              }),
            ],
            systems: [
              System.tick("en/Summon", function* () {
                const commands = yield* Commands.spawns(Summoned, Position);
                const entities = yield* Entities;
                const world = yield* World;
                const crowd = yield* Singleton.Write(Crowd);
                crowd.near ??= Spatial.make({ cell: 2 });
                const called: Spawned[] = [];
                (yield* Query.View(Bosses)).each((at, boss) => {
                  if (boss.calls > 0) {
                    boss.calls -= 1;
                    called.push(
                      commands.spawn(
                        Summoned,
                        Position.of({ x: at.x + 1, z: at.z })
                      )
                    );
                  }
                });
                for (const id of called) {
                  placed.push(world.placed(id));
                }
                if (apply) {
                  entities.flush();
                  for (const id of called) {
                    const summon = world.placed(id);
                    placed.push(summon && world.get(summon, Position));
                  }
                }
                Spatial.rebuild(
                  crowd.near,
                  yield* Query.View(Summons),
                  "x",
                  "z"
                );
                crowd.found = Spatial.within(crowd.near, 10, 0, 3, []);
              }),
            ],
          });
        const found = Effect.fnUntraced(function* (apply: boolean) {
          const placed: unknown[] = [];
          const app = yield* App.make(game(apply, placed)).pipe(
            Seed.withSeed(0)
          );
          const each: number[] = [];
          for (let tick = 0; tick < 4; tick++) {
            yield* app.tick(1);
            each.push((yield* app.read(Singleton.Read(Crowd))).found);
          }
          return { each, placed };
        });
        const applied = yield* found(true);
        expect(applied.each).toEqual([1, 2, 2, 2]);
        expect(applied.placed).toEqual([
          undefined,
          { x: 11, z: 0 },
          undefined,
          { x: 11, z: 0 },
        ]);
        const late = yield* found(false);
        expect(late.each).toEqual([0, 1, 2, 2]);
        expect(late.placed).toEqual([undefined, undefined]);
      })
  );

  describe("refuses a change inside a loop", () => {
    type Call = "spawn" | "add" | "remove" | "despawn" | "flush";
    const calls: readonly Call[] = [
      "spawn",
      "add",
      "remove",
      "despawn",
      "flush",
    ];
    const make = (
      entities: ChangingEntities<"en/Rock" | "en/Position" | "en/Mossy">,
      rock: Entity,
      call: Call
    ): void => {
      switch (call) {
        case "spawn": {
          entities.spawn(Rock, Position.of({ x: 9, z: 9 }));
          return;
        }
        case "add": {
          entities.add(rock, Mossy);
          return;
        }
        case "remove": {
          entities.remove(rock, Mossy);
          return;
        }
        case "despawn": {
          entities.despawn(rock);
          return;
        }
        case "flush": {
          entities.flush();
          return;
        }
        default: {
          const unknown: never = call;
          throw new Error(`No such call: ${String(unknown)}`);
        }
      }
    };
    for (const loop of ["each", "eachChunk"] as const) {
      for (const call of calls) {
        it.effect(
          `throws at ${call}() in ${loop}, naming it and Commands, and changes nothing`,
          () =>
            Effect.gen(function* () {
              const InLoop = System.tick("en/InLoop", function* () {
                const entities = yield* Entities.spawns(Rock, Position, Mossy);
                const rocks = yield* Query.View(Rocks);
                if (loop === "each") {
                  rocks.each((_at, rock) => {
                    make(entities, rock, call);
                  });
                } else {
                  rocks.eachChunk((start, _end, _at, ids) => {
                    make(entities, ids[start]!, call);
                  });
                }
              });
              const app = yield* App.make(
                App.define({ plugins: [Quarry], systems: [InLoop] })
              ).pipe(Seed.withSeed(0));
              const world = yield* app.read(World);
              const before = world.hash({ time: false });
              expect(yield* thrown(app.tick(1))).toThrow(
                new RegExp(
                  `^Entities\\.${call}\\(\\) was called while a loop of a query is running.*Commands`,
                  "u"
                )
              );
              expect(world.hash({ time: false })).toBe(before);
            })
        );
      }
    }
  });

  it.effect(
    "can't be required by an action's handler, and one forced past the types dies and leaves the game as it was",
    () =>
      Effect.gen(function* () {
        const Build = Action.define("en/Build");
        Action.handler(
          Build,
          // @ts-expect-error a handler queues on Commands
          function* () {
            (yield* Entities.spawns(Rock, Position)).spawn(
              Rock,
              Position.of({ x: 0, z: 0 })
            );
          }
        );
        Action.handler(
          Build,
          // @ts-expect-error
          function* () {
            (yield* Entities).despawn(
              (yield* Query.View(Rocks)).entities()[0]!
            );
          }
        );
        const forced = Action.handler(Build, function* () {
          (yield* Commands.spawns(Rock, Position)).spawn(
            Rock,
            Position.of({ x: 7, z: 0 })
          );
          const entities = Option.getOrThrow(
            yield* Effect.serviceOption(Entities)
          );
          entities.despawn((yield* Query.View(Rocks)).entities()[0]!);
        });
        const app = yield* App.make(
          App.define({ plugins: [Quarry], handlers: [forced] })
        ).pipe(Seed.withSeed(0));
        const world = yield* app.read(World);
        const before = world.hash();
        expect(yield* thrown(app.dispatch(Build))).toThrow(
          /^Entities\.despawn\(\) was called in an action's handler.*Commands/u
        );
        expect(world.hash()).toBe(before);
      })
  );

  it("can't be required where the game is only read: a frame or an input system, a plugin's layer, app.read", () => {
    System.frame(
      "en/Drawn",
      // @ts-expect-error a frame system changes nothing
      function* () {
        (yield* Entities).despawn((yield* Query.View(Rocks)).entities()[0]!);
      }
    );
    System.input(
      "en/Heard",
      // @ts-expect-error an input system changes nothing
      function* () {
        (yield* Entities).flush();
      }
    );
    Plugin.make("en/Layered", {
      // @ts-expect-error a layer is built again on a load; a setup changes the entities
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          (yield* Entities).flush();
        })
      ),
    });
    const read = (app: App.Any) =>
      // @ts-expect-error code outside the game changes it with an action
      app.read(Entities);
    expect(read).toBeTypeOf("function");
  });

  it("has a system that watches what Entities.spawns spawns listed after it", () => {
    const Spawner = System.tick("en/Spawner", function* () {
      (yield* Entities.spawns(Rock, Position)).spawn(
        Rock,
        Position.of({ x: 0, z: 0 })
      );
    });
    const Watcher = System.tick("en/Watcher", function* () {
      (yield* Query.View(NewRocks)).entities();
    });
    App.define({ systems: [Spawner, Watcher] });
    App.define(
      // @ts-expect-error a watcher listed ahead of what it watches
      { systems: [Watcher, Spawner] }
    );
    const said: System.Misordered<readonly [typeof Watcher, typeof Spawner]> =
      '"en/Watcher" watches "en/Rock" with Query.added, and "en/Spawner" spawns or adds it later in the tick, so "en/Watcher" would react a tick late. List "en/Watcher" after "en/Spawner", or place it in a later stage.';
    expect(said).toContain('"en/Spawner" spawns or adds it');
  });

  it.effect(
    "has a change query see a spawn once, in the system that spawned it and in a later one",
    () =>
      Effect.gen(function* () {
        const own: number[] = [];
        const later: number[] = [];
        const Place = System.tick("en/Place", function* () {
          const entities = yield* Entities.spawns(Rock, Position);
          if ((yield* Time).tick === 2) {
            entities.spawn(Rock, Position.of({ x: 1, z: 0 }));
          }
          own.push((yield* Query.View(NewRocks)).entities().length);
        });
        const Notice = System.tick("en/Notice", function* () {
          later.push((yield* Query.View(NewRocks)).entities().length);
        });
        const app = yield* App.make(
          App.define({ systems: [Place, Notice] })
        ).pipe(Seed.withSeed(0));
        for (let n = 0; n < 4; n++) {
          yield* app.tick(1);
        }
        expect(own).toEqual([0, 1, 0, 0]);
        expect(later).toEqual([0, 1, 0, 0]);
      })
  );

  it.effect(
    "retracts what single() and at() handed out before a change, and hands out accessors that work when asked again",
    () =>
      Effect.gen(function* () {
        const said: unknown[] = [];
        const read = (accessor: { readonly x: number }): unknown => {
          try {
            return accessor.x;
          } catch (error) {
            return (error as Error).message;
          }
        };
        const Shift = System.tick("en/Shift", function* () {
          const entities = yield* Entities.spawns(Rock, Position);
          const heroes = yield* Query.View(Heroes);
          const [single, hero] = heroes.single();
          const [at] = heroes.at(hero)!;
          entities.spawn(Rock, Position.of({ x: 5, z: 0 }));
          said.push(read(single), read(at));
          said.push(read(heroes.single()[0]), read(heroes.at(hero)![0]));
        });
        const app = yield* App.make(
          App.define({ plugins: [Quarry], systems: [Shift] })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        const retracted = expect.stringContaining(
          "before the world's entities last changed"
        );
        expect(said).toEqual([retracted, retracted, 0, 0]);
      })
  );

  it("spawns and adds only what Entities.spawns was given, and nothing with yield* Entities", () => {
    System.tick("en/Unasked", function* () {
      const entities = yield* Entities.spawns(Rock, Position);
      const rock = entities.spawn(Rock, Position.of({ x: 0, z: 0 }));
      // @ts-expect-error Entities.spawns was not given moss
      entities.spawn(Rock, Mossy);
      // @ts-expect-error
      entities.add(rock, Mossy);
      const bare = yield* Entities;
      // @ts-expect-error yield* Entities despawns and removes
      bare.spawn(Rock);
      // @ts-expect-error
      bare.add(rock, Mossy);
      bare.remove(rock, Mossy);
      bare.despawn(rock);
    });
    expectTypeOf<ChangingEntities<"en/Rock" | "en/Position">>().toExtend<
      ChangingEntities<"en/Rock">
    >();
    expectTypeOf<ChangingEntities<"en/Rock">>().not.toExtend<
      ChangingEntities<"en/Rock" | "en/Position">
    >();
  });

  it.effect(
    "despawns at once with what a relation takes with it, and says false of an entity that was gone",
    () =>
      Effect.gen(function* () {
        const HeldBy = Component.relation("en/HeldBy", {
          onTargetDespawn: "despawn",
        });
        const said: unknown[] = [];
        yield* App.make(
          App.define({
            plugins: [
              Plugin.make("en/Pack", {
                setup: Effect.gen(function* () {
                  const entities = yield* Entities.spawns(
                    Hero,
                    Rock,
                    Position,
                    HeldBy
                  );
                  const world = yield* World;
                  const hero = entities.spawn(
                    Hero,
                    Position.of({ x: 0, z: 0 })
                  );
                  const rock = entities.spawn(
                    Rock,
                    Position.of({ x: 0, z: 0 }),
                    HeldBy.of({ target: hero })
                  );
                  said.push(
                    entities.despawn(hero),
                    world.isAlive(rock),
                    (yield* Query.View(Rocks)).count(),
                    entities.despawn(hero),
                    entities.despawn(rock)
                  );
                }),
              }),
            ],
          })
        ).pipe(Seed.withSeed(0));
        expect(said).toEqual([true, false, 0, false, false]);
      })
  );

  it.effect(
    "says false of an add or a remove that changed nothing, and of an add whose target is gone",
    () =>
      Effect.gen(function* () {
        const HeldBy = Component.relation("en/Carried", {
          onTargetDespawn: "despawn",
        });
        const said: unknown[] = [];
        yield* App.make(
          App.define({
            plugins: [
              Plugin.make("en/Moss", {
                setup: Effect.gen(function* () {
                  const entities = yield* Entities.spawns(
                    Rock,
                    Mossy,
                    Position,
                    HeldBy
                  );
                  const world = yield* World;
                  const hand = entities.spawn(Position.of({ x: 0, z: 0 }));
                  const rock = entities.spawn(Rock);
                  const held = entities.spawn(Rock);
                  said.push(
                    entities.add(rock, Mossy),
                    entities.remove(rock, Mossy),
                    entities.remove(rock, Mossy),
                    entities.add(held, HeldBy.of({ target: hand })),
                    entities.despawn(rock),
                    entities.add(rock, Mossy),
                    entities.remove(rock, Rock)
                  );
                  entities.remove(held, HeldBy);
                  entities.despawn(hand);
                  said.push(
                    entities.add(held, HeldBy.of({ target: hand })),
                    world.isAlive(held)
                  );
                }),
              }),
            ],
          })
        ).pipe(Seed.withSeed(0));
        expect(said).toEqual([
          true,
          true,
          false,
          true,
          true,
          false,
          false,
          false,
          false,
        ]);
      })
  );

  it.effect(
    "has Commands say an entity is despawning that Entities gave a relation to one that goes",
    () =>
      Effect.gen(function* () {
        const HeldBy = Component.relation("en/Gripped", {
          onTargetDespawn: "despawn",
        });
        const said: unknown[] = [];
        const app = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("en/Grip", {
                setup: Effect.gen(function* () {
                  const entities = yield* Entities.spawns(Hero, Rock, HeldBy);
                  const commands = yield* Commands;
                  const hero = entities.spawn(Hero);
                  const loose = entities.spawn(Rock);
                  commands.despawn(hero);
                  said.push(commands.despawning(loose));
                  const held = entities.spawn(
                    Rock,
                    HeldBy.of({ target: hero })
                  );
                  entities.add(loose, HeldBy.of({ target: hero }));
                  said.push(
                    commands.despawning(held),
                    commands.despawning(loose)
                  );
                  entities.remove(loose, HeldBy);
                  said.push(commands.despawning(loose));
                }),
              }),
            ],
          })
        ).pipe(Seed.withSeed(0));
        expect(said).toEqual([false, true, true, false]);
        const world = yield* app.read(World);
        expect(world.entityCount).toBe(1);
      })
  );

  it.effect(
    "gives what it spawns a state's scope with State.scoping, read back at once and gone when the state is left",
    () =>
      Effect.gen(function* () {
        const Level = State.define("en/Floor", ["menu", "stage"]);
        const Zone = State.define("en/Zone", ["cave", "peak"]);
        const stage = State.scoped(Level, "stage");
        const cave = State.scoped(Zone, "cave");
        const Go = Action.define("en/Go");
        const go = Action.handler(Go, function* () {
          (yield* State.Setter(Level)).set("stage");
        });
        const Back = Action.define("en/Back");
        const back = Action.handler(Back, function* () {
          (yield* State.Setter(Level)).set("menu");
        });
        const seen: unknown[] = [];
        const Enter = State.onEnter(Level, "stage", "en/Enter", function* () {
          const entities = yield* Entities.spawns(Rock, Position).pipe(
            State.scoping(Level, "stage"),
            State.scoping(Zone, "cave")
          );
          expectTypeOf(entities).toEqualTypeOf<
            ChangingEntities<
              | "en/Rock"
              | "en/Position"
              | "en/Floor.Scoped.stage"
              | "en/Zone.Scoped.cave"
            >
          >();
          const world = yield* World;
          const rock = entities.spawn(Rock, Position.of({ x: 1, z: 0 }));
          entities.add(rock, Position.of({ x: 2, z: 0 }));
          seen.push(
            world.has(rock, stage),
            world.has(rock, cave),
            (yield* Query.View(Rocks)).count()
          );
        });
        const app = yield* App.make(
          App.define({ systems: [Enter], handlers: [go, back] })
        ).pipe(Seed.withSeed(0));
        const rocks = Effect.gen(function* () {
          return (yield* app.read(Query.View(Rocks))).count();
        });
        yield* app.dispatch(Go);
        yield* app.tick(1);
        expect(seen).toEqual([true, true, 1]);
        expect(yield* rocks).toBe(1);
        yield* app.dispatch(Back);
        yield* app.tick(1);
        expect(yield* rocks).toBe(0);
      })
  );

  it("names the scope State.scoping gives in the system's requirements, so a watcher of it is listed after", () => {
    const Level = State.define("en/Storey", ["menu", "stage"]);
    const stage = State.scoped(Level, "stage");
    const Spawn = System.tick("en/Spawn", function* () {
      (yield* Entities.spawns(Rock).pipe(State.scoping(Level, "stage"))).spawn(
        Rock
      );
    });
    const Late = System.tick("en/Late", function* () {
      (yield* Query.View(Query.all().pipe(Query.added(stage)))).count();
    });
    App.define(
      // @ts-expect-error the watcher would see the scoped rock a tick late
      { systems: [Late, Spawn] }
    );
    expect(App.define({ systems: [Spawn, Late] }).systems).toHaveLength(2);
  });

  describe("in a game that spawns, despawns and applies its commands every tick", () => {
    const Grove = Singleton.define(
      "en/Grove",
      { rocks: Field.u32 },
      {
        rocks: 0,
      }
    );
    /**
     * A rock a tick, mossy one time in two. A loop queues the far rocks to go
     * and moss on the near ones, and the count is read once they are applied.
     * The oldest rock goes once there are more than five.
     */
    const Tend = System.tick("en/Tend", function* () {
      const random = yield* Random;
      const entities = yield* Entities.spawns(Rock, Position, Mossy);
      const commands = yield* Commands.spawns(Mossy);
      const rock = entities.spawn(
        Rock,
        Position.of({ x: random.int(0, 9), z: random.int(0, 9) })
      );
      if (random.chance(0.5)) {
        entities.add(rock, Mossy);
      }
      const rocks = yield* Query.View(Rocks);
      rocks.each((at, each) => {
        if (at.x > 7) {
          commands.despawn(each);
        } else if (at.z < 2) {
          commands.add(each, Mossy);
        }
      });
      entities.flush();
      const left = rocks.entities();
      if (left.length > 5) {
        entities.remove(left[0]!, Mossy);
        entities.despawn(left[0]!);
      }
      (yield* Singleton.Write(Grove)).rocks = rocks.count();
    });
    const Tended = App.define({ systems: [Tend] });
    const hashOf = (app: Pick<App.Any, "read">) =>
      Effect.map(app.read(World), (world) => world.hash());

    it.effect(
      "hashes the same as its twin, replays, and goes on the same after a rewind and a load",
      () =>
        Effect.gen(function* () {
          const one = yield* App.make(Tended).pipe(Seed.withSeed(5));
          const twin = yield* App.make(Tended).pipe(Seed.withSeed(5));
          const hashes: number[] = [];
          for (let i = 0; i < 20; i++) {
            yield* one.tick(1);
            yield* twin.tick(1);
            hashes.push(yield* hashOf(one));
            expect(yield* hashOf(twin)).toBe(hashes[i]);
          }
          expect(new Set(hashes).size).toBe(20);
          expect(
            (yield* one.read(Singleton.Read(Grove))).rocks
          ).toBeGreaterThan(0);

          const replayed = yield* Replay.verify(
            yield* Replay.record(one),
            Tended,
            {
              hashEvery: 1,
            }
          );
          expect(yield* hashOf(replayed)).toBe(hashes[19]);

          const again = yield* App.make(Tended).pipe(Seed.withSeed(5));
          for (let i = 0; i < 10; i++) {
            yield* again.tick(1);
          }
          const moment = yield* Timeline.capture(again);
          const save = yield* Save.make(again);
          for (let i = 0; i < 10; i++) {
            yield* again.tick(1);
          }
          expect(yield* hashOf(again)).toBe(hashes[19]);
          yield* Timeline.rewind(again, moment);
          for (let i = 0; i < 10; i++) {
            yield* again.tick(1);
          }
          expect(yield* hashOf(again)).toBe(hashes[19]);

          const loaded = yield* App.make(Tended, {
            save: yield* Save.decode(Save.encode(save)),
          }).pipe(Seed.withSeed(0));
          for (let i = 0; i < 10; i++) {
            yield* loaded.tick(1);
          }
          expect(yield* hashOf(loaded)).toBe(hashes[19]);
        })
    );
  });
});
