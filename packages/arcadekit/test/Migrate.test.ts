import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Schema } from "effect";

import {
  entityGeneration,
  entityIndex,
  entityOf,
  idOf,
  renamedComponent,
} from "../src/Ecs/component.ts";
import {
  CommandBuffer,
  World as EcsWorld,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type { JsonValue, Spawned } from "../src/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Event,
  Field,
  Migrate,
  Plugin,
  Query,
  Save,
  Singleton,
  State,
  System,
  Transform3d,
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";
import {
  renameAction,
  renameComponent,
  renameField,
} from "../src/MigrateRename.ts";
import { into, storesOf } from "../src/SaveWorld.ts";
import { placedIn } from "./placed.ts";

const unwrap = <A, E>(exit: Exit.Exit<A, E>): A => {
  if (Exit.isFailure(exit)) {
    throw Cause.squash(exit.cause);
  }
  return exit.value;
};
const refusal = <E>(exit: Exit.Exit<unknown, E>): E => {
  if (!Exit.isFailure(exit)) {
    throw new Error("expected a refusal");
  }
  return Option.getOrThrow(Cause.findErrorOption(exit.cause));
};

// --- version 0 of a game ----------------------------------------------------------

const Hp0 = Component.define("mg/Hp", { points: Field.i32 });
const Pos0 = Component.define("mg/Pos", { x: Field.f32, y: Field.f32 });
const Name0 = Component.define("mg/Name", { value: Field.json<string>("") });
const Old0 = Component.tag("mg/Old");
const Buff0 = Component.define(
  "mg/Buff",
  { power: Field.u8, note: Field.json<string>("") },
  { storage: "sparse" }
);
const Heal0 = Action.define("mg/Heal", {
  payload: Schema.Struct({ amount: Schema.Int }),
});
const heal0 = Action.handler(Heal0, function* ({ amount }) {
  (yield* Query.View(Query.all(Hp0).pipe(Query.writes(Hp0)))).each((hp) => {
    hp.points += amount;
  });
});
const Game0 = Plugin.make("mg/Game", {
  handlers: [heal0],
});

/** Plays a little of version 0 and saves it, with an action waiting. */
const savedByVersion0 = Effect.fnUntraced(function* () {
  const spawned: Spawned[] = [];
  const Units0 = Plugin.make("mg/Units", {
    setup: Effect.gen(function* () {
      const commands = yield* Commands.spawns(Hp0, Pos0, Name0, Old0, Buff0);
      for (let n = 0; n < 9; n++) {
        const entity = commands.spawn(
          Hp0.of({ points: 10 * n }),
          Pos0.of({ x: n, y: -n }),
          Name0.of({ value: `unit ${n}` })
        );
        if (n % 2 === 0) {
          commands.add(entity, Old0);
        }
        if (n % 3 === 0) {
          commands.add(entity, Buff0.of({ power: n, note: `buff ${n}` }));
        }
        spawned.push(entity);
      }
      for (const entity of spawned.splice(4, 1)) {
        commands.despawn(entity);
      }
    }),
  });
  const app = yield* App.make(App.define({ plugins: [Game0, Units0] }));
  const world = yield* app.read(World);
  yield* app.tick(1);
  yield* app.enqueue(Heal0, { amount: 3 });
  const entities = spawned.map((id) => placedIn(world, id));
  return { save: unwrap(yield* Effect.exit(Save.make(app))), entities };
});

// --- version 2 of the same game -----------------------------------------------------

const Health2 = Component.define("mg/Health", {
  armor: Field.i32,
  points: Field.f32,
});
const Pos2 = Component.define("mg/Pos", { px: Field.f32 });
const Name2 = Component.define("mg/Name", { value: Field.json<string>("") });
const Buff2 = Component.define(
  "mg/Buff",
  {
    power: Field.u16,
    note: Field.json<string>(""),
    fresh: Field.transient<object>(),
  },
  { storage: "sparse" }
);
const Mend2 = Action.define("mg/Mend", {
  payload: Schema.Struct({ by: Schema.Int }),
});
const mend2 = Action.handler(Mend2, function* ({ by }) {
  (yield* Query.View(Query.all(Health2).pipe(Query.writes(Health2)))).each(
    (health) => {
      health.points += by;
    }
  );
});
const Recruit2 = Action.define("mg/Recruit");
const recruit2 = Action.handler(Recruit2, function* () {
  return (yield* Commands.spawns(Health2)).spawn(
    Health2.of({ armor: 0, points: 1 })
  );
});
const Game2 = Plugin.make("mg/Game", {
  handlers: [mend2, recruit2],
});

// The steps rename with the load's own renames: a name `Migrate.was` gives is
// the program's, and a load would rename "mg/Hp" before each step this file
// runs on a save of version 0.
const migrations: Migrate.Migration[] = [
  Migrate.step(0, (save) => {
    renameComponent(save.world, "mg/Hp", Health2.name);
    // Ahead of points, where Health puts it.
    save.addField(Health2, "armor", 5);
    renameField(save.world, Pos2.name, "x", "px");
  }),
  Migrate.step(1, (save) => {
    save.mapField(Health2, "points", (hp: number) => hp / 4);
    save.removeField(Pos2, "y");
    save.removeComponent("mg/Old");
    save.mapField(Buff2, "power", (power: number) => power * 100);
    save.addField(Buff2, "fresh", undefined);
    // The action that was waiting has another name and payload now.
    renameAction(save.world, "mg/Heal", Mend2.name);
    save.mapPayloads(Mend2, (payload) => ({
      by: (payload as { amount: number }).amount,
    }));
  }),
];
const Version2 = App.define({ plugins: [Game2], version: 2, migrations });

// --- a gauge, and the builds of it that each add a field of a kind -------------------

const Gauge = Component.define("mg/Gauge", { level: Field.u8 });
const GaugeF32 = Component.define("mg/Gauge", {
  level: Field.u8,
  z: Field.f32,
});
const GaugeI32 = Component.define("mg/Gauge", {
  level: Field.u8,
  z: Field.i32,
});
const GaugeU32 = Component.define("mg/Gauge", {
  level: Field.u8,
  z: Field.u32,
});
const GaugeU8 = Component.define("mg/Gauge", { level: Field.u8, z: Field.u8 });
const GaugeBool = Component.define("mg/Gauge", {
  level: Field.u8,
  z: Field.bool,
});

// --- what a save holds beside its components, in version 0 and in version 1 ----------

const Hit0 = Event.define("mv/Hit", Schema.Struct({ damage: Schema.Int }));
const Move0 = Action.define("mv/Move", {
  payload: Schema.Struct({ dx: Schema.Int }),
});
const Phase0 = State.define("mv/Phase", ["menu", "play", "over"]);
const Spark = Component.define("mv/Spark", { n: Field.u8 });
const Sparks = Query.all(Spark);
/** Emitted by the last system, and read by the first: it waits for a tick. */
const Hitting0 = System.tick("mv/Hits", function* () {
  (yield* Event.Emitter(Hit0)).emit({ damage: 2 });
});
const Version0Moves = App.define({
  plugins: [
    Plugin.make("mv/Game", {
      setup: Effect.gen(function* () {
        const play = State.scoped(Phase0, "play");
        const commands = yield* Commands.spawns(Spark, play);
        commands.spawn(Spark.of({ n: 1 }), play);
        commands.spawn(Spark.of({ n: 2 }), play);
        (yield* State.Setter(Phase0)).set("play");
      }),
      systems: [Hitting0],
      handlers: [Action.handler(Move0, function* () {})],
    }),
  ],
});

const Struck = Event.define("mv/Struck", Schema.Struct({ damage: Schema.Int }));
const Step1 = Action.define("mv/Step", {
  payload: Schema.Struct({ dx: Schema.Int, run: Schema.Boolean }),
});
const Phase1 = State.define("mv/Phase", ["menu", "playing", "over"]);
const End1 = Action.define("mv/End");

// --- the same, in a version 0 whose event, action and state version 1 renames
// with `Migrate.was` ----------------------------------------------------------------

const Shot0 = Event.define("mr/Shot", Schema.Struct({ damage: Schema.Int }));
const Walk0 = Action.define("mr/Walk", {
  payload: Schema.Struct({ dx: Schema.Int }),
});
const Mode0 = State.define("mr/Mode", ["menu", "play", "over"]);
const Ember = Component.define("mr/Ember", { n: Field.u8 });
const Embers = Query.all(Ember);
/** A save of version 0 after a tick: the shot waiting, the walk queued, and the embers scoped to "play". */
const savedByRenamed0 = Effect.fnUntraced(function* () {
  const app = yield* App.make(
    App.define({
      plugins: [
        Plugin.make("mr/Game", {
          setup: Effect.gen(function* () {
            const play = State.scoped(Mode0, "play");
            const commands = yield* Commands.spawns(Ember, play);
            commands.spawn(Ember.of({ n: 1 }), play);
            commands.spawn(Ember.of({ n: 2 }), play);
            (yield* State.Setter(Mode0)).set("play");
          }),
          systems: [
            System.tick("mr/Shoots", function* () {
              (yield* Event.Emitter(Shot0)).emit({ damage: 2 });
            }),
          ],
          handlers: [Action.handler(Walk0, function* () {})],
        }),
      ],
    })
  );
  yield* app.tick(1);
  yield* app.enqueue(Walk0, { dx: 3 });
  return unwrap(yield* Effect.exit(Save.make(app)));
});

const Struck1 = Event.define(
  "mr/Struck",
  Schema.Struct({ damage: Schema.Int, crit: Schema.Boolean })
).pipe(Migrate.was("mr/Shot"));
const Stride1 = Action.define("mr/Stride", {
  payload: Schema.Struct({ dx: Schema.Int, run: Schema.Boolean }),
}).pipe(Migrate.was("mr/Walk"));
const Stage1 = State.define("mr/Stage", ["menu", "playing", "over"]).pipe(
  Migrate.was("mr/Mode")
);
const Over1 = Action.define("mr/Over");

describe("a snapshot read without the program's components", () => {
  it.effect(
    "describes its own components, and writes back to the same bytes",
    () =>
      Effect.gen(function* () {
        const { save } = yield* savedByVersion0();
        const contents = readSnapshot(save.world);
        expect(contents.components).toEqual([
          // The game's time, which the world holds as a singleton.
          {
            name: "arcadekit/Time",
            storage: "singleton",
            fields: [
              { name: "tick", kind: "f64" },
              { name: "elapsed", kind: "f64" },
              { name: "delta", kind: "f64" },
            ],
          },
          {
            name: "mg/Buff",
            storage: "sparse",
            fields: [
              { name: "power", kind: "u8" },
              { name: "note", kind: "json" },
            ],
          },
          {
            name: "mg/Hp",
            storage: "table",
            fields: [{ name: "points", kind: "i32" }],
          },
          {
            name: "mg/Name",
            storage: "table",
            fields: [{ name: "value", kind: "json" }],
          },
          { name: "mg/Old", storage: "table", fields: [] },
          {
            name: "mg/Pos",
            storage: "table",
            fields: [
              { name: "x", kind: "f32" },
              { name: "y", kind: "f32" },
            ],
          },
        ]);
        // Two tables: units without the tag, then units with it.
        expect(contents.tables.map((table) => table.components)).toEqual([
          ["mg/Hp", "mg/Name", "mg/Pos"],
          ["mg/Hp", "mg/Name", "mg/Old", "mg/Pos"],
        ]);
        expect(
          Array.from(contents.tables[1]!.columns["mg/Hp"]!.points!)
        ).toEqual([0, 20, 80, 60]);
        expect(contents.tables[1]!.columns["mg/Name"]!.value).toEqual([
          "unit 0",
          "unit 2",
          "unit 8",
          "unit 6",
        ]);
        expect(contents.sparse).toHaveLength(1);
        expect(Array.from(contents.sparse[0]!.members)).toEqual([0, 3, 6]);
        expect(contents.freed).toEqual([4]);
        expect(contents.generations).toHaveLength(9);
        expect(writeSnapshot(contents)).toEqual(save.world);
      })
  );

  it("writes back the bytes of any world it read", () => {
    const kinds = {
      single: Field.f32,
      double: Field.f64,
      signed: Field.i32,
      unsigned: Field.u32,
      short: Field.u16,
      byte: Field.u8,
      flag: Field.bool,
      other: Field.entity,
      data: Field.json<JsonValue>(null),
      when: Field.ref<Date>(
        {
          encode: (date) => date.getTime(),
          decode: (data) => new Date(data as number),
        },
        new Date(0)
      ),
      handle: Field.transient<object>(),
    };
    const Wide = Component.define("mg/Wide", kinds);
    const Thin = Component.define("mg/Thin", kinds, { storage: "sparse" });
    const Tag = Component.tag("mg/Tag");
    const row = (n: number) => ({
      single: n / 3,
      double: n / 7,
      signed: -n,
      unsigned: 4_000_000_000 - n,
      short: 65_000 - n,
      byte: n % 256,
      flag: n % 3 === 0,
      other: entityOf(n),
      data: [n, { n }, `text ${n}`, null, undefined, 5n][n % 6],
      when: new Date(n * 1000),
      handle: { n },
    });
    const dice = new EcsWorld({ seed: 5 }).random;
    for (let round = 0; round < 20; round++) {
      const world = new EcsWorld({ seed: round });
      const commands = new CommandBuffer(world);
      const alive: Entity[] = [];
      for (let step = 0; step < 60; step++) {
        const choice = dice.int(0, 5);
        if (choice <= 2 || alive.length === 0) {
          const entity = commands.spawn(Wide.of(row(step)));
          commands.apply();
          if (dice.int(0, 1) === 1) {
            world.add(entity, Thin.of(row(step + 7)));
          }
          if (dice.int(0, 2) === 1) {
            world.add(entity, Tag);
          }
          alive.push(entity);
        } else if (choice === 3) {
          world.despawn(alive.splice(dice.int(0, alive.length - 1), 1)[0]!);
        } else {
          world.random.next();
        }
      }
      const bytes = world.snapshot();
      expect(writeSnapshot(readSnapshot(bytes))).toEqual(bytes);
    }
  });
});

describe("a component, a relation, a tag or a singleton piped to Migrate.was", () => {
  it("is the definition it was given, of its type, with each name it had", () => {
    const ShipThen = Component.define("mw/Ship", { shield: Field.f64 });
    const Ship = ShipThen.pipe(Migrate.was("mw/Vessel"));
    const ChildOf = Component.relation("mw/ChildOf", {
      onTargetDespawn: "despawn",
    }).pipe(Migrate.was("mw/Parent"));
    const Stunned = Component.tag("mw/Stunned").pipe(
      Migrate.was("mw/Dazed"),
      Migrate.was("mw/Dizzy")
    );
    const Level = Singleton.define(
      "mw/Level",
      { floor: Field.u8 },
      { floor: 0 }
    ).pipe(Migrate.was("mw/Stage", "mw/Storey"));
    expect(Ship).toBe(ShipThen);
    expect(Ship.was).toEqual(["mw/Vessel"]);
    expect(ChildOf.was).toEqual(["mw/Parent"]);
    expect(Stunned.was).toEqual(["mw/Dazed", "mw/Dizzy"]);
    expect(Level.component.was).toEqual(["mw/Stage", "mw/Storey"]);
    expect(Level).toBeInstanceOf(Singleton.Singleton);
    expect(Component.tag("mw/Calm").was).toEqual([]);
    expectTypeOf(Ship).toEqualTypeOf<typeof ShipThen>();
    expectTypeOf(Level).toEqualTypeOf<
      Singleton.Singleton<{ floor: typeof Field.u8 }>
    >();
  });

  it("is held by a query made before it was piped, with the names it had", () => {
    const Hull = Component.define("mw/Hull", { hp: Field.u8 });
    const Hulls = Query.all(Hull);
    Hull.pipe(Migrate.was("mw/Shell"));
    expect(Hulls.terms[0]).toBe(Hull);
    expect(Hulls.terms[0].was).toEqual(["mw/Shell"]);
  });

  it("is refused by a world that meets it beside a component of a name it gives, or beside another that gives one of its names", () => {
    const Hulk = Component.define("mw/Hulk", { x: Field.f32 });
    const Frigate = Component.define("mw/Frigate", { x: Field.f32 }).pipe(
      Migrate.was("mw/Hulk")
    );
    for (const [first, second] of [
      [Hulk, Frigate],
      [Frigate, Hulk],
    ] as const) {
      const world = new EcsWorld();
      world.spawn(first);
      expect(() => world.spawn(second)).toThrow(
        'Migrate.was says "mw/Frigate" was "mw/Hulk", another component\'s name now: a save\'s "mw/Hulk" is that component.'
      );
    }
    const Barge = Singleton.define("mw/Barge", { x: Field.f32 }, { x: 0 }).pipe(
      Migrate.was("mw/Hulk")
    );
    const world = new EcsWorld();
    world.spawn(Frigate);
    expect(() => world.singleton(Barge)).toThrow(
      'Migrate.was says both "mw/Frigate" and "mw/Barge" were "mw/Hulk": a save\'s "mw/Hulk" loads as one component.'
    );
    expect(new EcsWorld().singleton(Barge).x).toBe(0);
  });

  it("throws for the name the component has now", () => {
    const Raft = Component.define("mw/Raft", { x: Field.f32 });
    expect(() => Raft.pipe(Migrate.was("mw/Float", "mw/Raft"))).toThrow(
      'Migrate.was says "mw/Raft" was "mw/Raft", its name now.'
    );
    expect(Raft.was).toEqual([]);
  });
});

describe("an event, an action or a state piped to Migrate.was", () => {
  it("is the definition it was given, of its type, with each name it had", () => {
    const StruckThen = Event.define(
      "mw/Struck",
      Schema.Struct({ damage: Schema.Int })
    );
    const Struck = StruckThen.pipe(Migrate.was("mw/Hit"));
    const WalkThen = Action.define("mw/Walk", {
      payload: Schema.Struct({ dx: Schema.Int }),
    });
    const Walk = WalkThen.pipe(
      Migrate.was("mw/Move"),
      Migrate.was("mw/Step", "mw/Stride")
    );
    const ModeThen = State.define("mw/Mode", ["menu", "play"]);
    const Mode = ModeThen.pipe(Migrate.was("mw/Phase"));
    expect(Struck).toBe(StruckThen);
    expect(Struck.was).toEqual(["mw/Hit"]);
    expect(Walk).toBe(WalkThen);
    expect(Walk.was).toEqual(["mw/Move", "mw/Step", "mw/Stride"]);
    // No save holds its refusals: they are read in the tick they are made.
    expect(Walk.rejected.was).toEqual([]);
    expect(Mode).toBe(ModeThen);
    expect(Mode.was).toEqual(["mw/Phase"]);
    // Its component holds the names, for a world to refuse another of one
    // of them, and the load renames it as a state, not as a component.
    expect(Mode.component.was).toEqual(["mw/Phase"]);
    expect(renamedComponent("mw/Phase")).toBeUndefined();
    expect(Event.define("mw/Calm").was).toEqual([]);
    expect(Action.define("mw/Rest").was).toEqual([]);
    expect(State.define("mw/Mood", ["calm"]).was).toEqual([]);
    expectTypeOf(Struck).toEqualTypeOf<typeof StruckThen>();
    expectTypeOf(Walk).toEqualTypeOf<typeof WalkThen>();
    expectTypeOf(Mode).toEqualTypeOf<State.State<"menu" | "play", "mw/Mode">>();
  });

  it("throws for the name each has now", () => {
    const Bang = Event.define("mw/Bang");
    const Jump = Action.define("mw/Jump");
    const Tide = State.define("mw/Tide", ["high", "low"]);
    expect(() => Bang.pipe(Migrate.was("mw/Boom", "mw/Bang"))).toThrow(
      'Migrate.was says "mw/Bang" was "mw/Bang", its name now.'
    );
    expect(() => Jump.pipe(Migrate.was("mw/Jump"))).toThrow(
      'Migrate.was says "mw/Jump" was "mw/Jump", its name now.'
    );
    expect(() => Tide.pipe(Migrate.was("mw/Tide"))).toThrow(
      'Migrate.was says "mw/Tide" was "mw/Tide", its name now.'
    );
    expect([Bang.was, Jump.was, Tide.was]).toEqual([[], [], []]);
  });

  it.effect(
    "is refused by an app that meets it beside an event of a name it gives, or beside another that gives one of its names",
    () =>
      Effect.gen(function* () {
        const Gong = Event.define("mw/Gong");
        const Chime = Event.define("mw/Chime").pipe(Migrate.was("mw/Gong"));
        const Knell = Event.define("mw/Knell").pipe(Migrate.was("mw/Gong"));
        const failed = (first: Event.Event<void>, second: Event.Event<void>) =>
          Effect.gen(function* () {
            const app = yield* App.make(
              App.define({
                systems: [
                  System.tick("mw/Ring", function* () {
                    (yield* Event.Emitter(first)).emit();
                    (yield* Event.Emitter(second)).emit();
                  }),
                ],
              })
            );
            const exit = yield* Effect.exit(app.tick(1));
            assert(Exit.isFailure(exit));
            return String(Cause.squash(exit.cause));
          });
        for (const [first, second] of [
          [Gong, Chime],
          [Chime, Gong],
        ] as const) {
          expect(yield* failed(first, second)).toContain(
            'Migrate.was says "mw/Chime" was "mw/Gong", another event\'s name now: a save\'s "mw/Gong" is that event.'
          );
        }
        expect(yield* failed(Chime, Knell)).toContain(
          'Migrate.was says both "mw/Chime" and "mw/Knell" were "mw/Gong": a save\'s "mw/Gong" loads as one event.'
        );
      })
  );

  it.effect(
    "is refused by an app that handles it beside an action of a name it gives, or beside another that gives one of its names",
    () =>
      Effect.gen(function* () {
        const Push = Action.define("mw/Push");
        const Shove = Action.define("mw/Shove").pipe(Migrate.was("mw/Push"));
        const Nudge = Action.define("mw/Nudge").pipe(Migrate.was("mw/Push"));
        const failed = (
          first: Action.Action<string, void>,
          second: Action.Action<string, void>
        ) =>
          Effect.gen(function* () {
            const exit = yield* Effect.exit(
              App.make(
                App.define({
                  handlers: [
                    Action.handler(first, function* () {}),
                    Action.handler(second, function* () {}),
                  ],
                })
              )
            );
            assert(Exit.isFailure(exit));
            return String(Cause.squash(exit.cause));
          });
        for (const [first, second] of [
          [Push, Shove],
          [Shove, Push],
        ] as const) {
          expect(yield* failed(first, second)).toContain(
            'Migrate.was says "mw/Shove" was "mw/Push", another action\'s name now: a save\'s "mw/Push" is that action.'
          );
        }
        expect(yield* failed(Shove, Nudge)).toContain(
          'Migrate.was says both "mw/Shove" and "mw/Nudge" were "mw/Push": a save\'s "mw/Push" loads as one action.'
        );
      })
  );

  it.effect(
    "is refused by a world that holds it beside a state or a singleton of a name it gives, or beside another that gives one of its names",
    () =>
      Effect.gen(function* () {
        const Season = State.define("mw/Season", ["warm", "cold"]);
        const Weather = State.define("mw/Weather", ["warm", "cold"]).pipe(
          Migrate.was("mw/Season")
        );
        const Climate = State.define("mw/Climate", ["warm", "cold"]).pipe(
          Migrate.was("mw/Season")
        );
        const Tide = Singleton.define("mw/Tide", { at: Field.i32 }, { at: 0 });
        const Surf = State.define("mw/Surf", ["low", "high"]).pipe(
          Migrate.was("mw/Tide")
        );
        const failed = (
          first: Effect.Effect<unknown, never, World>,
          second: Effect.Effect<unknown, never, World>
        ) =>
          Effect.gen(function* () {
            const app = yield* App.make(App.define({}));
            yield* app.read(first);
            const exit = yield* Effect.exit(app.read(second));
            assert(Exit.isFailure(exit));
            return String(Cause.squash(exit.cause));
          });
        for (const [first, second] of [
          [Season, Weather],
          [Weather, Season],
        ] as const) {
          expect(
            yield* failed(State.Reader(first), State.Reader(second))
          ).toContain(
            'Migrate.was says "mw/Weather" was "mw/Season", another component\'s name now: a save\'s "mw/Season" is that component.'
          );
        }
        expect(
          yield* failed(State.Reader(Weather), State.Reader(Climate))
        ).toContain(
          'Migrate.was says both "mw/Weather" and "mw/Climate" were "mw/Season": a save\'s "mw/Season" loads as one component.'
        );
        // A singleton that is no state: a load would give the state its data.
        for (const [first, second] of [
          [Singleton.Read(Tide), State.Reader(Surf)],
          [State.Reader(Surf), Singleton.Read(Tide)],
        ] as const) {
          expect(yield* failed(first, second)).toContain(
            'Migrate.was says "mw/Surf" was "mw/Tide", another component\'s name now: a save\'s "mw/Tide" is that component.'
          );
        }
      })
  );
});

describe("a plugin piped to Migrate.was", () => {
  it("is the plugin it was given, of its type, with each name it had", () => {
    const Moor = Action.define("mw/Moor", {
      payload: Schema.Struct({ berth: Schema.Int }),
    });
    const Ebb = System.tick("mw/Ebb", function* () {});
    const DockThen = Plugin.make("mw/Dock", {
      systems: [Ebb],
      handlers: [Action.handler(Moor, function* () {})],
      version: 3,
      migrations: [],
    });
    const Dock = DockThen.pipe(
      Migrate.was("mw/Bay"),
      Migrate.was("mw/Pier", "mw/Berth")
    );
    expect(Dock).toBe(DockThen);
    expect(Dock.was).toEqual(["mw/Bay", "mw/Pier", "mw/Berth"]);
    expect(Plugin.make("mw/Quay", {}).was).toEqual([]);
    expectTypeOf(Dock).toEqualTypeOf<typeof DockThen>();
  });

  it("throws for the name it has now", () => {
    const Quay = Plugin.make("mw/Quay", {});
    expect(() => Quay.pipe(Migrate.was("mw/Wharf", "mw/Quay"))).toThrow(
      'Migrate.was says "mw/Quay" was "mw/Quay", its name now.'
    );
    expect(Quay.was).toEqual([]);
  });

  it("is refused where a game is defined beside a plugin of a name it gives, or beside another that gives one of its names, a dependency among them", () => {
    const Bay = Plugin.make("mw/Bay", {});
    const Dock = Plugin.make("mw/Dock", {}).pipe(Migrate.was("mw/Bay"));
    const Jetty = Plugin.make("mw/Jetty", {}).pipe(Migrate.was("mw/Bay"));
    const Port = Plugin.make("mw/Port", { plugins: [Bay] });
    for (const define of [
      () => App.define({ plugins: [Bay, Dock] }),
      () => App.define({ plugins: [Dock, Bay] }),
      () => App.define({ plugins: [Port, Dock] }),
    ]) {
      expect(define).toThrow(
        'Migrate.was says "mw/Dock" was "mw/Bay", another plugin\'s name now: a save\'s "mw/Bay" is that plugin.'
      );
    }
    expect(() => App.define({ plugins: [Dock, Jetty] })).toThrow(
      'Migrate.was says both "mw/Dock" and "mw/Jetty" were "mw/Bay": a save\'s "mw/Bay" loads as one plugin.'
    );
  });
});

describe("a save from another version of the game", () => {
  it.effect("records the version of the game that wrote it", () =>
    Effect.gen(function* () {
      expect((yield* savedByVersion0()).save.version).toBe(0);
      const app = yield* App.make(App.define({ version: 7 }));
      const save = unwrap(yield* Effect.exit(Save.make(app)));
      expect(save.version).toBe(7);
      expect(unwrap(Save.decode(Save.encode(save))).version).toBe(7);
      // Refused where the game is defined, before any app is made of it.
      for (const bad of [-1, 1.5, Number.NaN]) {
        expect(() => App.define({ version: bad })).toThrow(
          /A game's version must be a whole number from 0 up/
        );
        expect(() => Plugin.make("mg/Bad", { version: bad })).toThrow(
          /The plugin "mg\/Bad"'s version must be a whole number from 0 up/
        );
      }
    })
  );

  it.effect(
    "is migrated, one version at a time, and loads into the game as it is now",
    () =>
      Effect.gen(function* () {
        const { entities, save } = yield* savedByVersion0();
        const app = yield* App.make(Version2, { save });
        const world = yield* app.read(World);
        expect(world.entityCount).toBe(8);
        for (const entity of entities) {
          const n = world.get(entity, Name2)!.value.slice("unit ".length);
          // Hp became Health: points a quarter of what they were, as a float,
          // behind an armor of 5 that every unit was given.
          expect(world.get(entity, Health2)).toEqual({
            armor: 5,
            points: (10 * Number(n)) / 4,
          });
          // Pos kept x under its new name and lost y.
          expect(world.get(entity, Pos2)).toEqual({ px: Number(n) });
        }
        // The sparse component kept its members, with power a hundredfold.
        const buffed = entities.filter((entity) => world.has(entity, Buff2));
        expect(buffed.map((entity) => world.get(entity, Buff2))).toEqual([
          { power: 0, note: "buff 0", fresh: undefined },
          { power: 300, note: "buff 3", fresh: undefined },
          { power: 600, note: "buff 6", fresh: undefined },
        ]);
        const known = readSnapshot(
          unwrap(yield* Effect.exit(Save.make(app))).world
        ).components.map(({ name }) => name);
        expect(known).toContain("mg/Health");
        expect(known).not.toContain("mg/Old");
        expect(known).not.toContain("mg/Hp");

        // The ids are the ones the old game handed out, and dead ones stay dead.
        expect(
          (yield* app.read(Query.View(Query.all(Health2))))
            .entities()
            .toSorted((a, b) => idOf(a) - idOf(b))
        ).toEqual(entities.toSorted((a, b) => idOf(a) - idOf(b)));

        // The action that was waiting is applied under its new name.
        const before = world.get(entities[1]!, Health2)!.points;
        yield* app.tick(1);
        expect(world.get(entities[1]!, Health2)!.points).toBe(before + 3);
        expect(app.time.tick).toBe(2);

        // What it saves now is a save of version 2, which loads as it is.
        const again = unwrap(yield* Effect.exit(Save.make(app)));
        expect(again.version).toBe(2);
        const reloaded = yield* (yield* App.make(Version2, {
          save: again,
        })).read(World);
        expect(reloaded.hash()).toBe(world.hash());

        // The next entity gets the id the old game would have given.
        const next = yield* Effect.exit(app.dispatch(Recruit2));
        assert(Exit.isSuccess(next));
        expect(entityIndex(next.value)).toBe(4);
        expect(entityGeneration(next.value)).toBe(1);
      })
  );

  it.effect("joins two tables that a removed component had kept apart", () =>
    Effect.gen(function* () {
      const { entities, save } = yield* savedByVersion0();
      const app = yield* App.make(Version2, { save });
      const world = yield* app.read(World);
      // One table now: the units that never had the tag, then those that did.
      const named = yield* app.read(Query.View(Query.all(Name2)));
      const order = named.entities();
      const names = order.map((entity) => world.get(entity, Name2)?.value);
      expect(names).toEqual([
        "unit 1",
        "unit 3",
        "unit 5",
        "unit 7",
        "unit 0",
        "unit 2",
        "unit 8",
        "unit 6",
      ]);
      expect(order.toSorted((a, b) => idOf(a) - idOf(b))).toEqual(
        entities.toSorted((a, b) => idOf(a) - idOf(b))
      );
      let chunks = 0;
      named.eachChunk(() => {
        chunks++;
      });
      expect(chunks).toBe(1);
    })
  );

  it.effect("is refused when a later version of the game wrote it", () =>
    Effect.gen(function* () {
      const app = yield* App.make(App.define({ plugins: [Game2], version: 3 }));
      const save = unwrap(yield* Effect.exit(Save.make(app)));
      const error = refusal(yield* Effect.exit(App.make(Version2, { save })));
      expect(error).toBeInstanceOf(Save.LoadRefused);
      expect(error.problem).toBe("newer version");
      expect(error.message).toBe(
        "The save was written by version 3 of the game, and this is version 2. An earlier version cannot read what a later one wrote."
      );
    })
  );

  it.effect("is refused when a migration is missing, and says which", () =>
    Effect.gen(function* () {
      const { save } = yield* savedByVersion0();
      const load = Effect.fnUntraced(function* (
        given: readonly Migrate.Migration[],
        version = 2
      ) {
        return refusal(
          yield* Effect.exit(
            App.make(
              App.define({ plugins: [Game2], version, migrations: given }),
              { save }
            )
          )
        );
      });
      const none = yield* load([]);
      expect(none.problem).toBe("no migration");
      expect(none.message).toBe(
        "The save was written by version 0 of the game, and this is version 2. There is no migration from version 0 to version 1."
      );
      expect((yield* load([migrations[0]!])).message).toMatch(
        /no migration from version 1 to version 2/
      );
      expect((yield* load([migrations[1]!])).message).toMatch(
        /no migration from version 0 to version 1/
      );
      // With no migrations given at all, an older save is refused the same way.
      expect(
        refusal(
          yield* Effect.exit(
            App.make(App.define({ plugins: [Game2], version: 2 }), { save })
          )
        ).problem
      ).toBe("no migration");
    })
  );

  it.effect("is refused when a migration fails, and says which and why", () =>
    Effect.gen(function* () {
      const { save } = yield* savedByVersion0();
      const failing = (migrate: Migrate.Migration["migrate"]) =>
        Effect.map(
          Effect.exit(Migrate.migrate(save, 1, [Migrate.step(0, migrate)])),
          refusal
        );
      const thrown = yield* failing(() => {
        throw new Error("the old saves had no such thing");
      });
      expect(thrown.problem).toBe("migration failed");
      expect(thrown.message).toBe(
        "The migration of the game from version 0 to version 1 failed: the old saves had no such thing"
      );
      // Each change refuses what is not there, by name.
      const cases: [(save: Migrate.Contents) => void, RegExp][] = [
        [
          (one) => one.renameComponent("mg/Nope", Name2),
          /holds no component named "mg\/Nope"\. It holds: arcadekit\/Time, mg\/Buff, mg\/Hp/,
        ],
        [
          (one) => one.renameComponent("mg/Hp", Pos2),
          /already holds a component named "mg\/Pos"/,
        ],
        [
          (one) => one.renameField(Pos2, "z", "px"),
          /"mg\/Pos" has no field named "z" in the save\. It has: x, y/,
        ],
        [
          (one) => one.renameField(Pos0, "x", "y"),
          /"mg\/Pos" already has a field named "y"/,
        ],
        [
          (one) => one.addField(Pos0, "x", 0),
          /"mg\/Pos" already has a field named "x"/,
        ],
        [(one) => one.removeField(Pos2, "z"), /no field named "z"/],
        [
          (one) => one.mapField(Pos2, "px", (v: number) => v),
          /no field named "px"/,
        ],
        [(one) => one.removeComponent("mg/Nope"), /no component named/],
        [
          (one) => one.renameEvent("mg/Nope", Struck),
          /holds no event named "mg\/Nope" waiting to be read\. It holds: none/,
        ],
        [
          (one) => one.renameAction("mg/Nope", Mend2),
          /holds no action named "mg\/Nope" queued for the next tick\. It holds: mg\/Heal/,
        ],
        [
          (one) => one.renameStateValue(Phase1, "nope", "playing"),
          /The state "mv\/Phase" is not at "nope", is not going there, and no entity of the save is scoped to it/,
        ],
        [
          (one) => one.mapPayloads(Heal0, () => ({ amount: 1.5 })),
          /A payload of "mg\/Heal" is not one its schema takes/,
        ],
      ];
      for (const [change, message] of cases) {
        const error = yield* failing(change);
        expect(error.problem).toBe("migration failed");
        expect(error.message).toMatch(message);
      }
    })
  );

  it.effect(
    "is refused when a migration gives a number field what it cannot hold",
    () =>
      Effect.gen(function* () {
        // A save of a gauge, and the builds of it that add a field of each kind.
        const world = new EcsWorld();
        world.spawn(Gauge.of({ level: 3 }));
        const save: Save.Save = { version: 0, world: world.snapshot() };
        const failing = (change: (save: Migrate.Contents) => void) =>
          Effect.map(
            Effect.exit(Migrate.migrate(save, 1, [Migrate.step(0, change)])),
            refusal
          );
        const cases: [(save: Migrate.Contents) => void, string][] = [
          [
            // @ts-expect-error a number field is given a string
            (one) => one.addField(GaugeF32, "z", "far"),
            'The f32 field "z" of "mg/Gauge" cannot hold "far": it holds numbers.',
          ],
          [
            (one) => one.addField(GaugeU8, "z", 300),
            'The u8 field "z" of "mg/Gauge" cannot hold 300: it holds whole numbers from 0 to 255.',
          ],
          [
            (one) => one.addField(GaugeI32, "z", 1.5),
            'The i32 field "z" of "mg/Gauge" cannot hold 1.5: it holds whole numbers from -2147483648 to 2147483647.',
          ],
          [
            (one) => one.addField(GaugeU32, "z", -1),
            'The u32 field "z" of "mg/Gauge" cannot hold -1: it holds whole numbers from 0 to 4294967295.',
          ],
          [
            (one) =>
              one.mapField(
                GaugeU8,
                "level",
                // @ts-expect-error a number field is given what is not a number
                (level: number) => ({ level })
              ),
            'The u8 field "level" of "mg/Gauge" cannot hold [object Object]: it holds whole numbers from 0 to 255.',
          ],
          [
            (one) =>
              one.mapField(GaugeU8, "level", (level: number) => level * 100),
            'The u8 field "level" of "mg/Gauge" cannot hold 300',
          ],
          [
            // @ts-expect-error a bool field is given a number
            (one) => one.addField(GaugeBool, "z", 1),
            'The bool field "z" of "mg/Gauge" cannot hold 1: it holds true or false.',
          ],
        ];
        for (const [change, message] of cases) {
          const error = yield* failing(change);
          expect(error.problem).toBe("migration failed");
          expect(error.message).toContain(message);
        }
      })
  );

  it("does not compile with a field the component's definition does not have", () => {
    const edit = (save: Migrate.Contents) => {
      // @ts-expect-error GaugeU8 has no field "zz"
      save.addField(GaugeU8, "zz", 1);
      // @ts-expect-error nor can a field be renamed to one it does not have
      save.renameField(GaugeU8, "level", "height");
      // @ts-expect-error nor computed anew
      save.mapField(GaugeU8, "volume", (level: number) => level);
      // @ts-expect-error nor a state be given a value it does not have
      save.renameStateValue(Phase1, "play", "paused");
    };
    expect(edit).toBeTypeOf("function");
  });

  it.effect(
    "is refused by name when its migrations do not bring it all the way",
    () =>
      Effect.gen(function* () {
        // The first migration alone: the save now claims version 1, and the game
        // of version 1 given here still has version 2's components.
        const { save } = yield* savedByVersion0();
        const error = refusal(
          yield* Effect.exit(
            App.make(
              App.define({
                plugins: [Game2],
                version: 1,
                migrations: [migrations[0]!],
              }),
              { save }
            )
          )
        );
        expect(error).toBeInstanceOf(Save.LoadRefused);
        expect(["component changed", "unknown component"]).toContain(
          error.problem
        );
        expect(error.message).toMatch(/mg\//);
      })
  );

  it.effect("is left as it is when it is of this version already", () =>
    Effect.gen(function* () {
      const { save } = yield* savedByVersion0();
      let ran = 0;
      const counting = [Migrate.step(0, () => void ran++)];
      expect(yield* Migrate.migrate(save, 0, counting)).toBe(save);
      expect(ran).toBe(0);
      // A migration that changes nothing gives the same game, a version on.
      const moved = yield* Migrate.migrate(save, 1, counting);
      expect(ran).toBe(1);
      expect(moved.version).toBe(1);
      expect(moved.world).toEqual(save.world);
      expect({ ...moved, version: 0 }).toEqual(save);
      // The save it was given is not changed by a migration that edits.
      const before = structuredClone(save);
      yield* Migrate.migrate(save, 2, migrations);
      expect(save).toEqual(before);
    })
  );

  it.effect(
    "gives a step of Migrate.migrate a field `Migrate.was` renamed under its name now, as a load does",
    () =>
      Effect.gen(function* () {
        const Lamp0 = Component.define("mg/Lamp", { glow: Field.u8 });
        const world = new EcsWorld();
        world.spawn(Lamp0.of({ glow: 3 }));
        const save: Save.Save = { version: 0, world: world.snapshot() };
        const Lamp = Component.define("mg/Lamp", {
          shine: Field.u8.pipe(Migrate.was("glow")),
        });
        const moved = yield* Migrate.migrate(save, 1, [
          Migrate.step(0, (one) => {
            one.mapField(Lamp, "shine", (glow: number) => glow * 2);
          }),
        ]);
        const contents = readSnapshot(moved.world);
        expect(
          contents.components.find(({ name }) => name === "mg/Lamp")?.fields
        ).toEqual([{ name: "shine", kind: "u8" }]);
        expect(
          contents.tables.find(({ components }) =>
            components.includes("mg/Lamp")
          )?.columns["mg/Lamp"]?.["shine"]
        ).toEqual(Uint8Array.of(6));
      })
  );

  it.effect(
    "gives a step of Migrate.migrate a component `Migrate.was` renamed under its name now, as a load does",
    () =>
      Effect.gen(function* () {
        const Torch0 = Component.define("mg/Torch", { flame: Field.u8 });
        const world = new EcsWorld();
        world.spawn(Torch0.of({ flame: 3 }));
        const save: Save.Save = { version: 0, world: world.snapshot() };
        const Brand = Component.define("mg/Brand", {
          flame: Field.u8,
        }).pipe(Migrate.was("mg/Torch"));
        const moved = yield* Migrate.migrate(save, 1, [
          Migrate.step(0, (one) => {
            one.mapField(Brand, "flame", (flame: number) => flame * 2);
          }),
        ]);
        const contents = readSnapshot(moved.world);
        expect(contents.components.map(({ name }) => name)).toEqual([
          "mg/Brand",
        ]);
        expect(
          contents.tables.find(({ components }) =>
            components.includes("mg/Brand")
          )?.columns["mg/Brand"]?.["flame"]
        ).toEqual(Uint8Array.of(6));
      })
  );

  it.effect(
    "is written back the way the game itself would write it, whatever was renamed or removed",
    () =>
      Effect.gen(function* () {
        const { entities, save } = yield* savedByVersion0();
        const Apos = Component.define("mg/Apos", {
          x: Field.f32,
          y: Field.f32,
        });
        const Zhp = Component.define("mg/Zhp", { points: Field.i32 });
        const Boon = Component.define(
          "mg/Boon",
          { power: Field.u8, note: Field.json<string>("") },
          { storage: "sparse" }
        );
        const contents = readSnapshot(save.world);
        const edited = new Migrate.Contents(contents);
        // The load's renames that change where a component sorts, one of them
        // sparse, and a sparse component and a tag taken out.
        renameComponent(contents, "mg/Pos", Apos.name);
        renameComponent(contents, "mg/Hp", Zhp.name);
        renameComponent(contents, "mg/Buff", Boon.name);
        edited.removeComponent("mg/Old");
        // A world on its own has none of an app's stores, and refuses what
        // they held: here it is the components that are looked at.
        contents.stores = [];
        const bytes = writeSnapshot(contents);
        const world = new EcsWorld();
        world.load(bytes, [Apos, Zhp, Boon, Name0]);
        expect(world.get(entities[0]!, Apos)).toEqual({ x: 0, y: -0 });
        expect(world.get(entities[2]!, Zhp)).toEqual({ points: 20 });
        expect(world.get(entities[3]!, Boon)).toEqual({
          power: 3,
          note: "buff 3",
        });
        expect(world.view(Query.all(Boon)).count()).toBe(3);
        // Byte for byte what the loaded world saves: one form, not two.
        expect(world.snapshot()).toEqual(bytes);

        // The sparse component taken out altogether.
        edited.removeComponent("mg/Boon");
        expect(contents.sparse).toEqual([]);
        const without = new EcsWorld();
        without.load(writeSnapshot(contents), [Apos, Zhp, Name0]);
        expect(without.entityCount).toBe(8);
        expect(without.component("mg/Boon")).toBeUndefined();
        expect(without.snapshot()).toEqual(writeSnapshot(contents));
      })
  );

  it.effect(
    "is refused when a migration leaves a column with the wrong number of values",
    () =>
      Effect.gen(function* () {
        const { save } = yield* savedByVersion0();
        const error = refusal(
          yield* Effect.exit(
            Migrate.migrate(save, 1, [
              Migrate.step(0, ({ world }) => {
                world.tables[0]!.columns["mg/Hp"]!.points = new Int32Array(1);
              }),
            ])
          )
        );
        expect(error).toBeInstanceOf(Save.LoadRefused);
        expect(error.problem).toBe("corrupt");
        expect(error.message).toMatch(
          /"mg\/Hp\.points" has no column of 4 values/
        );
        // And when it takes a column away, or leaves data for a component it
        // took off the list.
        const missing = refusal(
          yield* Effect.exit(
            Migrate.migrate(save, 1, [
              Migrate.step(0, ({ world }) => {
                delete world.tables[1]!.columns["mg/Pos"]!.y;
              }),
            ])
          )
        );
        expect(missing.message).toMatch(/"mg\/Pos\.y" has no column/);
        const unlisted = refusal(
          yield* Effect.exit(
            Migrate.migrate(save, 1, [
              Migrate.step(0, ({ world }) => {
                world.components = world.components.filter(
                  (component) => component.name !== "mg/Buff"
                );
              }),
            ])
          )
        );
        expect(unlisted.problem).toBe("corrupt");
        expect(unlisted.message).toMatch(
          /holds data for "mg\/Buff", which it does not list/
        );
      })
  );

  it("can have every kind of change made to a field", () => {
    const Thing = Component.define("mg/Thing", {
      a: Field.u8,
      b: Field.json<string>(""),
    });
    const world = new EcsWorld();
    const entities = [1, 2, 3].map((n) =>
      world.spawn(Thing.of({ a: n, b: `b${n}` }))
    );
    const contents = readSnapshot(world.snapshot());
    const Thing2 = Component.define("mg/Thing", {
      d: Field.json<string>(""),
      a: Field.json<{ was: number }>({ was: 0 }),
      b: Field.f64,
      c: Field.entity,
      e: Field.u16,
      f: Field.f32,
    });
    const save = new Migrate.Contents(contents);
    save.mapField(Thing2, "a", (a: number) => ({ was: a }));
    save.mapField(Thing2, "b", (b: string) => Number(b.slice(1)) / 2);
    save.addField(Thing2, "c", entities[0]!);
    // First, where the definition puts it.
    save.addField(Thing2, "d", "new");
    save.addField(Thing2, "e", 500);
    save.addField(Thing2, "f", 0.5);
    const loaded = new EcsWorld();
    loaded.load(writeSnapshot(contents), [Thing2]);
    expect(entities.map((entity) => loaded.get(entity, Thing2))).toEqual([
      { d: "new", a: { was: 1 }, b: 0.5, c: entities[0], e: 500, f: 0.5 },
      { d: "new", a: { was: 2 }, b: 1, c: entities[0], e: 500, f: 0.5 },
      { d: "new", a: { was: 3 }, b: 1.5, c: entities[0], e: 500, f: 0.5 },
    ]);
  });

  it("turns a u8 field into a bool field and back, with values of the field's own kind", () => {
    const Switch = Component.define("mg/Switch", { on: Field.u8 });
    const SwitchBool = Component.define("mg/Switch", {
      on: Field.bool,
      lit: Field.bool,
    });
    const SwitchU8 = Component.define("mg/Switch", {
      on: Field.u8,
      lit: Field.u8,
    });
    const world = new EcsWorld();
    const entities = [0, 1, 7].map((on) => world.spawn(Switch.of({ on })));
    const contents = readSnapshot(world.snapshot());
    const save = new Migrate.Contents(contents);
    // The save holds a bool field as a u8, so `map` is given its number.
    save.mapField(SwitchBool, "on", (on: number) => on === 1);
    save.addField(SwitchBool, "lit", true);
    expect(contents.components[0]!.fields).toEqual([
      { name: "on", kind: "u8" },
      { name: "lit", kind: "u8" },
    ]);
    const loaded = new EcsWorld();
    loaded.load(writeSnapshot(contents), [SwitchBool]);
    expect(entities.map((entity) => loaded.get(entity, SwitchBool))).toEqual([
      { on: false, lit: true },
      { on: true, lit: true },
      { on: false, lit: true },
    ]);

    const back = readSnapshot(loaded.snapshot());
    new Migrate.Contents(back).mapField(SwitchU8, "on", (on: number) => on * 5);
    const again = new EcsWorld();
    again.load(writeSnapshot(back), [SwitchU8]);
    expect(entities.map((entity) => again.get(entity, SwitchU8))).toEqual([
      { on: 0, lit: 1 },
      { on: 5, lit: 1 },
      { on: 0, lit: 1 },
    ]);
  });

  it.effect(
    "loads a transform's position that was saved in 32-bit floats with no migration, widened",
    () =>
      Effect.gen(function* () {
        // What an earlier release's columns held: a position of 32-bit floats,
        // written under a name of this file's own and renamed to the module's, so
        // that the only definition of that name this program has is the kit's.
        const Narrow = Component.define("mg/Narrow", {
          x: Field.f32,
          y: Field.f32,
          z: Field.f32,
        });
        const world = new EcsWorld();
        const rock = world.spawn(Narrow.of({ x: 1000, y: 0.7, z: -3.5 }));
        const was = world.get(rock, Narrow);
        const older = readSnapshot(world.snapshot());
        renameComponent(older, "mg/Narrow", Transform3d.Position.name);
        const save: Save.Save = { version: 0, world: writeSnapshot(older) };
        // A world alone reads a snapshot exactly as it was written, and refuses
        // this one, naming both kinds.
        expect(() =>
          new EcsWorld().load(save.world, [Transform3d.Position])
        ).toThrow(
          '"arcadekit/Transform3d.Position" is not what it was when the snapshot was taken. Then: table { x: f32, y: f32, z: f32 }. Now: table { x: f64, y: f64, z: f64 }.'
        );
        // A game loads it as it is, and every number comes back as it was
        // written.
        const app = unwrap(
          yield* Effect.exit(App.make(App.define({}), { save }))
        );
        expect(
          (yield* app.read(World)).get(rock, Transform3d.Position)
        ).toEqual(was);
      })
  );

  it.effect(
    "runs the game's migrations first, and fits what they leave to the game's components",
    () =>
      Effect.gen(function* () {
        const Rig0 = Component.define("mg/Rig", {
          power: Field.u8,
          heat: Field.f32,
        });
        const world = new EcsWorld();
        const rigs = [1, 2].map((n) =>
          world.spawn(Rig0.of({ power: 100 * n, heat: n / 4 }))
        );
        const save: Save.Save = { version: 0, world: world.snapshot() };
        // Version 1 widens power, holds heat in whole hundredths, and adds a
        // label.
        const Rig1 = Component.define("mg/Rig", {
          power: Field.u16,
          heat: Field.u8,
          label: Field.json<string>("rig"),
        });
        const game = (migrate: Migrate.Migration["migrate"]) =>
          App.make(
            App.define({ version: 1, migrations: [Migrate.step(0, migrate)] }),
            { save }
          );
        // Without the step, the load can't turn heat into a u8 alone, and
        // refuses it.
        const unconverted = refusal(yield* Effect.exit(game(() => {})));
        expect(unconverted.problem).toBe("component changed");
        expect(unconverted.message).toMatch(
          /"heat" of "mg\/Rig" was f32 .* converts its values with `mapField`/
        );
        const app = yield* game((one) => {
          one.mapField(Rig1, "heat", (heat: number) => heat * 100);
        });
        const loaded = yield* app.read(World);
        expect(rigs.map((rig) => loaded.get(rig, Rig1))).toEqual([
          { power: 100, heat: 25, label: "rig" },
          { power: 200, heat: 50, label: "rig" },
        ]);
      })
  );
});

describe("a save's events, actions and states", () => {
  it.effect(
    "are carried across a rename of each, with nothing edited by hand, and go on in the game as it is now",
    () =>
      Effect.gen(function* () {
        // A tick of version 0: the event is waiting, the move is queued, and
        // the sparks are scoped to the state's "play".
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        yield* app.enqueue(Move0, { dx: 3 });
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        const heard: number[] = [];
        const stepped: { dx: number; run: boolean }[] = [];
        const game = (migrations: readonly Migrate.Migration[]) =>
          App.define({
            version: 1,
            migrations,
            systems: [
              System.tick("mv/Hear", function* () {
                for (const { damage } of (yield* Event.Reader(Struck)).read()) {
                  heard.push(damage);
                }
              }),
            ],
            handlers: [
              Action.handler(Step1, function* (step) {
                stepped.push(step);
              }),
              Action.handler(End1, function* () {
                (yield* State.Setter(Phase1)).set("over");
              }),
            ],
          });
        // Without a migration, each of them is refused.
        const bare = refusal(
          yield* Effect.exit(
            App.make(game([Migrate.step(0, () => {})]), { save })
          )
        );
        expect(["store changed", "unknown component"]).toContain(bare.problem);
        const Carried = game([
          Migrate.step(0, (one) => {
            one.renameEvent("mv/Hit", Struck);
            one.renameAction("mv/Move", Step1);
            one.mapPayloads(Step1, (payload) => ({
              ...(payload as { dx: number }),
              run: false,
            }));
            one.renameStateValue(Phase1, "play", "playing");
          }),
        ]);
        {
          const app = yield* App.make(Carried, { save });
          const world = yield* app.read(World);
          expect((yield* app.read(State.Reader(Phase1))).value).toBe("playing");
          expect((yield* app.read(Query.View(Sparks))).entities().length).toBe(
            2
          );
          yield* app.tick(1);
          // The event that was waiting is heard under its new name, and the
          // move applied with the payload it has now.
          expect(heard).toEqual([2]);
          expect(stepped).toEqual([{ dx: 3, run: false }]);
          // The sparks are still the state's: leaving it takes them.
          yield* app.dispatch(End1);
          yield* app.tick(1);
          expect((yield* app.read(State.Reader(Phase1))).value).toBe("over");
          expect(world.entityCount).toBe(0);
        }
      })
  );

  it.effect("are renamed with a state, its scoped tags among them", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Version0Moves);
      yield* app.tick(1);
      const save = unwrap(yield* Effect.exit(Save.make(app)));
      const Stage = State.define("mv/Stage", ["menu", "play", "over"]);
      const moved = yield* Migrate.migrate(save, 1, [
        Migrate.step(0, (one) => {
          one.renameState("mv/Phase", Stage);
          one.removeEvent("mv/Hit");
        }),
      ]);
      const names = readSnapshot(moved.world).components.map(
        ({ name }) => name
      );
      expect(names).toContain("mv/Stage");
      expect(names).toContain("mv/Stage.Scoped.play");
      expect(names.filter((name) => name.startsWith("mv/Phase"))).toEqual([]);
      // No event is waiting any more.
      expect(
        readSnapshot(moved.world).stores.find(
          (store) => store.name === Event.STORE
        )?.data
      ).toEqual([]);
    })
  );

  it.effect(
    "are renamed with a state, the tag of each value the save holds among them, which a step then renames, and from a save of the tags alone",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        // A value the state has no more, which the step renames after.
        const Act = State.define("mv/Act", ["menu", "playing", "over"]);
        const moved = yield* Migrate.migrate(save, 1, [
          Migrate.step(0, (one) => {
            one.renameState("mv/Phase", Act);
            one.renameStateValue(Act, "play", "playing");
          }),
        ]);
        expect(
          readSnapshot(moved.world)
            .components.map(({ name }) => name)
            .filter((name) => name.startsWith("mv/"))
        ).toEqual(["mv/Act", "mv/Act.Scoped.playing", "mv/Spark"]);

        const Lull0 = State.define("mv/Lull", ["calm", "storm"]);
        const tagsAlone = unwrap(
          yield* Effect.exit(
            Effect.flatMap(
              App.make(
                App.define({
                  plugins: [
                    Plugin.make("mv/Lulled", {
                      setup: Effect.map(
                        Commands.spawns(Spark, State.scoped(Lull0, "calm")),
                        (commands) => {
                          commands.spawn(
                            Spark.of({ n: 1 }),
                            State.scoped(Lull0, "calm")
                          );
                        }
                      ),
                    }),
                  ],
                })
              ),
              Save.make
            )
          )
        );
        const held = (one: Save.Save) =>
          readSnapshot(one.world)
            .components.map(({ name }) => name)
            .filter((name) => name.startsWith("mv/"));
        expect(held(tagsAlone)).toEqual(["mv/Lull.Scoped.calm", "mv/Spark"]);
        const Hush = State.define("mv/Hush", ["still", "storm"]);
        const hushed = yield* Migrate.migrate(tagsAlone, 1, [
          Migrate.step(0, (one) => {
            one.renameState("mv/Lull", Hush);
            one.renameStateValue(Hush, "calm", "still");
          }),
        ]);
        expect(held(hushed)).toEqual(["mv/Hush.Scoped.still", "mv/Spark"]);
        const refused = refusal(
          yield* Effect.exit(
            Migrate.migrate(tagsAlone, 1, [
              Migrate.step(0, (one) => {
                one.renameState("mv/Gone", Hush);
              }),
            ])
          )
        );
        expect(refused.message).toContain(
          'The save holds no state named "mv/Gone", and no entity scoped to one of its values.'
        );
      })
  );

  it.effect(
    "are renamed by `Migrate.was` before each step, so a step maps the payloads of a renamed event or action, and renames a value of a renamed state, by the definition it has now",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByRenamed0();
        const heard: { damage: number; crit: boolean }[] = [];
        const strode: { dx: number; run: boolean }[] = [];
        const migrations = [
          Migrate.step(0, (one) => {
            one.mapPayloads(Struck1, (payload) => ({
              ...(payload as { damage: number }),
              crit: false,
            }));
            one.mapPayloads(Stride1, (payload) => ({
              ...(payload as { dx: number }),
              run: false,
            }));
            one.renameStateValue(Stage1, "play", "playing");
          }),
        ];
        const Version1 = App.define({
          version: 1,
          migrations,
          systems: [
            System.tick("mr/Hear", function* () {
              heard.push(...(yield* Event.Reader(Struck1)).read());
            }),
          ],
          handlers: [
            Action.handler(Stride1, function* (stride) {
              strode.push(stride);
            }),
            Action.handler(Over1, function* () {
              (yield* State.Setter(Stage1)).set("over");
            }),
          ],
        });
        expect(unwrap(Save.fit(Version1, save)).changes).toEqual([
          { _tag: "StateRenamed", from: "mr/Mode", to: "mr/Stage" },
          { _tag: "EventRenamed", from: "mr/Shot", to: "mr/Struck" },
          { _tag: "ActionRenamed", from: "mr/Walk", to: "mr/Stride" },
        ]);
        // As a game's migrations alone do it.
        const migrated = yield* Migrate.migrate(save, 1, migrations);
        expect(
          readSnapshot(migrated.world)
            .components.map(({ name }) => name)
            .filter((name) => name.startsWith("mr/"))
        ).toEqual(["mr/Ember", "mr/Stage", "mr/Stage.Scoped.playing"]);
        const app = yield* App.make(Version1, { save });
        const world = yield* app.read(World);
        expect((yield* app.read(State.Reader(Stage1))).value).toBe("playing");
        yield* app.tick(1);
        expect(heard).toEqual([{ damage: 2, crit: false }]);
        expect(strode).toEqual([{ dx: 3, run: false }]);
        expect((yield* app.read(Query.View(Embers))).entities().length).toBe(2);
        // The embers are the state's still: leaving its value takes them.
        yield* app.dispatch(Over1);
        yield* app.tick(1);
        expect((yield* app.read(State.Reader(Stage1))).value).toBe("over");
        expect(world.entityCount).toBe(0);
      })
  );

  it.effect(
    "throw in a step that renames one of them from a name `Migrate.was` gives, which the load renamed before it",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByRenamed0();
        const steps: readonly (readonly [
          string,
          string,
          string,
          (one: Migrate.Contents) => void,
        ])[] = [
          [
            "renameEvent",
            "mr/Shot",
            "mr/Struck",
            (one) => one.renameEvent("mr/Shot", Struck1),
          ],
          [
            "renameAction",
            "mr/Walk",
            "mr/Stride",
            (one) => one.renameAction("mr/Walk", Stride1),
          ],
          [
            "renameState",
            "mr/Mode",
            "mr/Stage",
            (one) => one.renameState("mr/Mode", Stage1),
          ],
        ];
        for (const [change, from, to, step] of steps) {
          const error = refusal(
            Save.fit(
              App.define({ version: 1, migrations: [Migrate.step(0, step)] }),
              save
            )
          );
          expect([error.problem, error.message]).toEqual([
            "migration failed",
            `The migration of the game from version 0 to version 1 failed: "${from}" was renamed "${to}" by \`Migrate.was\` already: remove the step's \`${change}\`.`,
          ]);
        }
      })
  );

  it.effect(
    "throw in a step that renames events waiting to a name the save holds waiting already",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        const contents = new Migrate.Contents(
          readSnapshot(unwrap(yield* Effect.exit(Save.make(app))).world)
        );
        const store = contents.world.stores.find(
          (one) => one.name === Event.STORE
        )!;
        store.data = [
          ...(store.data as unknown[]),
          { name: "mv/Struck", waiting: [{ damage: 1 }], read: {} },
        ];
        expect(() => {
          contents.renameEvent("mv/Hit", Struck);
        }).toThrow(
          'The save already holds events named "mv/Struck" waiting to be read.'
        );
      })
  );
});

// --- a plugin that versions what it saves, and the builds of it ----------------------

const Bay0 = Component.define("mp/Bay", { doors: Field.u8 });
const Hangar0 = Plugin.make("mp/Hangar", {
  setup: Effect.map(Commands.spawns(Bay0), (commands) => {
    commands.spawn(Bay0.of({ doors: 3 }));
    commands.spawn(Bay0.of({ doors: 5 }));
  }),
});
const savedByHangar0 = Effect.flatMap(
  App.make(App.define({ plugins: [Hangar0] })),
  (app) => Effect.orDie(Save.make(app))
);

const Dock2 = Component.define("mp/Dock", { doors: Field.u16 });
// The step renames with the load's own rename, as the game's steps above do:
// with `Migrate.was`, a load would rename "mp/Bay" in each save this file
// loads into a game of Hangar0.
const hangarSteps = [
  Migrate.step(0, (save) => {
    renameComponent(save.world, "mp/Bay", Dock2.name);
  }),
  Migrate.step(1, (save) => {
    save.mapField(Dock2, "doors", (doors: number) => doors * 100);
  }),
];
const Hangar2 = Plugin.make("mp/Hangar", {
  version: 2,
  migrations: hangarSteps,
});

const doorsIn = Effect.fnUntraced(function* (app: Pick<App.Any, "read">) {
  const world = yield* app.read(World);
  return (yield* app.read(Query.View(Query.all(Dock2))))
    .entities()
    .toSorted((a, b) => idOf(a) - idOf(b))
    .map((dock) => world.get(dock, Dock2)?.doors);
});

const fitWithKit = (
  kit: {
    readonly version: number;
    readonly migrations: readonly Migrate.Migration[];
  },
  game: Parameters<typeof Save.fit>[0],
  save: Save.Save
) => {
  const world = new EcsWorld();
  return into(world, storesOf(world).events, save, game, kit);
};

const recording = (ran: string[], who: string, version: number) =>
  Array.from({ length: version }, (_, from) =>
    Migrate.step(from, () => {
      ran.push(`${who} ${from}`);
    })
  );

describe("a save from another version of a plugin", () => {
  it.effect(
    "is brought up to the plugin's version by its own steps, in a game whose version is the same",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        expect([save.version, save.kit, save.plugins]).toEqual([
          0,
          0,
          { "mp/Hangar": 0 },
        ]);
        const Game = App.define({ plugins: [Hangar2] });
        const app = yield* App.make(Game, { save });
        expect(yield* doorsIn(app)).toEqual([300, 500]);
        const loadedInPlace = yield* App.make(Game);
        yield* Save.load(loadedInPlace, save);
        expect(yield* doorsIn(loadedInPlace)).toEqual([300, 500]);
        const fitted = unwrap(Save.fit(Game, save));
        expect([
          fitted.save.version,
          fitted.save.kit,
          fitted.save.plugins,
        ]).toEqual([0, 0, { "mp/Hangar": 2 }]);
        expect(readSnapshot(fitted.save.world).components).toContainEqual({
          name: "mp/Dock",
          storage: "table",
          fields: [{ name: "doors", kind: "u16" }],
        });

        const again = unwrap(yield* Effect.exit(Save.make(app)));
        expect(again.plugins).toEqual({ "mp/Hangar": 2 });
        expect(unwrap(Save.fit(Game, again)).save).toBe(again);
      })
  );

  it.effect(
    "fits as the very save given when no step runs, whichever plugins wrote it and whether it lists them",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const WithRadio = App.define({
          plugins: [Hangar0, Plugin.make("mp/Radio", { version: 3 })],
        });
        expect(unwrap(Save.fit(WithRadio, save)).save).toBe(save);
        const Bare = App.define({});
        const none = unwrap(
          yield* Effect.exit(Save.make(yield* App.make(Bare)))
        );
        expect(unwrap(Save.fit(WithRadio, none)).save).toBe(none);
        const { version, world } = save;
        const byHand = { version, world };
        expect(
          unwrap(Save.fit(App.define({ plugins: [Hangar0] }), byHand)).save
        ).toBe(byHand);
      })
  );

  it.effect(
    "runs the kit's steps, then each plugin's with its dependencies first, then the game's",
    () =>
      Effect.gen(function* () {
        const Before = App.define({
          plugins: [
            Plugin.make("mp/Top", { plugins: [Plugin.make("mp/Base", {})] }),
            Plugin.make("mp/Side", {}),
          ],
        });
        const save = unwrap(
          yield* Effect.exit(Save.make(yield* App.make(Before)))
        );
        expect(Object.keys(save.plugins ?? {})).toEqual([
          "mp/Base",
          "mp/Top",
          "mp/Side",
        ]);
        const ran: string[] = [];
        const Base = Plugin.make("mp/Base", {
          version: 2,
          migrations: recording(ran, "mp/Base", 2),
        });
        const Top = Plugin.make("mp/Top", {
          plugins: [Base],
          version: 1,
          migrations: recording(ran, "mp/Top", 1),
        });
        const Side = Plugin.make("mp/Side", {
          version: 1,
          migrations: recording(ran, "mp/Side", 1),
        });
        // Side is listed first, and Top's dependency runs ahead of Top.
        const After = App.define({
          plugins: [Side, Top],
          version: 1,
          migrations: recording(ran, "the game", 1),
        });
        yield* App.make(After, { save });
        expect(ran).toEqual([
          "mp/Side 0",
          "mp/Base 0",
          "mp/Base 1",
          "mp/Top 0",
          "the game 0",
        ]);

        ran.length = 0;
        const fitted = unwrap(
          fitWithKit(
            { version: 1, migrations: recording(ran, "the kit", 1) },
            After,
            save
          )
        );
        expect(ran).toEqual([
          "the kit 0",
          "mp/Side 0",
          "mp/Base 0",
          "mp/Base 1",
          "mp/Top 0",
          "the game 0",
        ]);
        expect([
          fitted.save.version,
          fitted.save.kit,
          fitted.save.plugins,
        ]).toEqual([1, 1, { "mp/Side": 1, "mp/Base": 2, "mp/Top": 1 }]);
      })
  );

  it.effect(
    "of a build before plugins had versions is read as of every plugin's version 0, in its bytes and made by hand",
    () =>
      Effect.gen(function* () {
        const { version, world } = yield* savedByHangar0;
        const bytes = Save.encode({ version, world });
        new DataView(bytes.buffer).setUint32(4, 4, true);
        const decoded = yield* Save.decode(bytes);
        expect(decoded).toEqual({ version, world });
        const Game = App.define({ plugins: [Hangar2] });
        for (const save of [decoded, { version, world }]) {
          const app = yield* App.make(Game, { save });
          expect(yield* doorsIn(app)).toEqual([300, 500]);
          const fitted = unwrap(Save.fit(Game, save)).save;
          expect([fitted.version, fitted.kit, fitted.plugins]).toEqual([
            version,
            0,
            { "mp/Hangar": 2 },
          ]);
        }
      })
  );

  it.effect(
    "runs no step of a plugin added since, which the save doesn't list",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Late = Plugin.make("mp/Late", {
          version: 1,
          migrations: [
            Migrate.step(0, () => {
              throw new Error("the save holds nothing of mp/Late");
            }),
          ],
        });
        const Game = App.define({ plugins: [Hangar2, Late] });
        const fitted = unwrap(Save.fit(Game, save));
        expect(fitted.save.plugins).toEqual({ "mp/Hangar": 2, "mp/Late": 1 });
        expect(yield* doorsIn(yield* App.make(Game, { save }))).toEqual([
          300, 500,
        ]);
        // A save that lists no plugin is of a build that listed none, and
        // each plugin's steps run from 0.
        const legacy = refusal(
          Save.fit(Game, { version: save.version, world: save.world })
        );
        expect(legacy.problem).toBe("migration failed");
        expect(legacy.message).toBe(
          'The migration of the plugin "mp/Late" from version 0 to version 1 failed: the save holds nothing of mp/Late'
        );
      })
  );

  it.effect(
    "ignores a plugin the game no longer has, and refuses what it left in the world unless the game's migration removes it",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const listing = {
          ...save,
          plugins: { ...save.plugins, "mp/Gone": 4 },
        };
        const Game = App.define({ plugins: [Hangar2] });
        expect(unwrap(Save.fit(Game, listing)).save.plugins).toEqual({
          "mp/Hangar": 2,
        });

        const contents = readSnapshot(save.world);
        contents.components.push({
          name: "mp/Crate",
          storage: "table",
          fields: [],
        });
        const left = { ...listing, world: writeSnapshot(contents) };
        expect(refusal(Save.fit(Game, left)).problem).toBe("unknown component");
        const Cleared = App.define({
          plugins: [Hangar2],
          version: 1,
          migrations: [
            Migrate.step(0, (one) => {
              one.removeComponent("mp/Crate");
            }),
          ],
        });
        expect(
          yield* doorsIn(yield* App.make(Cleared, { save: left }))
        ).toEqual([300, 500]);
      })
  );

  it.effect(
    "is refused with a message that names whose version it is: the kit's, the plugin's or the game's",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Game = App.define({ plugins: [Hangar2] });
        const refused = (exit: Exit.Exit<unknown, Save.LoadRefused>) => {
          const { problem, message } = refusal(exit);
          return { problem, message };
        };
        expect(refused(Save.fit(Game, { ...save, kit: 1 }))).toEqual({
          problem: "newer version",
          message:
            "The save was written by version 1 of the kit, and this is version 0. An earlier version cannot read what a later one wrote.",
        });
        expect(
          refused(fitWithKit({ version: 1, migrations: [] }, Game, save))
        ).toEqual({
          problem: "no migration",
          message:
            "The save was written by version 0 of the kit, and this is version 1. There is no migration from version 0 to version 1.",
        });
        expect(
          refused(
            fitWithKit(
              {
                version: 1,
                migrations: [
                  Migrate.step(0, (one) => {
                    one.removeComponent("arcadekit/Nothing");
                  }),
                ],
              },
              Game,
              save
            )
          )
        ).toEqual({
          problem: "migration failed",
          message:
            'The migration of the kit from version 0 to version 1 failed: The save holds no component named "arcadekit/Nothing". It holds: mp/Bay.',
        });

        expect(
          refused(Save.fit(Game, { ...save, plugins: { "mp/Hangar": 3 } }))
        ).toEqual({
          problem: "newer version",
          message:
            'The save was written by version 3 of the plugin "mp/Hangar", and this is version 2. An earlier version cannot read what a later one wrote.',
        });
        const Skipping = Plugin.make("mp/Hangar", {
          version: 2,
          migrations: [hangarSteps[1]!],
        });
        expect(
          refused(Save.fit(App.define({ plugins: [Skipping] }), save))
        ).toEqual({
          problem: "no migration",
          message:
            'The save was written by version 0 of the plugin "mp/Hangar", and this is version 2. There is no migration from version 0 to version 1.',
        });
        const Failing = Plugin.make("mp/Hangar", {
          version: 1,
          migrations: [
            Migrate.step(0, (one) => {
              one.removeComponent("mp/Hold");
            }),
          ],
        });
        expect(
          refused(Save.fit(App.define({ plugins: [Failing] }), save))
        ).toEqual({
          problem: "migration failed",
          message:
            'The migration of the plugin "mp/Hangar" from version 0 to version 1 failed: The save holds no component named "mp/Hold". It holds: mp/Bay.',
        });

        expect(
          refused(
            Save.fit(App.define({ plugins: [Hangar2] }), {
              ...save,
              version: 1,
            })
          )
        ).toEqual({
          problem: "newer version",
          message:
            "The save was written by version 1 of the game, and this is version 0. An earlier version cannot read what a later one wrote.",
        });
        expect(
          refused(
            Save.fit(App.define({ plugins: [Hangar2], version: 1 }), save)
          )
        ).toEqual({
          problem: "no migration",
          message:
            "The save was written by version 0 of the game, and this is version 1. There is no migration from version 0 to version 1.",
        });
      })
  );

  it.effect(
    "gives the kit's steps, each plugin's and the game's each field `Migrate.was` renamed under its name now, a field of a component a step renamed too",
    () =>
      Effect.gen(function* () {
        const Silo0 = Component.define("mp/Silo", { grain: Field.u8 });
        const Shed0 = Component.define("mp/Shed", { hay: Field.u8 });
        const Farm0 = Plugin.make("mp/Farm", {
          setup: Effect.map(Commands.spawns(Silo0, Shed0), (commands) => {
            commands.spawn(Silo0.of({ grain: 3 }), Shed0.of({ hay: 4 }));
          }),
        });
        const save = yield* Effect.orDie(
          Save.make(yield* App.make(App.define({ plugins: [Farm0] })))
        );
        const Silo = Component.define("mp/Silo", {
          wheat: Field.u8.pipe(Migrate.was("grain")),
        });
        const Barn = Component.define("mp/Barn", {
          bales: Field.u16.pipe(Migrate.was("hay")),
        });
        const Farm = Plugin.make("mp/Farm", {
          version: 2,
          migrations: [
            Migrate.step(0, (one) => {
              one.renameComponent("mp/Shed", Barn);
            }),
            Migrate.step(1, (one) => {
              one.mapField(Barn, "bales", (hay: number) => hay * 100);
            }),
          ],
        });
        const Game = App.define({
          plugins: [Farm],
          version: 1,
          migrations: [
            Migrate.step(0, (one) => {
              one.mapField(Silo, "wheat", (wheat: number) => wheat + 1);
            }),
          ],
        });
        const kit = {
          version: 1,
          migrations: [
            Migrate.step(0, (one) => {
              one.mapField(Silo, "wheat", (grain: number) => grain * 10);
            }),
          ],
        };
        const fitted = unwrap(fitWithKit(kit, Game, save));
        expect(fitted.changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "mp/Silo",
            from: "grain",
            to: "wheat",
          },
          {
            _tag: "FieldRenamed",
            component: "mp/Barn",
            from: "hay",
            to: "bales",
          },
        ]);
        const columns = readSnapshot(fitted.save.world).tables.find(
          ({ components }) => components.includes("mp/Silo")
        )?.columns;
        expect(columns?.["mp/Silo"]?.["wheat"]).toEqual(Uint8Array.of(31));
        expect(columns?.["mp/Barn"]?.["bales"]).toEqual(Uint16Array.of(400));
      })
  );

  it.effect(
    "is brought up to the plugin's version from the version it saved under a name `Migrate.was` gives",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Shipyard = Plugin.make("mp/Shipyard", {
          version: 2,
          migrations: hangarSteps,
        }).pipe(Migrate.was("mp/Hangar"));
        const Game = App.define({ plugins: [Shipyard] });
        const app = yield* App.make(Game, { save });
        expect(yield* doorsIn(app)).toEqual([300, 500]);
        const loadedInPlace = yield* App.make(Game);
        yield* Save.load(loadedInPlace, save);
        expect(yield* doorsIn(loadedInPlace)).toEqual([300, 500]);
        const fitted = unwrap(Save.fit(Game, save));
        expect(fitted.save.plugins).toEqual({ "mp/Shipyard": 2 });
        expect(readSnapshot(fitted.save.world).components).toContainEqual({
          name: "mp/Dock",
          storage: "table",
          fields: [{ name: "doors", kind: "u16" }],
        });
        const again = unwrap(yield* Effect.exit(Save.make(app)));
        expect(again.plugins).toEqual({ "mp/Shipyard": 2 });
        expect(yield* doorsIn(yield* App.make(Game, { save: again }))).toEqual([
          300, 500,
        ]);
      })
  );

  it.effect(
    "reads a plugin's version under its name now, or else under the first name `Migrate.was` gave it that the save lists",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const ran: string[] = [];
        const Shipyard = Plugin.make("mp/Shipyard", {
          version: 3,
          migrations: recording(ran, "mp/Shipyard", 3),
        }).pipe(Migrate.was("mp/Pier"), Migrate.was("mp/Hangar"));
        const Game = App.define({ plugins: [Shipyard] });
        const steps = (plugins: Readonly<Record<string, number>>) => {
          ran.length = 0;
          const fitted = unwrap(Save.fit(Game, { ...save, plugins }));
          expect(fitted.save.plugins).toEqual({ "mp/Shipyard": 3 });
          return [...ran];
        };
        expect(
          steps({ "mp/Hangar": 0, "mp/Pier": 1, "mp/Shipyard": 2 })
        ).toEqual(["mp/Shipyard 2"]);
        expect(steps({ "mp/Hangar": 0, "mp/Pier": 1 })).toEqual([
          "mp/Shipyard 1",
          "mp/Shipyard 2",
        ]);
        expect(steps({ "mp/Hangar": 0 })).toEqual([
          "mp/Shipyard 0",
          "mp/Shipyard 1",
          "mp/Shipyard 2",
        ]);
      })
  );

  it.effect(
    "fits as the very save given when no step runs, its plugin listed under a name `Migrate.was` gives, and with the names now once one runs",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Shipyard = Plugin.make("mp/Shipyard", {}).pipe(
          Migrate.was("mp/Hangar")
        );
        const Game = App.define({ plugins: [Shipyard] });
        expect(unwrap(Save.fit(Game, save)).save).toBe(save);
        const app = yield* App.make(Game, { save });
        expect(unwrap(yield* Effect.exit(Save.make(app))).plugins).toEqual({
          "mp/Shipyard": 0,
        });
        const Stepped = App.define({
          plugins: [Shipyard],
          version: 1,
          migrations: [Migrate.step(0, () => {})],
        });
        expect(unwrap(Save.fit(Stepped, save)).save.plugins).toEqual({
          "mp/Shipyard": 0,
        });
      })
  );

  it.effect(
    "reads the version of a plugin's dependency under a name `Migrate.was` gives, and runs its steps ahead of the plugin's",
    () =>
      Effect.gen(function* () {
        const Before = App.define({
          plugins: [
            Plugin.make("mp/Top", { plugins: [Plugin.make("mp/Keel", {})] }),
          ],
        });
        const save = unwrap(
          yield* Effect.exit(Save.make(yield* App.make(Before)))
        );
        expect(save.plugins).toEqual({ "mp/Keel": 0, "mp/Top": 0 });
        const ran: string[] = [];
        const Hull = Plugin.make("mp/Hull", {
          version: 1,
          migrations: recording(ran, "mp/Hull", 1),
        }).pipe(Migrate.was("mp/Keel"));
        const Top = Plugin.make("mp/Top", {
          plugins: [Hull],
          version: 1,
          migrations: recording(ran, "mp/Top", 1),
        });
        const fitted = unwrap(Save.fit(App.define({ plugins: [Top] }), save));
        expect(ran).toEqual(["mp/Hull 0", "mp/Top 0"]);
        expect(fitted.save.plugins).toEqual({ "mp/Hull": 1, "mp/Top": 1 });
      })
  );

  it("takes in a plugin's migrations what Migrate.step makes", () => {
    const Typed = Plugin.make("mp/Typed", {
      version: 1,
      migrations: [Migrate.step(0, () => {})],
    });
    expectTypeOf(Typed.migrations).toEqualTypeOf<
      readonly Migrate.Migration[]
    >();
    expectTypeOf(Typed.version).toEqualTypeOf<number>();
    Plugin.make("mp/Untyped", {
      // @ts-expect-error a step is from a version, a number, as Migrate.step makes it
      migrations: [{ from: "0", migrate: () => {} }],
    });
  });
});
