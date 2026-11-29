import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Context, Data, Effect, Exit, Layer, Schema } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  EntityId,
  Event,
  Field,
  Frame,
  Plugin,
  Query,
  Resource,
  Save,
  System,
  Time,
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";
import { thrown } from "./checks.ts";

const Position = Component.define("pl/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Velocity = Component.define("pl/Velocity", {
  x: Field.f32,
  y: Field.f32,
});
const Health = Component.define("pl/Health", { hp: Field.i32 });

const Bumped = Event.define("pl/Bumped", Schema.Struct({ entity: EntityId }));

/** Builds an app, hands it to `use`, then closes it. */
const withApp = <
  A extends { readonly close: Effect.Effect<void> },
  E,
  T,
  E2 = never,
>(
  make: Effect.Effect<A, E>,
  use: (app: A) => Effect.Effect<T, E2>
) => Effect.acquireUseRelease(make, use, (app) => app.close);

// --- a "physics" plugin: a resource, two systems, some setup -------------------

const Bounds = Resource.make<{
  readonly width: number;
  readonly clamp: (x: number) => number;
}>("pl/Bounds", { width: 100, clamp: (x) => Math.min(x, 100) });

const Movement = System.tick("Movement", function* () {
  const moving = yield* Query.View(
    Query.all(Position, Velocity).pipe(Query.writes(Position))
  );
  const { delta } = yield* Time;
  moving.each((pos, vel) => {
    pos.x += vel.x * delta;
  });
});

const Walls = System.tick("Walls", function* () {
  const { clamp, width } = yield* Bounds;
  const bumped = yield* Event.Emitter(Bumped);
  const moving = yield* Query.View(
    Query.all(Position, Velocity).pipe(Query.writes(Position, Velocity))
  );
  moving.each((pos, vel, entity) => {
    if (pos.x > width) {
      pos.x = clamp(pos.x);
      vel.x = -vel.x;
      bumped.emit({ entity });
    }
  });
});

const Physics = Plugin.make("Physics", {
  systems: [Movement, Walls],
  // Written inline, with a function inside, on purpose: this shape is what
  // tripped up type inference in an earlier design.
  layer: Resource.layer(Bounds, { width: 10, clamp: (x) => Math.min(x, 10) }),
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(Position, Velocity);
    commands.spawn(Position.of({ x: 9, y: 0 }), Velocity.of({ x: 2, y: 0 }));
  }),
});

// --- a "combat" plugin that depends on physics ---------------------------------

class Fragile extends Data.TaggedError("Fragile")<{
  readonly entity: Entity;
}> {}
class NothingToHeal extends Schema.TaggedError<NothingToHeal>()(
  "NothingToHeal",
  {}
) {}

const Heal = Action.define("Heal", {
  payload: Schema.Struct({ amount: Schema.Number }),
  error: NothingToHeal,
});

const heal = Action.handler(Heal, function* ({ amount }) {
  const wounded = yield* Query.View(
    Query.all(Health).pipe(Query.writes(Health))
  );
  if (wounded.count() === 0) {
    return yield* NothingToHeal.make({});
  }
  let total = 0;
  wounded.each((health) => {
    health.hp += amount;
    total += health.hp;
  });
  return total;
});

const BumpDamage = System.tick("BumpDamage", function* () {
  const world = yield* World.writes(Health);
  for (const { entity } of (yield* Event.Reader(Bumped)).read()) {
    const health = world.get(entity, Health);
    if (health === undefined) {
      continue;
    }
    if (health.hp <= 1) {
      return yield* new Fragile({ entity });
    }
    world.set(entity, Health, { hp: health.hp - 1 });
  }
});

const Combat = Plugin.make("Combat", {
  plugins: [Physics],
  systems: [BumpDamage],
  handlers: [heal],
});

/** Gives everything that has a position some health. */
const Wound = Action.define("pl/Wound", {
  payload: Schema.Struct({ hp: Schema.Int }),
});
const wound = Action.handler(Wound, function* ({ hp }) {
  const commands = yield* Commands.spawns(Health);
  for (const entity of (yield* Query.View(Query.all(Position))).entities()) {
    commands.add(entity, Health.of({ hp }));
  }
});

const Rigging = Plugin.define("pl/Rigging");
const Rope = Rigging.component("pl/Rope", { length: Field.f32 });
const RiggingLive = Rigging.make({});

const Crew = Plugin.define("pl/Crew", { plugins: [RiggingLive] });
const Sailor = Crew.component("pl/Sailor", { skill: Field.i32 });
const CrewLive = Crew.make({});

const Navy = Plugin.define("pl/Navy", { plugins: [CrewLive] });

const Cannon = Plugin.define("pl/Cannon");
const Shot = Cannon.component("pl/Shot", { mass: Field.f32 });
const CannonLive = Cannon.make({});

type Unlisted<Id extends string> = {
  readonly "This system, handler or setup spawns or adds a component that a plugin outside its definition keeps. Add the plugin named here to the plugins that Plugin.define is given.": Id;
};

describe("plugins", () => {
  it("are refused when one is typed any, as one whose import failed is, and the error says so where it is", () => {
    // What a failed import leaves: a value the compiler knows nothing of.
    const lost = JSON.parse("{}");
    void (() =>
      App.define({
        // @ts-expect-error a plugin typed any: said of the list, not of an order
        plugins: [Combat, lost],
      }));
    void (() =>
      Plugin.make("pl/Lost", {
        // @ts-expect-error the same of the plugins a plugin depends on
        plugins: [lost],
      }));
    expectTypeOf<
      keyof Plugin.Typed<[typeof Combat, typeof lost]>
    >().toEqualTypeOf<"A plugin of this list is typed any, as a plugin whose import failed is, so the compiler can check nothing of it: fix its import, or give it its type">();
    expectTypeOf<Plugin.Typed<[typeof Combat]>>().toEqualTypeOf<unknown>();
  });

  it("keep their types under a key no game can name, and beside what a game adds to one", () => {
    expectTypeOf<Exclude<keyof typeof Combat, symbol>>().toEqualTypeOf<
      "name" | "systems" | "handlers" | "layer" | "setup" | "plugins"
    >();
    type Described = typeof Combat & { readonly about: string };
    expectTypeOf<Plugin.HandlerOf<Described>>().toEqualTypeOf<typeof heal>();
    expectTypeOf<Plugin.ProvidedOf<Described>>().toEqualTypeOf<
      Plugin.ProvidedOf<typeof Combat>
    >();
    expectTypeOf<Plugin.ProvidedOf<Described>>().not.toBeNever();
  });

  it("are needed by a component that requires one a plugin keeps, bare or with a value, at any depth", () => {
    const DriftDef = Component.define("pl/Drift", { x: Field.f32 });
    const Drift: Plugin.KeptBy<typeof DriftDef, "pl/Drifting"> = DriftDef;
    const Raft = Component.tag("pl/Raft", { requires: [Drift] });
    const Barge = Component.tag("pl/Barge", {
      requires: [Drift.of({ x: 1 })],
    });
    const Fleet = Component.tag("pl/Fleet", { requires: [Barge] });
    type Keepers<T> = Extract<Effect.Services<T>, Plugin.Installed<string>>;
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Raft]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Drifting">>();
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Barge]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Drifting">>();
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Fleet]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Drifting">>();
    const Launch = System.tick("pl/Launch", function* () {
      (yield* Commands.spawns(Fleet)).spawn(Fleet);
    });
    const made = App.make(App.define({ systems: [Launch] }));
    expectTypeOf<Effect.Services<typeof made>>().toEqualTypeOf<
      Plugin.Installed<"pl/Drifting">
    >();
    const Drifting = Plugin.make("pl/Drifting", {});
    expectTypeOf(
      App.make(App.define({ plugins: [Drifting], systems: [Launch] }))
    ).toExtend<Effect.Effect<unknown, never>>();
  });

  it("are needed by a component their definition defines, and by one that requires it, bare or with a value, at any depth", () => {
    const Sailing = Plugin.define("pl/Sailing");
    const Sail = Sailing.component("pl/Sail", { area: Field.f32 });
    const Mast = Component.tag("pl/Mast", { requires: [Sail] });
    const Rigged = Component.tag("pl/Rigged", {
      requires: [Sail.of({ area: 2 })],
    });
    const Ship = Component.tag("pl/Ship", { requires: [Rigged] });
    type Keepers<T> = Extract<Effect.Services<T>, Plugin.Installed<string>>;
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Sail]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Sailing">>();
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Mast]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Sailing">>();
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Rigged]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Sailing">>();
    expectTypeOf<
      Keepers<ReturnType<typeof Commands.spawns<[typeof Ship]>>>
    >().toEqualTypeOf<Plugin.Installed<"pl/Sailing">>();
    const Launch = System.tick("pl/LaunchShip", function* () {
      (yield* Commands.spawns(Ship)).spawn(Ship);
    });
    const made = App.make(App.define({ systems: [Launch] }));
    expectTypeOf<Effect.Services<typeof made>>().toEqualTypeOf<
      Plugin.Installed<"pl/Sailing">
    >();
    expectTypeOf(
      App.make(App.define({ plugins: [Sailing.make({})], systems: [Launch] }))
    ).toExtend<Effect.Effect<unknown, never>>();
  });

  it("are all needed by a component their definition defines that requires one another plugin keeps", () => {
    const Rowing = Plugin.define("pl/Rowing");
    const Oar = Rowing.component("pl/Oar", { reach: Field.f32 });
    const Ballast = Plugin.define("pl/Ballast");
    const Keel = Ballast.component(
      "pl/Keel",
      { depth: Field.f32 },
      { requires: [Oar] }
    );
    expectTypeOf<
      Extract<
        Effect.Services<ReturnType<typeof Commands.spawns<[typeof Keel]>>>,
        Plugin.Installed<string>
      >
    >().toEqualTypeOf<
      Plugin.Installed<"pl/Rowing"> | Plugin.Installed<"pl/Ballast">
    >();
  });

  it("are made by a definition as Plugin.make makes them of the same name and options", () => {
    class Harbour extends Context.Service<
      Harbour,
      { readonly width: number }
    >()("pl/Harbour") {}
    class Tide extends Context.Service<Tide, { readonly height: number }>()(
      "pl/Tide"
    ) {}
    class Flooded extends Data.TaggedError("Flooded")<{}> {}
    const harbour = Layer.effect(
      Harbour,
      Effect.gen(function* () {
        const { width } = yield* Bounds;
        const { height } = yield* Tide;
        if (height > width) {
          return yield* new Flooded();
        }
        return { width };
      })
    );
    const launch = Effect.gen(function* () {
      (yield* Commands.spawns(Health)).spawn(Health.of({ hp: 1 }));
    });
    const Shipyard = Plugin.define("pl/Shipyard", { plugins: [Physics] });
    const defined = Shipyard.make({
      systems: [BumpDamage],
      handlers: [heal],
      layer: harbour,
      setup: launch,
    });
    const made = Plugin.make("pl/Shipyard", {
      plugins: [Physics],
      systems: [BumpDamage],
      handlers: [heal],
      layer: harbour,
      setup: launch,
    });
    expectTypeOf(defined).toEqualTypeOf(made);
    expectTypeOf<Plugin.ErrorOf<typeof defined>>().toEqualTypeOf<Flooded>();
    expectTypeOf<Plugin.LayerNeedsOf<typeof defined>>().toEqualTypeOf<Tide>();
    expect(defined).toEqual(made);
    expect(Shipyard.name).toBe("pl/Shipyard");
    expectTypeOf(Shipyard.plugins).toEqualTypeOf<readonly [typeof Physics]>();
    expect(Shipyard.plugins).toEqual([Physics]);
  });

  it("are refused by a definition's make where Plugin.make refuses them", () => {
    const Hull = Component.tag("pl/Hull");
    const NewHulls = Query.all().pipe(Query.added(Hull));
    const Build = System.tick("pl/Build", function* () {
      (yield* Commands.spawns(Hull)).spawn(Hull);
    });
    const Inspect = System.tick("pl/Inspect", function* () {
      (yield* Query.View(NewHulls)).entities();
    });
    class Audio extends Context.Service<
      Audio,
      { readonly play: (sound: string) => void }
    >()("pl/DockAudio") {}
    const Dock = Plugin.define("pl/Dock");
    expect(Dock.make({ systems: [Build, Inspect] }).systems).toEqual([
      Build,
      Inspect,
    ]);
    Dock.make(
      // @ts-expect-error a watcher of what is added, listed ahead of what spawns it
      { systems: [Inspect, Build] }
    );
    Plugin.make(
      "pl/Dock",
      // @ts-expect-error the same of Plugin.make
      { systems: [Inspect, Build] }
    );
    const Pier = Plugin.define("pl/Pier", { plugins: [Physics] });
    expect(Pier.make({ systems: [Build] }).plugins).toEqual([Physics]);
    Pier.make(
      // @ts-expect-error a system named as one of a dependency's, which the definition lists
      { systems: [Movement] }
    );
    Dock.make({
      // @ts-expect-error a definition's make takes no plugins: the definition has them
      plugins: [Physics],
    });
    Dock.make({
      // @ts-expect-error a layer spawns nothing; a setup does
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          (yield* Commands.spawns(Hull)).spawn(Hull);
        })
      ),
    });
    Dock.make({
      // @ts-expect-error a setup runs as the tick does
      setup: Effect.gen(function* () {
        (yield* Audio).play("horn");
      }),
    });
  });

  it("are defined by a name the compiler reads, and by no name typed string or dependency typed any", () => {
    const named: string = "pl/Anything";
    // @ts-expect-error a plugin named by a string would mark no component
    Plugin.define(named);
    expectTypeOf<
      Parameters<typeof Plugin.define<string>>[0]
    >().toEqualTypeOf<'A plugin\'s name is a literal, "physics/Physics"'>();
    const lost = JSON.parse("{}");
    void (() =>
      Plugin.define("pl/Lost", {
        // @ts-expect-error a plugin typed any, as Plugin.Typed says
        plugins: [lost],
      }));
  });

  it.effect(
    "run their systems when a definition makes them, and their components are saved and loaded",
    () =>
      Effect.gen(function* () {
        const Voyage = Plugin.define("pl/Voyage");
        const Sail = Voyage.component("pl/Canvas", { area: Field.f32 });
        const Billow = System.tick("pl/Billow", function* () {
          (yield* Query.View(Query.all(Sail).pipe(Query.writes(Sail)))).each(
            (sail) => {
              sail.area += 1;
            }
          );
        });
        const VoyageLive = Voyage.make({
          systems: [Billow],
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Sail)).spawn(Sail.of({ area: 2 }));
          }),
        });
        const game = App.define({ plugins: [VoyageLive] });
        const areas = Effect.gen(function* () {
          const found: number[] = [];
          (yield* Query.View(Query.all(Sail))).each((sail) => {
            found.push(sail.area);
          });
          return found;
        });
        const save = yield* withApp(App.make(game), (app) =>
          Effect.gen(function* () {
            expect(app.plugins).toEqual(["pl/Voyage"]);
            yield* app.tick(1);
            expect(yield* app.read(areas)).toEqual([3]);
            return yield* Effect.exit(Save.make(app));
          })
        );
        assert(Exit.isSuccess(save));
        yield* withApp(App.make(game, { save: save.value }), (app) =>
          Effect.gen(function* () {
            expect(yield* app.read(areas)).toEqual([3]);
          })
        );
      })
  );

  it("are checked by their definition, whose systems spawn and add only what the plugin and those it depends on keep, at any depth", () => {
    Crew.tick("pl/Hire", function* () {
      (yield* Commands.spawns(Sailor)).spawn(Sailor.of({ skill: 1 }));
    });
    Crew.tick("pl/Coil", function* () {
      (yield* Commands.spawns(Rope)).spawn(Rope.of({ length: 2 }));
    });
    Navy.tick("pl/Muster", function* () {
      (yield* Commands.spawns(Rope, Sailor)).spawn(
        Rope.of({ length: 2 }),
        Sailor.of({ skill: 1 })
      );
    });
    Navy.tick(
      "pl/Fire",
      // @ts-expect-error a component that a plugin outside the definition keeps
      function* () {
        (yield* Commands.spawns(Shot)).spawn(Shot.of({ mass: 1 }));
      }
    );
    expectTypeOf<
      Parameters<
        typeof Navy.tick<
          "pl/Fire",
          Effect.Effect<void, never, Plugin.Installed<"pl/Cannon">>
        >
      >[1]
    >().toEqualTypeOf<Unlisted<"pl/Cannon">>();
    Navy.tick(
      "pl/Watch",
      // @ts-expect-error a tick reads no frame, as System.tick refuses
      function* () {
        yield* Frame;
      }
    );
  });

  it("are checked by their definition, whose handlers spawn and add only what the plugin and those it depends on keep, as Action.handler makes them", () => {
    const Hire = Action.define("pl/Hire", {
      payload: Schema.Struct({ skill: Schema.Int }),
    });
    const hire = function* ({ skill }: { readonly skill: number }) {
      const commands = yield* Commands.spawns(Sailor);
      commands.spawn(Sailor.of({ skill }));
      return skill;
    };
    expectTypeOf(Crew.handler(Hire, hire)).toEqualTypeOf(
      Action.handler(Hire, hire)
    );
    Crew.handler(Hire, function* () {
      (yield* Commands.spawns(Rope)).spawn(Rope.of({ length: 2 }));
    });
    Navy.handler(Hire, function* ({ skill }) {
      (yield* Commands.spawns(Rope, Sailor)).spawn(
        Rope.of({ length: 2 }),
        Sailor.of({ skill })
      );
    });
    Navy.handler(
      Hire,
      // @ts-expect-error a component that a plugin outside the definition keeps
      function* () {
        (yield* Commands.spawns(Shot)).spawn(Shot.of({ mass: 1 }));
      }
    );
    class Mutiny extends Data.TaggedError("Mutiny")<{}> {}
    Navy.handler(
      Hire,
      // @ts-expect-error an error the action's schema doesn't declare, as Action.handler refuses
      function* () {
        return yield* new Mutiny();
      }
    );
  });

  it("are checked by their definition, whose setup spawns and adds only what the plugin and those it depends on keep", () => {
    const NavyLive = Navy.make({
      setup: Effect.gen(function* () {
        (yield* Commands.spawns(Rope, Sailor)).spawn(
          Rope.of({ length: 2 }),
          Sailor.of({ skill: 1 })
        );
      }),
    });
    expectTypeOf(App.make(App.define({ plugins: [NavyLive] }))).toExtend<
      Effect.Effect<unknown, never>
    >();
    Navy.make({
      // @ts-expect-error a component that a plugin outside the definition keeps
      setup: Effect.gen(function* () {
        (yield* Commands.spawns(Shot)).spawn(Shot.of({ mass: 1 }));
      }),
    });
  });

  it("are not checked by their definition where a system it didn't make is listed, and the game requires the plugin that system spawns for", () => {
    const Fire = System.tick("pl/Fire", function* () {
      (yield* Commands.spawns(Shot)).spawn(Shot.of({ mass: 1 }));
    });
    const NavyLive = Navy.make({ systems: [Fire] });
    const made = App.make(App.define({ plugins: [NavyLive] }));
    expectTypeOf<Effect.Services<typeof made>>().toEqualTypeOf<
      Plugin.Installed<"pl/Cannon">
    >();
    expectTypeOf(
      App.make(App.define({ plugins: [CannonLive, NavyLive] }))
    ).toExtend<Effect.Effect<unknown, never>>();
  });

  it.effect(
    "run the systems and handlers their definition makes, which are those System.tick and Action.handler make",
    () =>
      Effect.gen(function* () {
        const Tides = Plugin.define("pl/Tides");
        const Water = Tides.component("pl/Water", { level: Field.f32 });
        const rise = function* () {
          (yield* Query.View(Query.all(Water).pipe(Query.writes(Water)))).each(
            (water) => {
              water.level += 1;
            }
          );
        };
        const Rise = Tides.tick("pl/Rise", rise);
        expectTypeOf(Rise).toEqualTypeOf(System.tick("pl/Rise", rise));
        const Pour = Action.define("pl/Pour", {
          payload: Schema.Struct({ level: Schema.Number }),
        });
        const pour = Tides.handler(Pour, function* ({ level }) {
          (yield* Commands.spawns(Water)).spawn(Water.of({ level }));
        });
        const game = App.define({
          plugins: [Tides.make({ systems: [Rise], handlers: [pour] })],
        });
        const levels = Effect.gen(function* () {
          const found: number[] = [];
          (yield* Query.View(Query.all(Water))).each((water) => {
            found.push(water.level);
          });
          return found;
        });
        yield* withApp(App.make(game), (app) =>
          Effect.gen(function* () {
            yield* app.dispatch(Pour, { level: 2 });
            yield* app.tick(1);
            expect(yield* app.read(levels)).toEqual([3]);
          })
        );
      })
  );

  it.effect(
    "bundle systems, handlers, resources and setup into one value",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(
          App.define({ plugins: [Combat], handlers: [wound] })
        );
        expect(app.plugins).toEqual(["Physics", "Combat"]);
        expect(app.systemOrder).toEqual(["Movement", "Walls", "BumpDamage"]);
        // Physics' setup spawned the ball.
        const world = yield* app.read(World);
        expect(world.entityCount).toBe(1);
        const [ball] = (yield* app.read(
          Query.View(Query.all(Position))
        )).entities();
        expect(yield* Effect.exit(app.dispatch(Wound, { hp: 3 }))).toEqual(
          Exit.void
        );

        yield* app.tick(1); // 9 -> 11, bounces off the wall at 10, loses 1 hp
        expect(world.get(ball!, Position)!.x).toBe(10);
        expect(world.get(ball!, Health)).toEqual({ hp: 2 });

        // The handler came with the plugin, and dispatch is typed from it.
        const healed: Exit.Exit<number, NothingToHeal | Action.InvalidPayload> =
          yield* Effect.exit(
            app.dispatch(Heal, {
              amount: 5,
            })
          );
        expect(healed).toEqual(Exit.succeed(7));

        // So is the tick's failure type.
        const exit: Exit.Exit<void, Fragile> = yield* Effect.exit(app.tick(1));
        expect(Exit.isSuccess(exit)).toBe(true);
      })
  );

  it.effect(
    "can be combined with systems and handlers the app defines itself",
    () =>
      Effect.gen(function* () {
        const Ping = Action.define("Ping");
        const ping = Action.handler(Ping, function* () {
          return "pong";
        });
        const seen: number[] = [];
        const Watch = System.tick("Watch", function* () {
          seen.push((yield* Event.Reader(Bumped)).read().length);
        });
        const app = yield* App.make(
          App.define({
            plugins: [Physics],
            systems: [Watch],
            handlers: [ping],
          })
        );
        yield* app.tick(1);
        expect(seen).toEqual([1]);
        expect(yield* Effect.exit(app.dispatch(Ping))).toEqual(
          Exit.succeed("pong")
        );
        // @ts-expect-error Heal belongs to Combat, which this app did not install
        expect(yield* thrown(app.dispatch(Heal, { amount: 1 }))).toThrow(
          /No handler/
        );
        yield* app.close;
      })
  );

  it.effect(
    "install a shared dependency once, before everything that needs it",
    () =>
      Effect.gen(function* () {
        let built = 0;
        let released = 0;
        const order: string[] = [];
        class Clock extends Context.Service<Clock, { readonly id: number }>()(
          "pl/Clock"
        ) {}
        const Core = Plugin.make("Core", {
          systems: [
            System.frame("CoreSystem", function* () {
              order.push("frame:Core");
            }),
          ],
          layer: Layer.effect(
            Clock,
            Effect.acquireRelease(
              Effect.sync(() => ({ id: ++built })),
              () => Effect.sync(() => void released++)
            )
          ),
          setup: Effect.sync(() => void order.push("setup:Core")),
        });
        const own = <const Name extends string>(name: Name) => ({
          systems: [
            System.frame(`${name}System`, function* () {
              order.push(`frame:${name}:${(yield* Clock).id}`);
            }),
          ] as const,
          setup: Effect.sync(() => void order.push(`setup:${name}`)),
        });
        const Left = Plugin.make("Left", { plugins: [Core], ...own("Left") });
        const Right = Plugin.make("Right", {
          plugins: [Core],
          ...own("Right"),
        });
        const Top = Plugin.make("Top", {
          plugins: [Left, Right],
          ...own("Top"),
        });

        const app = yield* App.make(App.define({ plugins: [Top, Core] }));
        expect(app.plugins).toEqual(["Core", "Left", "Right", "Top"]);
        expect(built).toBe(1);
        expect(order).toEqual([
          "setup:Core",
          "setup:Left",
          "setup:Right",
          "setup:Top",
        ]);
        order.length = 0;
        yield* app.tick(1);
        yield* app.frame();
        expect(order).toEqual([
          "frame:Core",
          "frame:Left:1",
          "frame:Right:1",
          "frame:Top:1",
        ]);
        expect(released).toBe(0);
        yield* app.close;
        // The plugin's resource is released with the app.
        expect(released).toBe(1);
      })
  );

  it.effect(
    "let a plugin's layer use its dependencies and read the built-in services while it builds",
    () =>
      Effect.gen(function* () {
        // Bounds is 100 unless Physics, which Arena lists, overrides it.
        class Arena extends Context.Service<
          Arena,
          { readonly width: number; readonly entities: number }
        >()("pl/Arena") {}
        const ArenaPlugin = Plugin.make("Arena", {
          plugins: [Physics],
          layer: Layer.effect(
            Arena,
            Effect.gen(function* () {
              const { width } = yield* Bounds; // as the Physics plugin sets it
              const world = yield* World; // built in
              return { width, entities: world.entityCount };
            })
          ),
          setup: Effect.gen(function* () {
            const { width } = yield* Bounds;
            const commands = yield* Commands.spawns(Position);
            commands.spawn(Position.of({ x: width, y: 0 }));
          }),
        });
        const seen: string[] = [];
        const Look = System.frame("Look", function* () {
          const arena = yield* Arena;
          const walls = yield* Query.View(
            Query.all(Position).pipe(Query.without(Velocity))
          );
          walls.each((wall) => {
            seen.push(
              `wall ${wall.x} of ${arena.width}, ${arena.entities} built`
            );
          });
        });
        const app = yield* App.make(
          App.define({ plugins: [ArenaPlugin], systems: [Look] })
        );
        yield* app.tick(1);
        yield* app.frame();
        expect(seen).toEqual(["wall 10 of 10, 0 built"]);
        yield* app.close;
      })
  );

  it.effect(
    "refuse a layer that changes the game, since loading a save builds it again",
    () =>
      Effect.gen(function* () {
        class Arena extends Context.Service<
          Arena,
          { readonly width: number }
        >()("pl/SpawningArena") {}
        Plugin.make("pl/SpawningArena", {
          // @ts-expect-error a layer spawns nothing; a setup does
          layer: Layer.effect(
            Arena,
            Effect.gen(function* () {
              const commands = yield* Commands.spawns(Position);
              commands.spawn(Position.of({ x: 10, y: 0 }));
              return { width: 10 };
            })
          ),
        });
        Plugin.make("pl/WritingArena", {
          // @ts-expect-error a layer writes no component
          layer: Layer.effectDiscard(
            Effect.gen(function* () {
              const all = yield* Query.View(
                Query.all(Position).pipe(Query.writes(Position))
              );
              all.each((position) => {
                position.x = 0;
              });
            })
          ),
        });

        const Walls = Plugin.make("pl/Walls", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(Position);
            commands.spawn(Position.of({ x: 10, y: 0 }));
          }),
        });
        const game = App.define({ plugins: [Walls] });
        const entities = Effect.map(
          Effect.service(World),
          (w) => w.entityCount
        );
        const app = yield* App.make(game);
        yield* app.tick(1);
        expect(yield* app.read(entities)).toBe(1);
        const save = yield* Effect.exit(Save.make(app));
        yield* app.close;
        assert(Exit.isSuccess(save));
        {
          const app = yield* App.make(game, { save: save.value });
          expect(yield* app.read(entities)).toBe(1);
          yield* app.close;
        }
      })
  );

  it.effect("leave unmet needs as ordinary Effect requirements", () =>
    Effect.gen(function* () {
      class Audio extends Context.Service<
        Audio,
        { readonly play: (sound: string) => void }
      >()("pl/Audio") {}
      const played: string[] = [];
      const Sfx = Plugin.make("Sfx", {
        plugins: [Physics],
        systems: [
          System.frame("BumpSound", function* () {
            const audio = yield* Audio;
            for (const _ of (yield* Event.Reader(Bumped)).read()) {
              audio.play("boing");
            }
          }),
        ],
      });
      const provided = App.make(App.define({ plugins: [Sfx] })).pipe(
        Effect.provideService(Audio, {
          play: (sound) => void played.push(sound),
        })
      );
      const app = yield* provided;
      yield* app.tick(1);
      yield* app.frame();
      yield* app.close;
      expect(played).toEqual(["boing"]);

      expect(
        yield* thrown(
          withApp(
            // @ts-expect-error nothing provides Audio
            App.make(App.define({ plugins: [Sfx] })),
            (app) =>
              Effect.gen(function* () {
                yield* app.tick(1);
                yield* app.frame();
              })
          )
        )
      ).toThrow(/Service not found: .*Audio/);
    })
  );

  it.effect("require a layer's dependencies to be declared", () =>
    Effect.gen(function* () {
      class Units extends Context.Service<Units, { readonly scale: number }>()(
        "pl/Units"
      ) {}
      const Metric = Plugin.make("Metric", {
        layer: Layer.succeed(Units, { scale: 10 }),
      });
      class Speed extends Context.Service<Speed, { readonly limit: number }>()(
        "pl/Speed"
      ) {}
      const speedFromUnits = Layer.effect(
        Speed,
        Effect.map(Effect.service(Units), ({ scale }) => ({ limit: scale * 2 }))
      );
      const limits: number[] = [];
      const ReadSpeed = System.frame("ReadSpeed", function* () {
        limits.push((yield* Speed).limit);
      });

      const Declared = Plugin.make("Declared", {
        plugins: [Metric],
        layer: speedFromUnits,
        systems: [ReadSpeed],
      });
      const app = yield* App.make(App.define({ plugins: [Declared] }));
      yield* app.frame();
      yield* app.close;
      expect(limits).toEqual([20]);

      // Installing Metric alongside is not enough: the layer is built from
      // what the plugin itself declares, so the missing service stays a
      // requirement and the app does not compile until something provides it.
      const Undeclared = Plugin.make("Undeclared", {
        layer: speedFromUnits,
        systems: [ReadSpeed],
      });
      expect(
        yield* thrown(
          withApp(
            // @ts-expect-error Units is needed by Undeclared's layer and not declared
            App.make(App.define({ plugins: [Undeclared, Metric] })),
            (app) => app.frame()
          )
        )
      ).toThrow(/Service not found: .*Units/);
      {
        const app = yield* App.make(App.define({ plugins: [Undeclared] })).pipe(
          Effect.provideService(Units, { scale: 3 })
        );
        yield* app.frame();
        yield* app.close;
      }
      expect(limits).toEqual([20, 6]);
    })
  );

  it.effect(
    "refuse a service of the game's own in the tick, and take it in the frame",
    () =>
      Effect.gen(function* () {
        class Audio extends Context.Service<
          Audio,
          { readonly play: (sound: string) => void }
        >()("pl/Audio") {}
        System.tick(
          "pl/TickAudio",
          // @ts-expect-error what a service keeps is no part of the world
          function* () {
            (yield* Audio).play("boing");
          }
        );
        const Ping = Action.define("pl/Ping");
        Action.handler(
          Ping,
          // @ts-expect-error a handler runs as the tick does
          function* () {
            (yield* Audio).play("boing");
          }
        );
        Plugin.make("pl/LoudSetup", {
          // @ts-expect-error a setup runs as the tick does
          setup: Effect.gen(function* () {
            (yield* Audio).play("boing");
          }),
        });
        const Play = System.frame("pl/FrameAudio", function* () {
          (yield* Audio).play("boing");
        });
        const needs: Effect.Effect<App.App, never, Audio> = App.make(
          App.define({ systems: [Play] })
        );
        const played: string[] = [];
        const app = yield* needs.pipe(
          Effect.provideService(Audio, {
            play: (sound) => void played.push(sound),
          })
        );
        yield* app.frame();
        yield* app.close;
        expect(played).toEqual(["boing"]);
      })
  );

  it.effect(
    "have what a setup spawned in the world when the next plugin's setup runs",
    () =>
      Effect.gen(function* () {
        let seen = -1;
        const First = Plugin.make("pl/First", {
          setup: Effect.gen(function* () {
            (yield* Commands.spawns(Health)).spawn(Health.of({ hp: 1 }));
          }),
        });
        const Second = Plugin.make("pl/Second", {
          plugins: [First],
          setup: Effect.gen(function* () {
            seen = (yield* Query.View(Query.all(Health))).entities().length;
          }),
        });
        yield* withApp(App.make(App.define({ plugins: [Second] })), () =>
          Effect.gen(function* () {
            expect(seen).toBe(1);
          })
        );
      })
  );

  it.effect(
    "fail the app with a typed error when a layer or a setup fails",
    () =>
      Effect.gen(function* () {
        class NoSaveFile extends Data.TaggedError("NoSaveFile")<{
          readonly path: string;
        }> {}
        class BadConfig extends Data.TaggedError("BadConfig")<{}> {}
        const Loader = Plugin.make("Loader", {
          setup: Effect.fail(new NoSaveFile({ path: "slot1" })),
        });
        const Config = Plugin.make("Config", {
          layer: Layer.effectDiscard(Effect.fail(new BadConfig())),
        });

        const make: Effect.Effect<unknown, NoSaveFile | BadConfig> = App.make(
          App.define({ plugins: [Loader, Config] })
        );
        expect(yield* Effect.exit(make)).toEqual(Exit.fail(new BadConfig()));
        expect(
          yield* Effect.exit(App.make(App.define({ plugins: [Loader] })))
        ).toEqual(Exit.fail(new NoSaveFile({ path: "slot1" })));

        const Slow = Plugin.make("Slow", {
          setup: Effect.sleep("1 second"),
        });
        const exit = yield* Effect.exit(
          App.make(App.define({ plugins: [Slow] }))
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(String(exit)).toMatch(
          /setup of plugin \\?"Slow\\?" did not finish synchronously/
        );
      })
  );

  it.effect(
    "take no scripts: what runs across ticks keeps its place in the world, and a system moves it",
    () =>
      Effect.gen(function* () {
        // @ts-expect-error a plugin has no scripts
        void Plugin.make("Scripted", { scripts: [] });
        const app = yield* App.make(App.define({}));
        expect("spawnScript" in app).toBe(false);
      })
  );

  it.effect("reject clashing names", () =>
    Effect.gen(function* () {
      const one = Plugin.make("Twin", {});
      const two = Plugin.make("Twin", {});
      expect(
        yield* thrown(
          App.make(
            App.define(
              // @ts-expect-error two plugins named Twin
              { plugins: [one, two] }
            )
          )
        )
      ).toThrow(/both named "Twin"/);
      const again = App.define(
        // @ts-expect-error the same plugin twice in one list, installed once
        { plugins: [one, one] }
      );
      const app = yield* App.make(again);
      expect(app.plugins).toEqual(["Twin"]);
      yield* app.close;

      const clash = Plugin.make("Clash", { systems: [Movement] });
      App.define(
        // @ts-expect-error duplicate system name
        { plugins: [Physics, clash] }
      );
      const healAgain = Plugin.make("HealAgain", { handlers: [heal] });
      App.define(
        // @ts-expect-error duplicate handler
        { plugins: [Combat, healAgain] }
      );
    })
  );
});
