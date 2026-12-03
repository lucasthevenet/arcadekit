import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Option, Schema } from "effect";

import {
  entityGeneration,
  entityIndex,
  entityOf,
  idOf,
} from "../src/Ecs/component.ts";
import {
  CommandBuffer,
  World as EcsWorld,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type { JsonValue, SnapshotContents, Spawned } from "../src/index.ts";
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
  Replay,
  Save,
  State,
  System,
  Transform3d,
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";
import { Session } from "../src/Net/index.ts";
import { into, storesOf } from "../src/SaveWorld.ts";
import { placedIn } from "./placed.ts";
import { renamedIn } from "./renamed.ts";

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

const migrations: Migrate.Migration[] = [
  Migrate.step(0, [
    Migrate.rename(Health2, "mg/Hp"),
    // Ahead of points, where Health puts it.
    Migrate.to(Health2, { insert: { armor: 5 } }),
    Migrate.rename(Pos2, { px: "x" }),
  ]),
  Migrate.step(1, [
    Migrate.to(Health2, { map: { points: (hp: number) => hp / 4 } }),
    Migrate.drop(Pos2, "y"),
    Migrate.drop("mg/Old"),
    Migrate.to(Buff2, {
      insert: { fresh: undefined },
      map: { power: (power: number) => power * 100 },
    }),
    // The action that was waiting has another name and payload now.
    Migrate.rename(Mend2, "mg/Heal"),
    Migrate.to(Mend2, {
      payload: (payload) => ({ by: (payload as { amount: number }).amount }),
    }),
  ]),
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
const Wait0 = Action.define("mv/Wait");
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
      handlers: [
        Action.handler(Move0, function* () {}),
        Action.handler(Wait0, function* () {}),
      ],
    }),
  ],
});

const Struck = Event.define("mv/Struck", Schema.Struct({ damage: Schema.Int }));
const Step1 = Action.define("mv/Step", {
  payload: Schema.Struct({ dx: Schema.Int, run: Schema.Boolean }),
});
const Phase1 = State.define("mv/Phase", ["menu", "playing", "over"]);
const End1 = Action.define("mv/End");
/** The state "mv/Phase" under another name. */
const Stage = State.define("mv/Stage", ["menu", "play", "over"]);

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
      const failing = (moves: readonly Migrate.Move[]) =>
        Effect.map(
          Effect.exit(Migrate.migrate(save, 1, [Migrate.step(0, moves)])),
          refusal
        );
      const thrown = yield* failing([
        Migrate.edit(() => {
          throw new Error("the old saves had no such thing");
        }),
      ]);
      expect(thrown.problem).toBe("migration failed");
      expect(thrown.message).toBe(
        "The migration of the game from version 0 to version 1 failed: the old saves had no such thing"
      );
      // Each move the save refuses names what in the save stopped it.
      const cases: [readonly Migrate.Move[], RegExp][] = [
        [
          [Migrate.rename(Pos2, "mg/Hp")],
          /already holds a component named "mg\/Pos"/,
        ],
        [
          [Migrate.rename(Pos0, { y: "x" })],
          /"mg\/Pos" already has a field named "y"/,
        ],
        [
          [Migrate.to(Pos0, { insert: { x: 0 } })],
          /"mg\/Pos" already has a field named "x"/,
        ],
        [
          [
            Migrate.rename(Mend2, "mg/Heal"),
            Migrate.to(Mend2, { payload: () => ({ by: 1.5 }) }),
          ],
          /A payload of "mg\/Mend" is not one its schema takes/,
        ],
      ];
      for (const [moves, message] of cases) {
        const error = yield* failing(moves);
        expect(error.problem).toBe("migration failed");
        expect(error.message).toMatch(message);
      }
    })
  );

  it.effect(
    "is left as it is by a move whose subject it doesn't hold, as it may never have held it",
    () =>
      Effect.gen(function* () {
        const { save } = yield* savedByVersion0();
        const Nope = Component.define("mg/Nope", { n: Field.u8 });
        const Never = Event.define(
          "mg/Never",
          Schema.Struct({ n: Schema.Int })
        );
        const Missing = State.define("mg/Missing", ["on", "off"]);
        const moves: Migrate.Move[] = [
          Migrate.rename(Name2, "mg/Gone"),
          Migrate.rename(Nope, { n: "m" }),
          Migrate.to(Nope, { insert: { n: 1 }, map: { n: (n: number) => n } }),
          Migrate.drop(Nope, "m"),
          Migrate.drop(Pos0, "z"),
          Migrate.rename(Pos2, { px: "z" }),
          Migrate.to(Pos2, { map: { px: (px: number) => px } }),
          Migrate.drop("mg/Gone"),
          Migrate.rename(Struck, "mg/Hit"),
          Migrate.to(Never, { payload: (old) => old as { n: number } }),
          Migrate.rename(Recruit2, "mg/Hire"),
          Migrate.to(Recruit2, { payload: () => undefined }),
          Migrate.rename(Missing, "mg/Mode"),
          Migrate.rename(Phase1, { playing: "play" }),
        ];
        const moved = yield* Migrate.migrate(save, 1, [Migrate.step(0, moves)]);
        expect(moved.world).toEqual(save.world);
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
        const failing = (move: Migrate.Move) =>
          Effect.map(
            Effect.exit(Migrate.migrate(save, 1, [Migrate.step(0, [move])])),
            refusal
          );
        const cases: [Migrate.Move, string][] = [
          [
            // @ts-expect-error a number field is given a string
            Migrate.to(GaugeF32, { insert: { z: "far" } }),
            'The f32 field "z" of "mg/Gauge" cannot hold "far": it holds numbers.',
          ],
          [
            Migrate.to(GaugeU8, { insert: { z: 300 } }),
            'The u8 field "z" of "mg/Gauge" cannot hold 300: it holds whole numbers from 0 to 255.',
          ],
          [
            Migrate.to(GaugeI32, { insert: { z: 1.5 } }),
            'The i32 field "z" of "mg/Gauge" cannot hold 1.5: it holds whole numbers from -2147483648 to 2147483647.',
          ],
          [
            Migrate.to(GaugeU32, { insert: { z: -1 } }),
            'The u32 field "z" of "mg/Gauge" cannot hold -1: it holds whole numbers from 0 to 4294967295.',
          ],
          [
            // @ts-expect-error a number field is given what is not a number
            Migrate.to(GaugeU8, {
              map: { level: (level: number) => ({ level }) },
            }),
            'The u8 field "level" of "mg/Gauge" cannot hold [object Object]: it holds whole numbers from 0 to 255.',
          ],
          [
            Migrate.to(GaugeU8, {
              map: { level: (level: number) => level * 100 },
            }),
            'The u8 field "level" of "mg/Gauge" cannot hold 300',
          ],
          [
            // @ts-expect-error a bool field is given a number
            Migrate.to(GaugeBool, { insert: { z: 1 } }),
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

  it("does not compile with a field or a value the definition does not have", () => {
    const moves = [
      // @ts-expect-error GaugeU8 has no field "zz"
      Migrate.to(GaugeU8, { insert: { zz: 1 } }),
      // @ts-expect-error nor can a field be renamed to one it does not have
      Migrate.rename(GaugeU8, { height: "level" }),
      // @ts-expect-error nor computed anew
      Migrate.to(GaugeU8, { map: { volume: (level: number) => level } }),
      // @ts-expect-error nor a state be given a value it does not have
      Migrate.rename(Phase1, { paused: "play" }),
      // @ts-expect-error nor have the fields of its singleton renamed
      Migrate.rename(Phase1, { value: "phase" }),
      // @ts-expect-error nor changed
      Migrate.to(Phase1, { map: { value: (value: string) => value } }),
      // @ts-expect-error a tag has no fields to change
      Migrate.to(Old0, { insert: {} }),
      // @ts-expect-error nor to rename
      Migrate.rename(Old0, { power: "might" }),
      // @ts-expect-error an event's payload is computed anew, and has no fields
      Migrate.rename(Struck, { damage: "hurt" }),
      // @ts-expect-error a payload is one its schema gives the type of
      Migrate.to(Struck, { payload: () => ({ damage: "lots" }) }),
    ];
    expect(moves).toHaveLength(10);
  });

  it("is made of moves alone: no step takes a function, and no class edits a save", () => {
    const steps = [
      // @ts-expect-error a step lists its moves
      Migrate.step(0, () => {}),
      // @ts-expect-error what a function did, an edit does
      Migrate.step(0, (save: SnapshotContents) => void save.stores.pop()),
    ];
    expect(steps).toHaveLength(2);
    expectTypeOf<Extract<keyof typeof Migrate, "Contents">>().toBeNever();
    expect(Object.keys(Migrate).toSorted()).toEqual([
      "drop",
      "edit",
      "migrate",
      "rename",
      "step",
      "to",
      "was",
    ]);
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
      const counting = [Migrate.step(0, [Migrate.edit(() => void ran++)])];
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
        // A world on its own has none of an app's stores, and refuses what
        // they held: here it is the components that are looked at.
        const withoutStores = Migrate.edit((world) => {
          world.stores = [];
        });
        // Renames that change where a component sorts, one of them sparse, and
        // a sparse component and a tag taken out.
        const { world: bytes } = yield* Migrate.migrate(save, 1, [
          Migrate.step(0, [
            Migrate.rename(Apos, "mg/Pos"),
            Migrate.rename(Zhp, "mg/Hp"),
            Migrate.rename(Boon, "mg/Buff"),
            Migrate.drop("mg/Old"),
            withoutStores,
          ]),
        ]);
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
        const { world: unboon } = yield* Migrate.migrate(
          { version: 0, world: bytes },
          1,
          [Migrate.step(0, [Migrate.drop("mg/Boon")])]
        );
        expect(readSnapshot(unboon).sparse).toEqual([]);
        const without = new EcsWorld();
        without.load(unboon, [Apos, Zhp, Name0]);
        expect(without.entityCount).toBe(8);
        expect(without.component("mg/Boon")).toBeUndefined();
        expect(without.snapshot()).toEqual(unboon);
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
              Migrate.step(0, [
                Migrate.edit((world) => {
                  world.tables[0]!.columns["mg/Hp"]!.points = new Int32Array(1);
                }),
              ]),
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
              Migrate.step(0, [
                Migrate.edit((world) => {
                  delete world.tables[1]!.columns["mg/Pos"]!.y;
                }),
              ]),
            ])
          )
        );
        expect(missing.message).toMatch(/"mg\/Pos\.y" has no column/);
        const unlisted = refusal(
          yield* Effect.exit(
            Migrate.migrate(save, 1, [
              Migrate.step(0, [
                Migrate.edit((world) => {
                  world.components = world.components.filter(
                    (component) => component.name !== "mg/Buff"
                  );
                }),
              ]),
            ])
          )
        );
        expect(unlisted.problem).toBe("corrupt");
        expect(unlisted.message).toMatch(
          /holds data for "mg\/Buff", which it does not list/
        );
      })
  );

  it.effect("can have every kind of change made to a field", () =>
    Effect.gen(function* () {
      const Thing = Component.define("mg/Thing", {
        a: Field.u8,
        b: Field.json<string>(""),
      });
      const world = new EcsWorld();
      const entities = [1, 2, 3].map((n) =>
        world.spawn(Thing.of({ a: n, b: `b${n}` }))
      );
      const save: Save.Save = { version: 0, world: world.snapshot() };
      const Thing2 = Component.define("mg/Thing", {
        d: Field.json<string>(""),
        a: Field.json<{ was: number }>({ was: 0 }),
        b: Field.f64,
        c: Field.entity,
        e: Field.u16,
        f: Field.f32,
      });
      const moved = yield* Migrate.migrate(save, 1, [
        Migrate.step(0, [
          Migrate.to(Thing2, {
            // d first, where the definition puts it.
            insert: { c: entities[0]!, d: "new", e: 500, f: 0.5 },
            map: {
              a: (a: number) => ({ was: a }),
              b: (b: string) => Number(b.slice(1)) / 2,
            },
          }),
        ]),
      ]);
      const loaded = new EcsWorld();
      loaded.load(moved.world, [Thing2]);
      expect(entities.map((entity) => loaded.get(entity, Thing2))).toEqual([
        { d: "new", a: { was: 1 }, b: 0.5, c: entities[0], e: 500, f: 0.5 },
        { d: "new", a: { was: 2 }, b: 1, c: entities[0], e: 500, f: 0.5 },
        { d: "new", a: { was: 3 }, b: 1.5, c: entities[0], e: 500, f: 0.5 },
      ]);
    })
  );

  it.effect(
    "turns a u8 field into a bool field and back, with values of the field's own kind",
    () =>
      Effect.gen(function* () {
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
        const moved = yield* Migrate.migrate(
          { version: 0, world: world.snapshot() },
          1,
          [
            Migrate.step(0, [
              Migrate.to(SwitchBool, {
                insert: { lit: true },
                // The save's `on` is a u8 of 0, 1 and 7, and `map` is given the number.
                map: { on: (on: number) => on === 1 },
              }),
            ]),
          ]
        );
        expect(readSnapshot(moved.world).components[0]!.fields).toEqual([
          { name: "on", kind: "u8" },
          { name: "lit", kind: "u8" },
        ]);
        const loaded = new EcsWorld();
        loaded.load(moved.world, [SwitchBool]);
        expect(
          entities.map((entity) => loaded.get(entity, SwitchBool))
        ).toEqual([
          { on: false, lit: true },
          { on: true, lit: true },
          { on: false, lit: true },
        ]);

        const back = yield* Migrate.migrate(
          { version: 0, world: loaded.snapshot() },
          1,
          [
            Migrate.step(0, [
              Migrate.to(SwitchU8, { map: { on: (on: number) => on * 5 } }),
            ]),
          ]
        );
        const again = new EcsWorld();
        again.load(back.world, [SwitchU8]);
        expect(entities.map((entity) => again.get(entity, SwitchU8))).toEqual([
          { on: 0, lit: 1 },
          { on: 5, lit: 1 },
          { on: 0, lit: 1 },
        ]);
      })
  );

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
        const older = renamedIn(
          readSnapshot(world.snapshot()),
          "mg/Narrow",
          Transform3d.Position.name
        );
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
        // Version 1 widens power, renames heat and adds a label.
        const Rig1 = Component.define("mg/Rig", {
          power: Field.u16,
          warmth: Field.f32,
          label: Field.json<string>("rig"),
        });
        const game = (moves: readonly Migrate.Move[]) =>
          App.make(
            App.define({ version: 1, migrations: [Migrate.step(0, moves)] }),
            { save }
          );
        // Without the rename, the load can't tell it from a field removed and
        // one added, and refuses it.
        const unrenamed = refusal(yield* Effect.exit(game([])));
        expect(unrenamed.problem).toBe("component changed");
        expect(unrenamed.message).toMatch(
          /`Migrate\.rename` and `\{ warmth: "heat" \}`/
        );
        const app = yield* game([Migrate.rename(Rig1, { warmth: "heat" })]);
        const loaded = yield* app.read(World);
        expect(rigs.map((rig) => loaded.get(rig, Rig1))).toEqual([
          { power: 100, warmth: 0.25, label: "rig" },
          { power: 200, warmth: 0.5, label: "rig" },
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
          yield* Effect.exit(App.make(game([Migrate.step(0, [])]), { save }))
        );
        expect(["store changed", "unknown component"]).toContain(bare.problem);
        const Carried = game([
          Migrate.step(0, [
            Migrate.rename(Struck, "mv/Hit"),
            Migrate.rename(Step1, "mv/Move"),
            Migrate.to(Step1, {
              payload: (payload) => ({
                ...(payload as { dx: number }),
                run: false,
              }),
            }),
            Migrate.rename(Phase1, { playing: "play" }),
          ]),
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

  it.effect(
    "are dropped by name: a state with its tags, and the actions queued under the name alone",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        yield* app.enqueue(Move0, { dx: 3 });
        yield* app.enqueue(Wait0);
        yield* app.enqueue(Move0, { dx: 4 });
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        const before = readSnapshot(save.world);
        expect(before.singletons.map((single) => single.component)).toContain(
          "mv/Phase"
        );
        const moved = readSnapshot(
          (yield* Migrate.migrate(save, 1, [
            Migrate.step(0, [
              Migrate.drop("mv/Phase"),
              Migrate.drop("mv/Move"),
            ]),
          ])).world
        );
        expect(moved.components.map(({ name }) => name)).toEqual(
          before.components
            .map(({ name }) => name)
            .filter((name) => !name.startsWith("mv/Phase"))
        );
        expect(
          moved.singletons.map((single) => single.component)
        ).not.toContain("mv/Phase");
        // The entities scoped to the state remain, without its tag.
        expect(moved.tables.flatMap((table) => [...table.entities])).toEqual(
          before.tables.flatMap((table) => [...table.entities])
        );
        const intake = moved.stores.find(
          (store) => store.name === Action.INTAKE
        )?.data as { queued: { name: string }[] };
        expect(intake.queued.map(({ name }) => name)).toEqual(["mv/Wait"]);
      })
  );

  it.effect("are renamed with a state, its scoped tags among them", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Version0Moves);
      yield* app.tick(1);
      const save = unwrap(yield* Effect.exit(Save.make(app)));
      const moved = yield* Migrate.migrate(save, 1, [
        Migrate.step(0, [
          Migrate.rename(Stage, "mv/Phase"),
          Migrate.drop("mv/Hit"),
        ]),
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
    "are renamed, a state and its values, in a save that holds the tags of its values alone, a value renamed in two versions by each step to the name of its version",
    () =>
      Effect.gen(function* () {
        // Entities scoped to "play" by a game that never set the state.
        const Tagging = App.define({
          plugins: [
            Plugin.make("mv/Tagging", {
              setup: Effect.gen(function* () {
                const play = State.scoped(Phase0, "play");
                (yield* Commands.spawns(Spark, play)).spawn(
                  Spark.of({ n: 1 }),
                  play
                );
              }),
            }),
          ],
        });
        const save = unwrap(
          yield* Effect.exit(Save.make(yield* App.make(Tagging)))
        );
        const names = (bytes: Uint8Array) =>
          readSnapshot(bytes).components.map(({ name }) => name);
        expect(names(save.world)).toEqual(["mv/Phase.Scoped.play", "mv/Spark"]);
        const staged = yield* Migrate.migrate(save, 1, [
          Migrate.step(0, [Migrate.rename(Stage, "mv/Phase")]),
        ]);
        expect(names(staged.world)).toEqual([
          "mv/Spark",
          "mv/Stage.Scoped.play",
        ]);
        const Playing = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, [Migrate.rename(Phase1, { playing: "play" })]),
          ],
        });
        const app = yield* App.make(Playing, { save });
        expect(names(unwrap(yield* Effect.exit(Save.make(app))).world)).toEqual(
          ["mv/Phase.Scoped.playing", "mv/Spark"]
        );
        expect((yield* app.read(Query.View(Sparks))).count()).toBe(1);
        const twice = yield* Migrate.migrate(save, 2, [
          Migrate.step(0, [Migrate.rename(Phase1, { playing: "play" })]),
          Migrate.step(1, [Migrate.rename(Phase1, { playing: "running" })]),
        ]);
        expect(names(twice.world)).toEqual([
          "mv/Phase.Scoped.playing",
          "mv/Spark",
        ]);
      })
  );

  it.effect(
    "keep the events waiting in the order of their names, as a world saves them",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        const Zap = Event.define(
          "mv/Zap",
          Schema.Struct({ damage: Schema.Int })
        );
        const moved = yield* Migrate.migrate(save, 2, [
          // Events of a name between the two, waiting beside "mv/Hit".
          Migrate.step(0, [
            Migrate.edit((world) => {
              const events = world.stores.find(
                (store) => store.name === Event.STORE
              )!;
              events.data = [
                ...(events.data as { name: string }[]),
                { name: "mv/Kick", waiting: [{ damage: 1 }], read: {} },
              ];
            }),
          ]),
          Migrate.step(1, [Migrate.rename(Zap, "mv/Hit")]),
        ]);
        const events = readSnapshot(moved.world).stores.find(
          (store) => store.name === Event.STORE
        )?.data as { name: string }[];
        expect(events.map(({ name }) => name)).toEqual(["mv/Kick", "mv/Zap"]);
      })
  );

  it.effect(
    "are refused a rename onto a name the save holds already, which the refusal names",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Version0Moves);
        yield* app.tick(1);
        yield* app.enqueue(Move0, { dx: 3 });
        yield* app.enqueue(Wait0);
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        // The first step gives the save what the second renames onto.
        const refused = (held: Migrate.Move, move: Migrate.Move) =>
          Effect.map(
            Effect.exit(
              Migrate.migrate(save, 2, [
                Migrate.step(0, [held]),
                Migrate.step(1, [move]),
              ])
            ),
            refusal
          );
        const cases: [Migrate.Move, Migrate.Move, string][] = [
          [
            Migrate.edit((world) => {
              const events = world.stores.find(
                (store) => store.name === Event.STORE
              )!;
              events.data = [
                ...(events.data as { name: string }[]),
                { name: "mv/Struck", waiting: [{ damage: 1 }], read: {} },
              ];
            }),
            Migrate.rename(Struck, "mv/Hit"),
            'The save already holds events named "mv/Struck" waiting to be read.',
          ],
          [
            Migrate.edit((world) => {
              const intake = world.stores.find(
                (store) => store.name === Action.INTAKE
              )!.data as { queued: { name: string }[] };
              for (const action of intake.queued) {
                if (action.name === "mv/Wait") {
                  action.name = "mv/Step";
                }
              }
            }),
            Migrate.rename(Step1, "mv/Move"),
            'The save already holds actions named "mv/Step" queued for the next tick.',
          ],
          [
            Migrate.edit((world) => {
              world.components.push({
                name: "mv/Stage.Scoped.over",
                storage: "table",
                fields: [],
              });
            }),
            Migrate.rename(Stage, "mv/Phase"),
            'The save already holds the state "mv/Stage", or an entity scoped to one of its values.',
          ],
          [
            Migrate.edit((world) => {
              const phase = world.singletons.find(
                (single) => single.component === "mv/Phase"
              )!;
              phase.columns["next"] = ["playing"];
            }),
            Migrate.rename(Phase1, { playing: "play" }),
            'The save already holds the value "playing" of the state "mv/Phase": the state is at it or going to it, or an entity is scoped to it.',
          ],
        ];
        for (const [held, move, message] of cases) {
          const error = yield* refused(held, move);
          expect(error.problem).toBe("migration failed");
          expect(error.message).toBe(
            `The migration of the game from version 1 to version 2 failed: ${message}`
          );
        }
      })
  );
});

describe("a plugin piped to Migrate.was", () => {
  it("is a new plugin of the type given, with each name it had, and the plugin given is as it was", () => {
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
    const Dock = DockThen.pipe(Migrate.was("mw/Bay"), Migrate.was("mw/Pier"));
    expect(Dock).not.toBe(DockThen);
    expect(Dock.formerNames).toEqual(["mw/Bay", "mw/Pier"]);
    expect(DockThen.formerNames).toEqual([]);
    expect({ ...Dock, formerNames: [], pipe: undefined }).toEqual({
      ...DockThen,
      pipe: undefined,
    });
    expect(Dock.pipe((piped) => piped)).toBe(Dock);
    expectTypeOf(Dock).toEqualTypeOf<typeof DockThen>();
    expect(Plugin.make("mw/Quay", {}).formerNames).toEqual([]);
  });

  it("lists a name piped twice twice, and a load reads the plugin's version under it once", () => {
    const Dock = Plugin.make("mw/Dock", {
      version: 1,
      migrations: [Migrate.step(0, [])],
    }).pipe(Migrate.was("mw/Bay"), Migrate.was("mw/Bay"));
    expect(Dock.formerNames).toEqual(["mw/Bay", "mw/Bay"]);
    const save = {
      version: 0,
      plugins: { "mw/Bay": 0 },
      world: new EcsWorld().snapshot(),
    };
    expect(
      unwrap(Save.fit(App.define({ plugins: [Dock] }), save)).save.plugins
    ).toEqual({ "mw/Dock": 1 });
  });

  it.effect(
    "is refused beside the plugin it was given, as two plugins of one name, where an app is made and where a save is fitted",
    () =>
      Effect.gen(function* () {
        const DockThen = Plugin.make("mw/Dock", {});
        const Fleet = Plugin.make("mw/Fleet", { plugins: [DockThen] });
        const Dock = DockThen.pipe(Migrate.was("mw/Bay"));
        const Game = App.define({ plugins: [Fleet, Dock] });
        const twice = 'Two different plugins are both named "mw/Dock"';
        const made = yield* Effect.exit(App.make(Game));
        assert(Exit.isFailure(made) && Cause.hasDies(made.cause));
        expect(() => {
          throw Cause.squash(made.cause);
        }).toThrow(twice);
        expect(() =>
          Save.fit(Game, { version: 0, world: new EcsWorld().snapshot() })
        ).toThrow(twice);
      })
  );

  it("throws for the name it has now", () => {
    const Quay = Plugin.make("mw/Quay", {});
    expect(() => Quay.pipe(Migrate.was("mw/Quay"))).toThrow(
      'Migrate.was says "mw/Quay" was "mw/Quay", its name now.'
    );
    expect(Quay.formerNames).toEqual([]);
  });

  it("does not compile piped to anything but a plugin", () => {
    const wasOld = Migrate.was("mw/Old");
    // @ts-expect-error a component is renamed by a step's Migrate.rename
    void (() => wasOld(Old0));
    // @ts-expect-error and so is an event
    void (() => wasOld(Struck));
    // @ts-expect-error and a state
    void (() => wasOld(Phase1));
    // @ts-expect-error a game has no name to give
    void (() => wasOld(App.define({})));
    expect(wasOld(Plugin.make("mw/New", {})).formerNames).toEqual(["mw/Old"]);
  });

  it.effect(
    "is refused by `App.make`, `Session.make` and `Save.fit` when a name it had is another plugin's name, or a name another plugin had",
    () =>
      Effect.gen(function* () {
        const Bay = Plugin.make("mw/Bay", {});
        const Dock = Plugin.make("mw/Dock", {}).pipe(Migrate.was("mw/Bay"));
        const Jetty = Plugin.make("mw/Jetty", {}).pipe(Migrate.was("mw/Bay"));
        const Port = Plugin.make("mw/Port", { plugins: [Bay] });
        const save = { version: 0, world: new EcsWorld().snapshot() };
        const refusedWith = Effect.fnUntraced(function* <P extends App.Plugins>(
          Game: App.Game<readonly [], readonly [], P>,
          message: string
        ) {
          for (const made of [
            yield* Effect.exit(Effect.asVoid(App.make(Game))),
            yield* Effect.exit(
              Effect.asVoid(
                Session.make(Game, {
                  seed: 1,
                  me: "ada",
                  others: ["bo"],
                  hz: 1,
                })
              )
            ),
          ]) {
            assert(Exit.isFailure(made) && Cause.hasDies(made.cause));
            expect(() => {
              throw Cause.squash(made.cause);
            }).toThrow(message);
          }
          expect(() => Save.fit(Game, save)).toThrow(message);
        });
        const takenNameMessage =
          'Migrate.was says "mw/Dock" was "mw/Bay", another plugin\'s name now: a save\'s "mw/Bay" is that plugin.';
        yield* refusedWith(
          App.define({ plugins: [Bay, Dock] }),
          takenNameMessage
        );
        yield* refusedWith(
          App.define({ plugins: [Dock, Bay] }),
          takenNameMessage
        );
        yield* refusedWith(
          App.define({ plugins: [Port, Dock] }),
          takenNameMessage
        );
        yield* refusedWith(
          App.define({ plugins: [Dock, Port] }),
          takenNameMessage
        );
        yield* refusedWith(
          App.define({ plugins: [Dock, Jetty] }),
          'Migrate.was says both "mw/Dock" and "mw/Jetty" were "mw/Bay": a save\'s "mw/Bay" loads as one plugin.'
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
const hangarSteps = [
  Migrate.step(0, [Migrate.rename(Dock2, "mp/Bay")]),
  Migrate.step(1, [
    Migrate.to(Dock2, { map: { doors: (doors: number) => doors * 100 } }),
  ]),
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
    Migrate.step(from, [
      Migrate.edit(() => {
        ran.push(`${who} ${from}`);
      }),
    ])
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
    "makes the renames of definitions of a step first, each from the name the save held when the step started, then its other moves",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Hold = Component.define("mp/Hold", { doors: Field.u8 });
        const Hangar = Plugin.make("mp/Hangar", {
          version: 1,
          migrations: [
            Migrate.step(0, [
              Migrate.to(Dock2, {
                map: { doors: (doors: number) => doors * 100 },
              }),
              Migrate.rename(Dock2, "mp/Bay"),
              Migrate.rename(Hold, "mp/Dock"),
            ]),
          ],
        });
        expect(
          yield* doorsIn(
            yield* App.make(App.define({ plugins: [Hangar] }), { save })
          )
        ).toEqual([300, 500]);
      })
  );

  it.effect(
    "renames the fields of a definition after the definition, wherever the step lists them",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Pier = Component.define("mp/Pier", { gates: Field.u8 });
        const migrations = [
          Migrate.step(0, [
            Migrate.rename(Pier, { gates: "doors" }),
            Migrate.rename(Pier, "mp/Bay"),
          ]),
        ];
        const migrated = yield* Migrate.migrate(save, 1, migrations);
        expect(readSnapshot(migrated.world).components).toContainEqual({
          name: "mp/Pier",
          storage: "table",
          fields: [{ name: "gates", kind: "u8" }],
        });
      })
  );

  it.effect(
    "drops a name before a rename onto it, and a field before a rename onto it, wherever the step lists them",
    () =>
      Effect.gen(function* () {
        const world = new EcsWorld();
        const entity = world.spawn(
          Component.define("mo/Hp", { hp: Field.u8, points: Field.u8 }).of({
            hp: 3,
            points: 9,
          }),
          Component.define("mo/Shield", { points: Field.u8 }).of({ points: 4 })
        );
        const Shield = Component.define("mo/Shield", { points: Field.u8 });
        const migrated = yield* Migrate.migrate(
          { version: 0, world: world.snapshot() },
          1,
          [
            Migrate.step(0, [
              Migrate.rename(Shield, { points: "hp" }),
              Migrate.drop(Shield, "points"),
              Migrate.rename(Shield, "mo/Hp"),
              Migrate.drop("mo/Shield"),
            ]),
          ]
        );
        const loaded = new EcsWorld();
        loaded.load(migrated.world);
        expect(loaded.get(entity, Shield)).toEqual({ points: 3 });
      })
  );

  it.effect(
    "is refused a store the game has none for, until a step takes it out of the save by hand",
    () =>
      Effect.gen(function* () {
        const made = yield* savedByHangar0;
        const world = readSnapshot(made.world);
        world.stores.push({ name: "mp/Crane", data: 1 });
        const save = { ...made, world: writeSnapshot(world) };
        const refused = Save.fit(App.define({ plugins: [Hangar0] }), save);
        if (Exit.isSuccess(refused)) {
          throw new Error("the save loaded");
        }
        expect(String(refused.cause)).toContain(
          "A step of `Migrate.step` takes it out of `world.stores` with `Migrate.edit`."
        );
        const Game = App.define({
          plugins: [Hangar0],
          version: 1,
          migrations: [
            Migrate.step(0, [
              Migrate.edit((contents) => {
                contents.stores = contents.stores.filter(
                  (store) => store.name !== "mp/Crane"
                );
              }),
            ]),
          ],
        });
        expect(unwrap(Save.fit(Game, save)).save.version).toBe(1);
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
            Migrate.step(0, [
              Migrate.edit(() => {
                throw new Error("the save holds nothing of mp/Late");
              }),
            ]),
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
          migrations: [Migrate.step(0, [Migrate.drop("mp/Crate")])],
        });
        expect(
          yield* doorsIn(yield* App.make(Cleared, { save: left }))
        ).toEqual([300, 500]);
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
    "reads a plugin's version under its name now, or else under the first name `Migrate.was` gave it that the save lists, and runs no step of it when the save lists none",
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
        expect(steps({ "mp/Pier": 1 })).toEqual([
          "mp/Shipyard 1",
          "mp/Shipyard 2",
        ]);
        ran.length = 0;
        const unlisted = { ...save, plugins: { "mp/Keep": 0 } };
        expect(unwrap(Save.fit(Game, unlisted)).save).toBe(unlisted);
        expect(ran).toEqual([]);
      })
  );

  it.effect(
    "keeps the name it had when no step runs, in the save `Save.fit` returns and in a recording of the app, and `Save.make` and a step write its name now",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Shipyard = Plugin.make("mp/Shipyard", {}).pipe(
          Migrate.was("mp/Hangar")
        );
        const Game = App.define({ plugins: [Shipyard] });
        expect(unwrap(Save.fit(Game, save)).save).toBe(save);
        const app = yield* App.make(Game, { save });
        expect((yield* Replay.record(app)).save?.plugins).toEqual({
          "mp/Hangar": 0,
        });
        expect(unwrap(yield* Effect.exit(Save.make(app))).plugins).toEqual({
          "mp/Shipyard": 0,
        });
        const Stepped = App.define({
          plugins: [Shipyard],
          version: 1,
          migrations: [Migrate.step(0, [])],
        });
        expect(unwrap(Save.fit(Stepped, save)).save.plugins).toEqual({
          "mp/Shipyard": 0,
        });
        const stepped = yield* App.make(Stepped, { save });
        expect((yield* Replay.record(stepped)).save?.plugins).toEqual({
          "mp/Shipyard": 0,
        });
      })
  );

  it.effect(
    'written after a rename loads, as it is, into a build from before the rename, which refuses it with "newer version" once the game\'s version went up with the rename',
    () =>
      Effect.gen(function* () {
        const Sack = Component.define("mp/Sack", { weight: Field.u16 });
        const Shed = Plugin.make("mp/Shed", {
          setup: Effect.map(Commands.spawns(Sack), (commands) => {
            commands.spawn(Sack.of({ weight: 3 }));
          }),
        });
        const Before = App.define({ plugins: [Shed] });
        const old = unwrap(
          yield* Effect.exit(Save.make(yield* App.make(Before)))
        );
        const Barn = Plugin.make("mp/Barn", {
          version: 1,
          migrations: [
            Migrate.step(0, [
              Migrate.to(Sack, {
                map: { weight: (weight: number) => weight * 10 },
              }),
            ]),
          ],
        }).pipe(Migrate.was("mp/Shed"));
        const writtenAfter = Effect.fnUntraced(function* <
          P extends App.Plugins,
        >(Game: App.Game<readonly [], readonly [], P>) {
          const app = yield* App.make(Game, { save: old });
          return unwrap(yield* Effect.exit(Save.make(app)));
        });
        const weightIn = (save: Save.Save) =>
          readSnapshot(save.world).tables.find(({ components }) =>
            components.includes(Sack.name)
          )?.columns[Sack.name]?.["weight"];

        const renamed = yield* writtenAfter(App.define({ plugins: [Barn] }));
        expect(renamed.plugins).toEqual({ "mp/Barn": 1 });
        const loaded = unwrap(Save.fit(Before, renamed)).save;
        expect(loaded).toBe(renamed);
        expect(weightIn(loaded)).toEqual(Uint16Array.of(30));

        const bumped = yield* writtenAfter(
          App.define({
            plugins: [Barn],
            version: 1,
            migrations: [Migrate.step(0, [])],
          })
        );
        const { problem, message } = refusal(Save.fit(Before, bumped));
        expect({ problem, message }).toEqual({
          problem: "newer version",
          message:
            "The save was written by version 1 of the game, and this is version 0. An earlier version cannot read what a later one wrote.",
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
                  Migrate.step(0, [Migrate.to(Bay0, { insert: { doors: 1 } })]),
                ],
              },
              Game,
              save
            )
          )
        ).toEqual({
          problem: "migration failed",
          message:
            'The migration of the kit from version 0 to version 1 failed: "mp/Bay" already has a field named "doors".',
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
            Migrate.step(0, [Migrate.to(Bay0, { insert: { doors: 1 } })]),
          ],
        });
        expect(
          refused(Save.fit(App.define({ plugins: [Failing] }), save))
        ).toEqual({
          problem: "migration failed",
          message:
            'The migration of the plugin "mp/Hangar" from version 0 to version 1 failed: "mp/Bay" already has a field named "doors".',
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
    "is refused with a message that names the plugin by its name now and by the name the save lists it under",
    () =>
      Effect.gen(function* () {
        const save = yield* savedByHangar0;
        const Shipyard = Plugin.make("mp/Shipyard", {
          version: 2,
          migrations: hangarSteps,
        }).pipe(Migrate.was("mp/Hangar"));
        const { problem, message } = refusal(
          Save.fit(App.define({ plugins: [Shipyard] }), {
            ...save,
            plugins: { "mp/Hangar": 5 },
          })
        );
        expect({ problem, message }).toEqual({
          problem: "newer version",
          message:
            'The save was written by version 5 of the plugin "mp/Shipyard" listed as "mp/Hangar", and this is version 2. An earlier version cannot read what a later one wrote.',
        });
      })
  );

  it("takes in a plugin's migrations what Migrate.step makes", () => {
    const Typed = Plugin.make("mp/Typed", {
      version: 1,
      migrations: [Migrate.step(0, [])],
    });
    expectTypeOf(Typed.migrations).toEqualTypeOf<
      readonly Migrate.Migration[]
    >();
    expectTypeOf(Typed.version).toEqualTypeOf<number>();
    Plugin.make("mp/Untyped", {
      // @ts-expect-error a step is from a version, a number, as Migrate.step makes it
      migrations: [{ from: "0", moves: [] }],
    });
  });
});
