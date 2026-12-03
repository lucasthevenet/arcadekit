import { assert, describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Result,
  Scheduler,
  Schema,
} from "effect";

import { Intake } from "../src/ActionIntake.ts";
import * as Build from "../src/App/build.ts";
import { definedComponent, idOf } from "../src/Ecs/component.ts";
import {
  World as EcsWorld,
  SnapshotError,
  readSnapshot,
  writeSnapshot,
} from "../src/Ecs/index.ts";
import type { ComponentDef } from "../src/Ecs/index.ts";
import { EventBus } from "../src/EventBus.ts";
import {
  Action,
  App,
  Assets,
  Commands,
  Component,
  Driver,
  Entity,
  Event,
  Field,
  Grid,
  Migrate,
  Plugin,
  Query,
  Random,
  Replay,
  Save,
  Singleton,
  Sound,
  State,
  System,
  Test,
  Time,
  Timeline,
  Timer,
  View,
  World,
} from "../src/index.ts";
import type { JsonValue, RefCodec } from "../src/index.ts";
import { conform } from "../src/SaveConform.ts";
import { Visits } from "../src/SaveWorld.ts";
import { thrown } from "./checks.ts";

/** What one store of a save's world held. */
const stored = (save: Save.Save, name: string): unknown =>
  readSnapshot(save.world).stores.find((store) => store.name === name)?.data;

/** The actions a save's world holds, queued for the next tick. */
const queuedIn = (save: Save.Save): unknown[] =>
  (stored(save, Action.INTAKE) as { queued: unknown[] } | undefined)?.queued ??
  [];

/**
 * What a world with the stores of an app's world throws as it loads a save's
 * world by itself, with nothing fitted first, or undefined when it loads.
 */
const refusedByWorld = (bytes: Uint8Array): SnapshotError | undefined => {
  const world = new EcsWorld();
  new EventBus(world);
  world._attach(new Intake());
  world._attach(new Visits(world, () => true));
  try {
    world.load(bytes);
  } catch (error) {
    if (error instanceof SnapshotError) {
      return error;
    }
    throw error;
  }
  return undefined;
};

/** Has an effect log to `logged`, each message as its text. */
const loggingTo = (logged: string[]) =>
  Effect.provide(
    Logger.layer([
      Logger.make((entry) => {
        logged.push(String(entry.message));
      }),
    ])
  );

// --- a game with everything a save has to carry -----------------------------------

const Tally = Component.define("sv/Tally", {
  value: Field.f64,
  heard: Field.u32,
  rejections: Field.u32,
  pulses: Field.u32,
  echoes: Field.u32,
});
const Mote = Component.define("sv/Mote", {
  x: Field.f32,
  name: Field.json<string>(""),
});
const Tallies = Query.all(Tally).pipe(Query.writes(Tally));
/** The tallies, read from outside the game. */
const Counted = Query.all(Tally);
const Motes = Query.all(Mote).pipe(Query.writes(Mote));

class TooBig extends Schema.TaggedError<TooBig>()("TooBig", {}) {}
const Add = Action.define("sv/Add", {
  payload: Schema.Struct({ by: Schema.Int }),
});
const Double = Action.define("sv/Double", {
  // oxlint-disable-next-line arcadekit/no-empty-payload -- the tests enqueue it by name with {}, and expect {} in a save.
  payload: Schema.Struct({}),
  error: TooBig,
});
const Scatter = Action.define("sv/Scatter", {
  payload: Schema.Struct({ count: Schema.Int }),
});
const Pulse = Action.define("sv/Pulse");

const add = Action.handler(Add, function* ({ by }) {
  (yield* Query.View(Tallies)).each((tally) => {
    tally.value += by;
  });
});
// Doubling and adding do not commute, so the tally shows any change of order.
const double = Action.handler(Double, function* () {
  let refuse = false;
  (yield* Query.View(Tallies)).each((tally) => {
    tally.value *= 2;
    refuse = tally.value > 1e9;
  });
  if (refuse) {
    return yield* TooBig.make({});
  }
});
const scatter = Action.handler(Scatter, function* ({ count }) {
  const random = yield* Random;
  const commands = yield* Commands.spawns(Mote);
  for (let i = 0; i < count; i++) {
    commands.spawn(
      Mote.of({ x: random.next(), name: `mote ${random.int(1, 99)}` })
    );
  }
});
const pulse = Action.handler(Pulse, function* () {
  (yield* Query.View(Tallies)).each((tally) => {
    tally.pulses++;
  });
});

/** Emitted by the last system and read by the first, so it waits a tick. */
const Sounded = Event.define(
  "sv/Sounded",
  Schema.Struct({ tick: Schema.Int, at: Schema.Date })
);

let ticksRun = 0;
const Listen = System.tick("Listen", function* () {
  ticksRun++;
  const sounded = (yield* Event.Reader(Sounded)).read();
  const refused = (yield* Event.Reader(Action.Rejected)).read().length;
  (yield* Query.View(Tallies)).each((tally) => {
    for (const sound of sounded) {
      // The date is a Date here, as it was emitted: seconds since 1970.
      tally.heard += sound.at.getTime() / 1000;
    }
    tally.rejections += refused;
  });
});
const Drift = System.tick("Drift", function* () {
  const random = yield* Random;
  const commands = yield* Commands;
  (yield* Query.View(Motes)).each((mote, entity) => {
    mote.x += random.next() - 0.5;
    if (random.int(1, 12) === 1) {
      commands.despawn(entity);
    }
  });
});
/** An AI: it issues actions of its own, which wait for the next tick. */
const Bot = System.tick("Bot", function* () {
  const { tick } = yield* Time;
  const actions = yield* Action.Actions;
  if (tick % 3 === 0) {
    actions.enqueue(Add, { by: 7 });
  }
  if (tick % 4 === 0) {
    actions.enqueue(Double, {});
  }
});
const Sounding = System.tick("Sound", function* () {
  const { tick } = yield* Time;
  (yield* Event.Emitter(Sounded)).emit({ tick, at: new Date(tick * 1000) });
});
/**
 * Reads what Sounding emits on the tick it is emitted, and Listen on the next:
 * the two have read different amounts when a save is taken. Each event is
 * counted once here, so reading one again after a load would show.
 */
const Echo = System.tick("Echo", function* () {
  const echoes = (yield* Event.Reader(Sounded)).read().length;
  (yield* Query.View(Tallies)).each((tally) => {
    tally.echoes += echoes;
  });
});

let setups = 0;
/** Fires a pulse every fifth tick: what it does follows from the time. */
const Pulsing = System.tick("Pulsing", function* () {
  if ((yield* Time).tick % 5 === 0) {
    (yield* Action.Actions).enqueue(Pulse);
  }
});

const Game = Plugin.make("sv/Game", {
  systems: [Listen, Drift, Bot, Sounding, Echo, Pulsing],
  handlers: [add, double, scatter, pulse],
  setup: Effect.gen(function* () {
    setups++;
    const commands = yield* Commands.spawns(Tally, Mote);
    commands.spawn(
      Tally.of({ value: 1, heard: 0, rejections: 0, pulses: 0, echoes: 0 })
    );
    commands.spawn(Mote.of({ x: 0, name: "first" }));
  }),
});
const Played = App.define({ plugins: [Game] });
const start = { seed: 21, hashEvery: 1 } as const;

/** Each tally of a game, read from outside it. */
const talliesOf = (app: Pick<App.Any, "read">) =>
  app.read(
    Effect.gen(function* () {
      const world = yield* World;
      return (yield* Query.View(Counted))
        .entities()
        .map((e) => world.get(e, Tally));
    })
  );

type GameApp = Effect.Success<
  ReturnType<typeof App.make<[], [], [typeof Game]>>
>;

/** Moves from outside, decided by the tick alone. */
const move = Effect.fnUntraced(function* (app: GameApp, tick: number) {
  const dice = new EcsWorld({ seed: tick + 1 }).random;
  for (let n = dice.int(0, 2); n > 0; n--) {
    const choice = dice.int(1, 5);
    if (choice === 1) {
      yield* app.enqueue(Add, { by: dice.int(1, 5) });
    } else if (choice === 2) {
      yield* app.dispatch(Scatter, { count: dice.int(1, 3) });
    } else if (choice === 3) {
      yield* app.enqueueByName("sv/Double", {});
    } else if (choice === 4) {
      yield* app.dispatch(Add, { by: dice.int(1, 5) });
    } else {
      yield* app.enqueueByName("sv/Add", { by: "not a number" });
    }
  }
});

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

/** Plays `ticks` ticks, saving after tick `saveAt`. */
const record = Effect.fnUntraced(function* (ticks: number, saveAt: number) {
  const app = yield* App.make(Played, start);
  const world = yield* app.read(World);
  let save: Save.Save | undefined;
  let saved: { tick: number; elapsed: number; delta: number } | undefined;
  const hashes: number[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    if (tick === saveAt) {
      // After this tick's moves have arrived, so that some are waiting.
      yield* move(app, tick);
      save = unwrap(yield* Effect.exit(Save.make(app)));
      saved = { ...app.time };
    } else {
      yield* move(app, tick);
    }
    yield* app.tick(1 / 60);
    hashes.push(world.hash());
  }
  return {
    save: save!,
    saved: saved!,
    hashes,
    tail: yield* Replay.record(app, save!),
    tally: yield* talliesOf(app),
    time: { ...app.time },
  };
});

describe("a saved game", () => {
  it.effect("loads into a game that goes on exactly as the saved one did", () =>
    Effect.gen(function* () {
      for (const saveAt of [0, 1, 7, 30, 59]) {
        const recorded = yield* record(90, saveAt);
        const { save, saved } = recorded;
        expect(saved.tick).toBe(saveAt);
        expect(saved.delta).toBe(saveAt === 0 ? 0 : 1 / 60);
        {
          const app = yield* App.make(Played, { save, hashEvery: 1 });
          // The world holds the game's time, so the save brings it back.
          expect(app.time).toEqual(saved);
          // The log starts again.
          expect(app.actionLog).toEqual([]);
        }
        // What the game logged after the save is replayed from the save, which
        // the recording holds, against the hash checks it took after every tick.
        const app = yield* Replay.verify(recorded.tail, Played, {
          hashEvery: 1,
        });
        const world = yield* app.read(World);
        const resumed = {
          hash: world.hash(),
          tally: yield* talliesOf(app),
          time: { ...app.time },
          log: [...app.actionLog],
        };
        expect(resumed.hash).toBe(recorded.hashes.at(-1));
        expect(resumed.tally).toEqual(recorded.tally);
        expect(resumed.time.tick).toBe(90);
        expect(resumed.time.elapsed).toBeCloseTo(recorded.time.elapsed, 9);
        // Its first entry is the hash check of the state it was loaded in.
        expect(Action.isHashCheck(resumed.log[0]!)).toBe(true);
        expect(resumed.log[0]!.tick).toBe(saveAt);
      }
      // The game was a busy one: actions refused, events heard, pulses fired.
      const [tally] = (yield* record(90, 5)).tally;
      expect(tally!.rejections).toBeGreaterThan(5);
      expect(tally!.heard).toBeGreaterThan(1000);
      expect(tally!.pulses).toBeGreaterThan(10);
    })
  );

  it.effect(
    "is not given a seed as well: it holds where the random sequence had got to",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(3, 1);
        expect(
          yield* thrown(
            // @ts-expect-error a save and a seed are not given together
            App.make(Played, { save, seed: 4 })
          )
        ).toThrow(
          /App\.make was given a save and the seed 4\..* give one of the two/
        );
      })
  );

  it.effect(
    "is given as a seed or a save, as a host that loads a save if it has one gives it, and may fail as a load does",
    () =>
      Effect.gen(function* () {
        const { save, saved } = yield* record(3, 1);
        const start = (from: Save.Save | undefined) =>
          from === undefined ? { seed: 4 } : { save: from };
        const loaded = App.make(Played, start(save));
        expectTypeOf<
          Effect.Error<typeof loaded>
        >().toEqualTypeOf<Save.LoadRefused>();
        const fresh = App.make(Played, { seed: 4 });
        expectTypeOf<Effect.Error<typeof fresh>>().toEqualTypeOf<never>();
        const [again, seeded] = [yield* loaded, yield* fresh];
        expect([again.time, seeded.time.tick]).toEqual([saved, 0]);
        yield* again.close;
        yield* seeded.close;
      })
  );

  it.effect(
    "holds the actions that were waiting, the simulation's own among them, and applies them in order",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Played, { seed: 21, hashEvery: 0 });
        const world = yield* app.read(World);
        for (let i = 0; i < 12; i++) {
          yield* app.tick(1);
        }
        // Tick 12 divides by 3 and by 4: the bot has enqueued an Add and a
        // Double. Then two more arrive from outside.
        yield* app.enqueue(Add, { by: 100 });
        yield* app.enqueueByName("sv/Double", {});
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        expect(queuedIn(save)).toEqual([
          { name: "sv/Add", payload: { by: 7 } },
          { name: "sv/Double", payload: {} },
          { name: "sv/Add", payload: { by: 100 } },
          { name: "sv/Double", payload: {} },
        ]);
        yield* app.tick(1);
        const expected = world.hash();
        const other = yield* App.make(Played, { save, hashEvery: 1 });
        const itsWorld = yield* other.read(World);
        yield* other.tick(1);
        const loaded = itsWorld.hash();
        expect(loaded).toBe(expected);
      })
  );

  it.effect(
    "gives a waiting action its payload back as the value it was, not as its JSON",
    () =>
      Effect.gen(function* () {
        const stamps: unknown[] = [];
        const Stamp = Action.define("sv/Stamp", {
          payload: Schema.Struct({ at: Schema.Date, big: Schema.BigInt }),
        });
        const stamp = Action.handler(Stamp, function* ({ at, big }) {
          stamps.push([at instanceof Date && at.getTime(), typeof big, big]);
        });
        const Issue = System.tick("Issue", function* () {
          (yield* Action.Actions).enqueue(Stamp, {
            at: new Date(86_400_000),
            big: 5n,
          });
        });
        const Stamped = App.define({ systems: [Issue], handlers: [stamp] });
        const app = yield* App.make(Stamped);
        yield* app.tick(1);
        const taken = unwrap(yield* Effect.exit(Save.make(app)));
        expect(queuedIn(taken)).toEqual([
          {
            name: "sv/Stamp",
            payload: { at: "1970-01-02T00:00:00.000Z", big: "5" },
          },
        ]);
        const save = taken;
        stamps.length = 0;
        {
          const app = yield* App.make(Stamped, { save });
          yield* app.tick(1);
        }
        expect(stamps).toEqual([[86_400_000, "bigint", 5n]]);
      })
  );

  it.effect(
    "holds the events that were waiting, and how far each system had read them",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(Played, { seed: 21, hashEvery: 0 });
        const world = yield* app.read(World);
        for (let i = 0; i < 4; i++) {
          yield* app.tick(1);
        }
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        // The event of tick 4 is waiting, in the world: Echo has read it,
        // Listen has not.
        expect(stored(save, Event.STORE)).toEqual([
          {
            name: "sv/Sounded",
            waiting: [{ tick: 4, at: "1970-01-01T00:00:04.000Z" }],
            read: { Echo: 1 },
          },
        ]);
        const heard = Effect.fnUntraced(function* (of: GameApp) {
          return (yield* talliesOf(of)).map((tally) => tally?.heard);
        });
        expect(yield* heard(app)).toEqual([1 + 2 + 3]);
        yield* app.tick(1);
        yield* app.tick(1);
        const expected = yield* heard(app);
        expect(expected).toEqual([1 + 2 + 3 + 4 + 5]);
        // Loaded, Listen hears tick 4 once, on the next tick, and no more.
        const other = yield* App.make(Played, { save, hashEvery: 1 });
        const itsWorld = yield* other.read(World);
        expect((yield* other.inspect()).stores[Event.STORE]).toEqual({
          "sv/Sounded": [{ tick: 4, at: "1970-01-01T00:00:04.000Z" }],
        });
        yield* other.tick(1);
        expect(yield* heard(other)).toEqual([1 + 2 + 3 + 4]);
        yield* other.tick(1);
        expect(yield* heard(other)).toEqual(expected);
        expect(itsWorld.hash()).toBe(world.hash());
      })
  );

  it.effect("does not run setup again, and the game goes on", () =>
    Effect.gen(function* () {
      setups = 0;
      const app = yield* App.make(Played, start);
      expect(setups).toBe(1);
      yield* app.tick(1);
      const save = unwrap(yield* Effect.exit(Save.make(app)));
      {
        const app = yield* App.make(Played, { save, hashEvery: 1 });
        expect(setups).toBe(1);
        // One tally and whatever motes the game had: none spawned twice.
        expect(yield* talliesOf(app)).toHaveLength(1);
        // It goes on: on the fifth tick it fires a pulse.
        for (let i = 0; i < 6; i++) {
          yield* app.tick(1);
        }
        expect((yield* talliesOf(app)).map((tally) => tally?.pulses)).toEqual([
          1,
        ]);
      }
    })
  );

  it.effect(
    "costs the same to load after a long game as after a short one",
    () =>
      Effect.gen(function* () {
        // A save is the world as it is, and the log since: loading replays the
        // ticks after the save, however many came before it.
        const ticksToLoad = Effect.fnUntraced(function* (
          ticks: number,
          saveAt: number
        ) {
          const recorded = yield* record(ticks, saveAt);
          ticksRun = 0;
          const world = yield* (yield* Replay.verify(recorded.tail, Played, {
            hashEvery: 1,
          })).read(World);
          expect(world.hash()).toBe(recorded.hashes.at(-1));
          return ticksRun;
        });
        expect(yield* ticksToLoad(20, 10)).toBe(10);
        expect(yield* ticksToLoad(1500, 1490)).toBe(10);
      })
  );

  it.effect("goes through bytes and back", () =>
    Effect.gen(function* () {
      const recorded = yield* record(40, 20);
      const bytes = Save.encode(recorded.save);
      expect(bytes).toBeInstanceOf(Uint8Array);
      const decoded = unwrap(Save.decode(bytes));
      expect(decoded).toEqual(recorded.save);
      // It is the world's snapshot and a little text.
      expect(bytes.length).toBeLessThan(recorded.save.world.length + 600);
      // The game goes on from the save that was read as it did from the one
      // that was written.
      const { tail } = recorded;
      assert(tail.save !== undefined);
      const world = yield* (yield* Replay.verify(
        { ...tail, save: decoded },
        Played,
        {
          hashEvery: 1,
        }
      )).read(World);
      expect(world.hash()).toBe(recorded.hashes.at(-1));
      // A view into a larger buffer reads as itself.
      const padded = new Uint8Array(bytes.length + 9);
      padded.set(bytes, 5);
      expect(unwrap(Save.decode(padded.subarray(5, 5 + bytes.length)))).toEqual(
        recorded.save
      );
    })
  );

  it.effect(
    "holds the kit's version, each plugin's by name and the game's, through bytes and back",
    () =>
      Effect.gen(function* () {
        const Base = Plugin.make("sv/Base", { version: 3 });
        const Top = Plugin.make("sv/Top", { plugins: [Base] });
        const Versioned = App.define({ plugins: [Top, Game], version: 2 });
        const app = yield* App.make(Versioned, start);
        for (let tick = 0; tick < 3; tick++) {
          yield* move(app, tick);
          yield* app.tick(1 / 60);
        }
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        expect([save.version, save.kit, save.plugins]).toEqual([
          2,
          0,
          { "sv/Base": 3, "sv/Top": 0, "sv/Game": 0 },
        ]);

        const bytes = Save.encode(save);
        const view = new DataView(bytes.buffer);
        expect(view.getUint32(4, true)).toBe(5);
        expect(
          new TextDecoder().decode(
            bytes.subarray(12, 12 + view.getUint32(8, true))
          )
        ).toBe(
          '{"version":2,"kit":0,"plugins":{"sv/Base":3,"sv/Top":0,"sv/Game":0}}'
        );
        const decoded = unwrap(Save.decode(bytes));
        expect(decoded).toEqual(save);
        const fitted = unwrap(Save.fit(Versioned, decoded));
        expect(fitted.save).toBe(decoded);
        expect(fitted.changes).toEqual([]);

        const handMade: Save.Save = { version: 2, world: save.world };
        expect(unwrap(Save.decode(Save.encode(handMade)))).toEqual(handMade);
      })
  );

  it.effect(
    "holds a plugin under its name now, after a load that ran its steps from the version saved under a name it had",
    () =>
      Effect.gen(function* () {
        const Bollard = Component.define("sv/Bollard", { height: Field.u16 });
        const Pier = Plugin.make("sv/Pier", {
          version: 1,
          setup: Effect.map(Commands.spawns(Bollard), (commands) => {
            commands.spawn(Bollard.of({ height: 3 }));
          }),
        });
        const save = unwrap(
          yield* Effect.exit(
            Save.make(yield* App.make(App.define({ plugins: [Pier] })))
          )
        );
        const Wharf = Plugin.make("sv/Wharf", {
          version: 2,
          migrations: [
            Migrate.step(1, (one) => {
              one.mapField(Bollard, "height", (height: number) => height * 10);
            }),
          ],
        }).pipe(Migrate.was("sv/Pier"));
        const Now = App.define({ plugins: [Wharf] });
        const heights = (app: Pick<App.Any, "read">) =>
          app.read(
            Effect.gen(function* () {
              const world = yield* World;
              return (yield* Query.View(Query.all(Bollard)))
                .entities()
                .map((bollard) => world.get(bollard, Bollard)?.height);
            })
          );
        const app = yield* App.make(Now, { save });
        expect(yield* heights(app)).toEqual([30]);

        const bytes = Save.encode(unwrap(yield* Effect.exit(Save.make(app))));
        const view = new DataView(bytes.buffer);
        expect(
          new TextDecoder().decode(
            bytes.subarray(12, 12 + view.getUint32(8, true))
          )
        ).toBe('{"version":0,"kit":0,"plugins":{"sv/Wharf":2}}');
        const again = yield* App.make(Now, {
          save: unwrap(Save.decode(bytes)),
        });
        expect(yield* heights(again)).toEqual([30]);
      })
  );
});

describe("a game that cannot be saved as it stands", () => {
  const Blob = Component.define("sv/Blob", { v: Field.json<JsonValue>(null) });

  it.effect(
    "says which action is waiting with a payload its schema does not take",
    () =>
      Effect.gen(function* () {
        const Small = Action.define("sv/Small", {
          payload: Schema.Struct({
            n: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
          }),
        });
        const small = Action.handler(Small, function* () {});
        const Issue = System.tick("Issue", function* () {
          (yield* Action.Actions).enqueue(Small, { n: 9 });
        });
        const app = yield* App.make(
          App.define({ systems: [Issue], handlers: [small] })
        );
        yield* app.tick(1);
        expect(refusal(yield* Effect.exit(Save.make(app))).message).toMatch(
          /^Can't save the actions queued for the next tick: the action "sv\/Small" has a payload its schema does not take/
        );
      })
  );

  it.effect("says which field holds what cannot be saved", () =>
    Effect.gen(function* () {
      const Mend = Action.define("sv/Mend");
      const mend = Action.handler(Mend, function* () {
        const world = yield* World.writes(Blob);
        for (const entity of (yield* Query.View(Query.all(Blob))).entities()) {
          world.set(entity, Blob, { v: "fine" });
        }
      });
      const Spill = Plugin.make("sv/Spill", {
        setup: Effect.map(Commands.spawns(Blob), (commands) => {
          commands.spawn(
            // @ts-expect-error A function is not JSON.
            Blob.of({ v: () => 1 })
          );
        }),
      });
      const app = yield* App.make(
        App.define({ plugins: [Spill], handlers: [mend] })
      );
      expect(refusal(yield* Effect.exit(Save.make(app))).message).toContain(
        '"sv/Blob.v"'
      );
      yield* app.dispatch(Mend);
      expect(Exit.isSuccess(yield* Effect.exit(Save.make(app)))).toBe(true);
    })
  );

  it.effect("is not saved in the middle of a tick", () =>
    Effect.gen(function* () {
      let app: App.Any | undefined;
      let thrown: unknown;
      const Greedy = System.tick("Greedy", function* () {
        const saved = yield* Effect.exit(Save.make(app!));
        thrown = Exit.isFailure(saved) ? Cause.squash(saved.cause) : undefined;
      });
      const made = yield* App.make(App.define({ systems: [Greedy] }));
      app = made;
      yield* made.tick(1);
      expect(String(thrown)).toMatch(/Save\.make\(\) was called during a tick/);
    })
  );
});

describe("a save that cannot be loaded", () => {
  const load = (save: Save.Save, game: object = Played) =>
    Effect.exit(App.make(game as typeof Played, { save, hashEvery: 1 }));

  it.effect(
    "says how a component has changed since the save was taken, where a load can't fit it",
    () =>
      Effect.gen(function* () {
        // The game as it was, and as two later builds of it define the component.
        const Before = Component.define("sv/Shifting", { x: Field.f32 });
        const Then = Plugin.make("sv/Then", {
          setup: Effect.map(Commands.spawns(Before), (commands) => {
            commands.spawn(Before.of({ x: 1.5 }));
          }),
        });
        const app = yield* App.make(App.define({ plugins: [Then] }));
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        // Widened, it loads, with its value as it was.
        const Wider = Component.define("sv/Shifting", { x: Field.f64 });
        const wide = unwrap(yield* load(save, App.define({})));
        const [shifted] = (yield* wide.read(
          Query.View(Query.all(Wider))
        )).entities();
        assert(shifted !== undefined);
        expect((yield* wide.read(World)).get(shifted, Wider)).toEqual({
          x: 1.5,
        });
        // Narrowed, it is refused, and the refusal names both kinds.
        Component.define("sv/Shifting", { x: Field.u8 });
        const error = refusal(yield* load(save, App.define({})));
        expect(error.problem).toBe("component changed");
        expect(error.message).toBe(
          'The u8 field "x" of "sv/Shifting" was f32 when the snapshot was taken, and a load widens a field alone only to a kind that holds each of its values as it was. A step of `Migrate.step` converts its values with `mapField`.'
        );
      })
  );

  it.effect(
    "says that a count is no flag, where a Field.u8 became a Field.bool",
    () =>
      Effect.gen(function* () {
        const Count = Component.define("sv/Lamp", { lit: Field.u8 });
        const Then = Plugin.make("sv/LampThen", {
          setup: Effect.map(Commands.spawns(Count), (commands) => {
            commands.spawn(Count.of({ lit: 3 }));
          }),
        });
        const app = yield* App.make(App.define({ plugins: [Then] }));
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        Component.define("sv/Lamp", { lit: Field.bool });
        const error = refusal(yield* load(save, App.define({})));
        expect(error.problem).toBe("component changed");
        expect(error.message).toMatch(
          /^"sv\/Lamp\.lit" is a Field\.bool, and the snapshot holds 3 there/
        );
      })
  );

  it.effect("is refused when its world is damaged", () =>
    Effect.gen(function* () {
      const { save } = yield* record(10, 5);
      const error = refusal(
        yield* load({
          ...save,
          world: save.world.subarray(0, save.world.length - 9),
        })
      );
      expect(error).toBeInstanceOf(Save.LoadRefused);
      expect(["truncated", "corrupt"]).toContain(error.problem);
      expect(
        refusal(yield* load({ ...save, world: new Uint8Array(40) })).problem
      ).toBe("not a snapshot");
    })
  );

  it.effect(
    "is refused as bytes that are not a save, or are cut short, or damaged",
    () =>
      Effect.gen(function* () {
        const bytes = Save.encode((yield* record(10, 5)).save);
        const problem = (given: Uint8Array) =>
          refusal(Save.decode(given)).problem;
        expect(problem(new Uint8Array(0))).toBe("not a save");
        expect(problem(new TextEncoder().encode("<html>no</html>"))).toBe(
          "not a save"
        );
        expect(refusal(Save.decode(new Uint8Array(30)))).toBeInstanceOf(
          Save.LoadRefused
        );
        const newer = Uint8Array.from(bytes);
        new DataView(newer.buffer).setUint32(4, 9, true);
        expect(problem(newer)).toBe("newer format");
        const older = Uint8Array.from(bytes);
        new DataView(older.buffer).setUint32(4, 2, true);
        expect(problem(older)).toBe("older format");
        const decoded = unwrap(Save.decode(bytes));
        const headed = (text: string, format: number): Uint8Array => {
          const json = new TextEncoder().encode(text);
          const made = new Uint8Array(12 + json.length + decoded.world.length);
          made.set(bytes.subarray(0, 12));
          new DataView(made.buffer).setUint32(4, format, true);
          new DataView(made.buffer).setUint32(8, json.length, true);
          made.set(json, 12);
          made.set(decoded.world, 12 + json.length);
          return made;
        };
        // Format 3 held the length of the log that made it, which is read past,
        // and formats 3 and 4 held the game's version alone.
        for (const [text, format] of [
          ['{"version":0,"logLength":4}', 3],
          ['{"version":0}', 4],
        ] as const) {
          expect(Save.decode(headed(text, format))).toEqual(
            Exit.succeed({ version: 0, world: decoded.world })
          );
        }
        for (const text of [
          '{"version":0,"kit":-1,"plugins":{}}',
          '{"version":0,"kit":0,"plugins":{"sv/Game":0.5}}',
          '{"version":0,"kit":0,"plugins":["sv/Game"]}',
        ]) {
          expect(problem(headed(text, 5))).toBe("corrupt");
        }
        // Cut inside the text that comes before the world.
        expect(problem(bytes.subarray(0, 20))).toBe("truncated");
        // The text between the header and the world: no longer JSON, then JSON
        // of another shape, then not text at all.
        const length = new DataView(bytes.buffer).getUint32(8, true);
        const broken = Uint8Array.from(bytes);
        broken[12] = 0x78;
        expect(problem(broken)).toBe("corrupt");
        const negative = Uint8Array.from(bytes);
        const text = new TextDecoder().decode(bytes.subarray(12, 12 + length));
        expect(text).toBe('{"version":0,"kit":0,"plugins":{"sv/Game":0}}');
        negative.set(
          new TextEncoder().encode(text.replace('"version":0', '"version":-1')),
          12
        );
        expect(problem(negative)).toBe("corrupt");
        // Whole JSON that is not a save's: a member under another name.
        const reshaped = Uint8Array.from(bytes);
        reshaped.set(
          new TextEncoder().encode(text.replace('"version"', '"versiox"')),
          12
        );
        expect(problem(reshaped)).toBe("corrupt");
        const notText = Uint8Array.from(bytes);
        notText[20] = 0xff;
        expect(problem(notText)).toBe("corrupt");
        // Cut inside the world: the save's own shape is whole, and the world
        // is found short when it is loaded.
        const short = unwrap(Save.decode(bytes.subarray(0, bytes.length - 5)));
        expect(refusal(yield* load(short))).toBeInstanceOf(Save.LoadRefused);
      })
  );

  it.effect(
    "is loaded by the game with a waiting event its schema no longer takes dropped, which a world refuses by itself, naming the event",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(10, 5);
        const world = readSnapshot(save.world);
        const waiting = world.stores.find((store) => store.name === Event.STORE)
          ?.data as { name: string; waiting: unknown[] }[];
        const sounded = waiting.find((events) => events.name === "sv/Sounded");
        expect(sounded).toBeDefined();
        sounded!.waiting = [{ tick: "five", at: "x" }];
        const changed = { ...save, world: writeSnapshot(world) };
        expect(Exit.isSuccess(yield* load(changed))).toBe(true);
        const error = refusedByWorld(changed.world);
        expect(error).toBeInstanceOf(SnapshotError);
        expect(error?.problem).toBe("store changed");
        expect(error?.message).toMatch(
          /^Can't load the "sv\/Sounded" events waiting to be read: one is in a form that is no longer taken: /
        );
      })
  );

  it.effect(
    "says `Migrate.was` or a migration is what brings a save with a component this program doesn't define up to it",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(10, 5);
        const world = readSnapshot(save.world);
        world.components.push({
          name: "sv/Gone",
          storage: "table",
          fields: [],
        });
        const error = refusal(
          yield* load({ ...save, world: writeSnapshot(world) })
        );
        expect(error).toBeInstanceOf(Save.LoadRefused);
        expect(error.problem).toBe("unknown component");
        expect(error.message).toMatch(
          /"sv\/Gone", which this program doesn't define.* Its definition piped to `Migrate\.was\("sv\/Gone"\)` renames it, or a step of `Migrate\.step` removes it with `removeComponent`\.$/su
        );
      })
  );

  it.effect(
    "finds what it holds by definition, and is loaded by the game without an event this program doesn't define, which a world refuses by itself, naming it",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(10, 5);
        // No plugin lists the components or the waiting events.
        const Bare = Plugin.make("sv/Bare", {
          systems: [Listen, Drift, Bot, Sounding, Echo],
          handlers: [add, double, scatter, pulse],
        });
        const world = readSnapshot(save.world);
        const waiting = world.stores.find((store) => store.name === Event.STORE)
          ?.data as { name: string; waiting: unknown[]; read: object }[];
        expect(waiting.map((events) => events.name)).toContain("sv/Sounded");
        expect(
          Exit.isSuccess(yield* load(save, App.define({ plugins: [Bare] })))
        ).toBe(true);

        waiting.push({ name: "sv/Never", waiting: [1], read: {} });
        const renamed = { ...save, world: writeSnapshot(world) };
        expect(
          Exit.isSuccess(yield* load(renamed, App.define({ plugins: [Bare] })))
        ).toBe(true);
        const error = refusedByWorld(renamed.world);
        expect(error).toBeInstanceOf(SnapshotError);
        expect(error?.problem).toBe("store changed");
        expect(error?.message).toBe(
          'The snapshot holds an event named "sv/Never" waiting to be read, which this program doesn\'t define: it was renamed or removed since.'
        );
      })
  );
});

// --- a save written by another build of the game ------------------------------------

/** A save of a game whose one plugin's setup runs `setup`, as an earlier build wrote it. */
const savedBy = <R extends System.TickServices>(
  setup: Effect.Effect<void, never, R>
) =>
  Effect.flatMap(
    App.make(App.define({ plugins: [Plugin.make("sv/Earlier", { setup })] })),
    (app) => Effect.orDie(Save.make(app))
  );

/** A game of no plugins made from a save, or why it was refused. */
const loadedBy = (save: Save.Save) =>
  Effect.exit(App.make(App.define({}), { save }));

/** A date, saved as its milliseconds. */
const dates: RefCodec<Date> = {
  encode: (date) => date.getTime(),
  decode: (data) => new Date(data as number),
};
const launched = new Date(5000);

/** What a component holds on each entity that has it, in the order of their ids. */
const valuesIn = Effect.fnUntraced(function* (
  app: Pick<App.Any, "read">,
  def: ComponentDef
) {
  const world = yield* app.read(World);
  return (yield* app.read(Query.View(Query.all(def))))
    .entities()
    .toSorted((a, b) => idOf(a) - idOf(b))
    .map((entity) => world.get(entity, def));
});

describe("a save written by another build of the game", () => {
  it.effect(
    "gives a field the game added what a bare component holds, in a table, a sparse set and a singleton",
    () =>
      Effect.gen(function* () {
        const Ship = Component.define("sv/Ship", { x: Field.f32 });
        const Cargo = Component.define(
          "sv/Cargo",
          { kg: Field.u16 },
          { storage: "sparse" }
        );
        const Fleet = Singleton.define(
          "sv/Fleet",
          { ships: Field.u8 },
          { ships: 0 }
        );
        const save = yield* savedBy(
          Effect.gen(function* () {
            const commands = yield* Commands.spawns(Ship, Cargo);
            commands.spawn(Ship.of({ x: 1 }));
            commands.spawn(Ship.of({ x: 2 }), Cargo.of({ kg: 300 }));
            (yield* Singleton.Write(Fleet)).ships = 2;
          })
        );
        // The next build gives each of them a field more.
        const ShipNow = Component.define("sv/Ship", {
          x: Field.f32,
          fuel: Field.f64,
          name: Field.json<string>("unnamed"),
          pilot: Field.entity,
          docked: Field.bool,
          built: Field.ref(dates, launched),
          hull: Field.array(Field.u8, 3),
          cache: Field.transient<object>(),
        });
        const CargoNow = Component.define(
          "sv/Cargo",
          { kg: Field.u16, sealed: Field.bool },
          { storage: "sparse", initial: { kg: 0, sealed: true } }
        );
        const FleetNow = Singleton.define(
          "sv/Fleet",
          { ships: Field.u8, flag: Field.json<string>("blue") },
          { ships: 0, flag: "blue" }
        );
        const app = unwrap(yield* loadedBy(save));
        const bare = {
          fuel: 0,
          name: "unnamed",
          pilot: Entity.none,
          docked: false,
          built: launched,
          hull: Uint8Array.of(0, 0, 0),
          cache: undefined,
        };
        expect(yield* valuesIn(app, ShipNow)).toEqual([
          { x: 1, ...bare },
          { x: 2, ...bare },
        ]);
        expect(yield* valuesIn(app, CargoNow)).toEqual([
          { kg: 300, sealed: true },
        ]);
        expect({ ...(yield* app.read(Singleton.Read(FleetNow))) }).toEqual({
          ships: 2,
          flag: "blue",
        });
      })
  );

  it.effect(
    "drops a field the game removed, and keeps the values of the others",
    () =>
      Effect.gen(function* () {
        const Crate = Component.define("sv/Crate", {
          x: Field.f32,
          y: Field.f32,
          label: Field.json<string>(""),
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Crate), (commands) => {
            commands.spawn(Crate.of({ x: 1, y: 2, label: "a" }));
            commands.spawn(Crate.of({ x: 3, y: 4, label: "b" }));
          })
        );
        const CrateNow = Component.define("sv/Crate", {
          x: Field.f32,
          label: Field.json<string>(""),
        });
        const app = unwrap(yield* loadedBy(save));
        const kept = [
          { x: 1, label: "a" },
          { x: 3, label: "b" },
        ];
        expect(yield* valuesIn(app, CrateNow)).toEqual(kept);
        // Loaded in place, as App.make loads it.
        yield* app.tick(1 / 60);
        yield* Save.load(app, save);
        expect(app.time.tick).toBe(0);
        expect(yield* valuesIn(app, CrateNow)).toEqual(kept);
      })
  );

  it.effect("keeps the values of fields the game put in another order", () =>
    Effect.gen(function* () {
      const Barrel = Component.define("sv/Barrel", {
        x: Field.f32,
        y: Field.i32,
        label: Field.json<string>(""),
      });
      const save = yield* savedBy(
        Effect.map(Commands.spawns(Barrel), (commands) => {
          commands.spawn(Barrel.of({ x: 1.5, y: -2, label: "a" }));
          commands.spawn(Barrel.of({ x: 3.5, y: -4, label: "b" }));
        })
      );
      const BarrelNow = Component.define("sv/Barrel", {
        label: Field.json<string>(""),
        y: Field.i32,
        x: Field.f32,
      });
      const app = unwrap(yield* loadedBy(save));
      const values = yield* valuesIn(app, BarrelNow);
      expect(values).toEqual([
        { label: "a", y: -2, x: 1.5 },
        { label: "b", y: -4, x: 3.5 },
      ]);
      expect(Object.keys(values[0]!)).toEqual(["label", "y", "x"]);
    })
  );

  it.effect(
    "widens a number field to a kind that holds every value of the old one, and refuses any other",
    () =>
      Effect.gen(function* () {
        // Each number kind, its column, and what it holds at its edges.
        const numbers = {
          u8: { field: Field.u8, column: Uint8Array, edges: [0, 255] },
          u16: { field: Field.u16, column: Uint16Array, edges: [0, 65_535] },
          u32: {
            field: Field.u32,
            column: Uint32Array,
            edges: [0, 4_294_967_295],
          },
          i32: {
            field: Field.i32,
            column: Int32Array,
            edges: [-2_147_483_648, 2_147_483_647],
          },
          f32: {
            field: Field.f32,
            column: Float32Array,
            edges: [Math.fround(0.1), -0, Number.NaN, -Infinity, 2 ** 127],
          },
          f64: { field: Field.f64, column: Float64Array, edges: [0.1, -1e300] },
        };
        const kinds = Object.keys(numbers) as (keyof typeof numbers)[];
        for (const from of kinds) {
          const { edges } = numbers[from];
          for (const to of kinds.filter((kind) => kind !== from)) {
            const name = `sv/Gauge/${from}/${to}` as const;
            const Then = Component.define(name, {
              level: numbers[from].field,
            });
            const save = yield* savedBy(
              Effect.map(Commands.spawns(Then), (commands) => {
                for (const level of edges) {
                  commands.spawn(Then.of({ level }));
                }
              })
            );
            const Now = Component.define(name, { level: numbers[to].field });
            const loaded = yield* loadedBy(save);
            // A kind holds every value of another when it holds each edge.
            if (
              edges.every((level) =>
                Object.is(numbers[to].column.of(level)[0], level)
              )
            ) {
              const levels = (yield* valuesIn(unwrap(loaded), Now)).map(
                (value) => value?.level
              );
              expect(levels, `${from} to ${to}`).toEqual(edges);
            } else {
              const error = refusal(loaded);
              expect(error.problem, `${from} to ${to}`).toBe(
                "component changed"
              );
              expect(error.message).toBe(
                `The ${to} field "level" of "${name}" was ${from} when the snapshot was taken, and a load widens a field alone only to a kind that holds each of its values as it was. A step of \`Migrate.step\` converts its values with \`mapField\`.`
              );
            }
          }
        }
        // An entity is no number to the game, either way.
        for (const [from, to] of [
          [Field.entity, Field.f64],
          [Field.f64, Field.entity],
        ] as const) {
          const name = `sv/Hunter/${from.kind}` as const;
          const Then = Component.define(name, { target: from });
          const save = yield* savedBy(
            Effect.map(Commands.spawns(Then), (commands) => {
              commands.spawn(Then);
            })
          );
          Component.define(name, { target: to });
          expect(refusal(yield* loadedBy(save)).message).toMatch(
            new RegExp(
              `^The ${to.kind} field "target" of "${name}" was ${from.kind} when`,
              "u"
            )
          );
        }
      })
  );

  it.effect("widens a Field.array, and refuses one of another length", () =>
    Effect.gen(function* () {
      const Track = Component.define("sv/Track", {
        marks: Field.array(Field.f32, 2),
      });
      const save = yield* savedBy(
        Effect.map(Commands.spawns(Track), (commands) => {
          commands.spawn(Track.of({ marks: Float32Array.of(0.5, -0.25) }));
        })
      );
      const Wide = Component.define("sv/Track", {
        marks: Field.array(Field.f64, 2),
      });
      expect(yield* valuesIn(unwrap(yield* loadedBy(save)), Wide)).toEqual([
        { marks: Float64Array.of(0.5, -0.25) },
      ]);
      Component.define("sv/Track", { marks: Field.array(Field.f64, 3) });
      const error = refusal(yield* loadedBy(save));
      expect(error.problem).toBe("component changed");
      expect(error.message).toBe(
        'The f64[3] field "marks" of "sv/Track" was f32[2] when the snapshot was taken, and a load changes the length of no Field.array alone. A step of `Migrate.step` converts its values with `mapField`.'
      );
    })
  );

  it.effect(
    "refuses a field dropped beside one added of its kind, which a rename would leave",
    () =>
      Effect.gen(function* () {
        const Probe = Component.define("sv/Probe", {
          x: Field.f32,
          y: Field.f32,
          note: Field.json<string>(""),
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Probe), (commands) => {
            commands.spawn(Probe.of({ x: 1, y: 2, note: "here" }));
          })
        );
        Component.define("sv/Probe", {
          x: Field.f32,
          z: Field.f32,
          note: Field.json<string>(""),
        });
        const error = refusal(yield* loadedBy(save));
        expect(error.problem).toBe("component changed");
        expect(error.message).toBe(
          '"sv/Probe" has a field "z" that the snapshot doesn\'t hold, and no longer has its field "y", both f32: a load can\'t tell a renamed field from one removed and one added. The field "z" piped to `Migrate.was("y")` renames it, or a step of `Migrate.step` removes the old one with `removeField`.'
        );
        // Of another kind, the one is dropped and the other added.
        const ProbeNow = Component.define("sv/Probe", {
          x: Field.f32,
          z: Field.f64,
          note: Field.json<string>(""),
        });
        expect(
          yield* valuesIn(unwrap(yield* loadedBy(save)), ProbeNow)
        ).toEqual([{ x: 1, z: 0, note: "here" }]);
      })
  );

  it.effect(
    "refuses a singleton's field dropped beside one added of its kind, as a component's",
    () =>
      Effect.gen(function* () {
        const Tide = Singleton.define(
          "sv/Tide",
          { low: Field.f32 },
          { low: 0 }
        );
        const save = yield* savedBy(
          Effect.map(Singleton.Write(Tide), (tide) => {
            tide.low = 1;
          })
        );
        Singleton.define("sv/Tide", { ebb: Field.f32 }, { ebb: 0 });
        const error = refusal(yield* loadedBy(save));
        expect(error.problem).toBe("component changed");
        expect(error.message).toBe(
          '"sv/Tide" has a field "ebb" that the snapshot doesn\'t hold, and no longer has its field "low", both f32: a load can\'t tell a renamed field from one removed and one added. The field "ebb" piped to `Migrate.was("low")` renames it, or a step of `Migrate.step` removes the old one with `removeField`.'
        );
      })
  );

  it.effect(
    "renames a field saved under a name `Migrate.was` gives, with its values, in a table and a sparse set, and warns of it",
    () =>
      Effect.gen(function* () {
        const Hauler = Component.define("sv/Hauler", {
          x: Field.f32,
          armor: Field.f64,
          label: Field.json<string>(""),
        });
        const Crew = Component.define(
          "sv/Crew",
          { heads: Field.u8 },
          { storage: "sparse" }
        );
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Hauler, Crew), (commands) => {
            commands.spawn(Hauler.of({ x: 1, armor: 0.5, label: "a" }));
            commands.spawn(
              Hauler.of({ x: 2, armor: 0.25, label: "b" }),
              Crew.of({ heads: 3 })
            );
          })
        );
        const HaulerNow = Component.define("sv/Hauler", {
          x: Field.f32,
          shield: Field.f64.pipe(Migrate.was("armor")),
          title: Field.json<string>("").pipe(Migrate.was("label")),
        });
        const CrewNow = Component.define(
          "sv/Crew",
          { size: Field.u8.pipe(Migrate.was("heads")) },
          { storage: "sparse" }
        );
        const logged: string[] = [];
        const app = unwrap(yield* loadedBy(save).pipe(loggingTo(logged)));
        expect(yield* valuesIn(app, HaulerNow)).toEqual([
          { x: 1, shield: 0.5, title: "a" },
          { x: 2, shield: 0.25, title: "b" },
        ]);
        expect(yield* valuesIn(app, CrewNow)).toEqual([{ size: 3 }]);
        expect(logged).toEqual([
          'The save differs from the game, and the load fitted it: "sv/Crew.heads" was renamed "size", by `Migrate.was`; "sv/Hauler.armor" was renamed "shield", by `Migrate.was`; "sv/Hauler.label" was renamed "title", by `Migrate.was`.',
        ]);
      })
  );

  it.effect(
    "renames a singleton's field by `Migrate.was`, with its value",
    () =>
      Effect.gen(function* () {
        const Level = Singleton.define(
          "sv/Level",
          { depth: Field.u8 },
          { depth: 0 }
        );
        const save = yield* savedBy(
          Effect.map(Singleton.Write(Level), (level) => {
            level.depth = 7;
          })
        );
        const LevelNow = Singleton.define(
          "sv/Level",
          { floor: Field.u8.pipe(Migrate.was("depth")) },
          { floor: 0 }
        );
        expect(unwrap(Save.fit(App.define({}), save)).changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "sv/Level",
            from: "depth",
            to: "floor",
          },
        ]);
        const app = unwrap(yield* loadedBy(save));
        expect({ ...(yield* app.read(Singleton.Read(LevelNow))) }).toEqual({
          floor: 7,
        });
      })
  );

  it.effect(
    "renames a relation's own field by `Migrate.was`, and keeps its target",
    () =>
      Effect.gen(function* () {
        const Tow = Component.relation("sv/Tow", {
          onTargetDespawn: "remove",
          fields: { rope: Field.f32 },
        });
        const playing = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("sv/Towing", {
                setup: Effect.map(Commands.spawns(Tow), (commands) => {
                  const target = commands.spawn();
                  commands.spawn(Tow.of({ target, rope: 4 }));
                }),
              }),
            ],
          })
        );
        const [holder] = (yield* playing.read(
          Query.View(Query.all(Tow))
        )).entities();
        const { target } = (yield* playing.read(World)).get(holder!, Tow)!;
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        const TowNow = Component.relation("sv/Tow", {
          onTargetDespawn: "remove",
          fields: { cable: Field.f32.pipe(Migrate.was("rope")) },
        });
        expect(yield* valuesIn(unwrap(yield* loadedBy(save)), TowNow)).toEqual([
          { target, cable: 4 },
        ]);
      })
  );

  it.effect(
    "loads the saves of each name `Migrate.was` gives a field, and of two in one save, the first in the save's order",
    () =>
      Effect.gen(function* () {
        const Lamp = Component.define("sv/Lamp", { glow: Field.u8 });
        const first = yield* savedBy(
          Effect.map(Commands.spawns(Lamp), (commands) => {
            commands.spawn(Lamp.of({ glow: 1 }));
          })
        );
        const Lit = Component.define("sv/Lamp", { light: Field.u8 });
        const second = yield* savedBy(
          Effect.map(Commands.spawns(Lit), (commands) => {
            commands.spawn(Lit.of({ light: 2 }));
          })
        );
        const Both = Component.define("sv/Lamp", {
          glow: Field.u8,
          light: Field.u8,
        });
        const both = yield* savedBy(
          Effect.map(Commands.spawns(Both), (commands) => {
            commands.spawn(Both.of({ glow: 3, light: 4 }));
          })
        );
        const LampNow = Component.define("sv/Lamp", {
          shine: Field.u8.pipe(Migrate.was("light", "glow")),
        });
        const renamed = (from: string): Save.Change => ({
          _tag: "FieldRenamed",
          component: "sv/Lamp",
          from,
          to: "shine",
        });
        const Game = App.define({});
        expect(unwrap(Save.fit(Game, first)).changes).toEqual([
          renamed("glow"),
        ]);
        expect(unwrap(Save.fit(Game, second)).changes).toEqual([
          renamed("light"),
        ]);
        expect(unwrap(Save.fit(Game, both)).changes).toEqual([
          renamed("glow"),
          { _tag: "FieldDropped", component: "sv/Lamp", field: "light" },
        ]);
        for (const [save, shine] of [
          [first, 1],
          [second, 2],
          [both, 3],
        ] as const) {
          expect(
            yield* valuesIn(unwrap(yield* loadedBy(save)), LampNow)
          ).toEqual([{ shine }]);
        }
      })
  );

  it.effect(
    "drops a field saved under a name `Migrate.was` gives when the save holds the field under its own name",
    () =>
      Effect.gen(function* () {
        const Sail = Component.define("sv/Sail", {
          cloth: Field.u8,
          canvas: Field.u8,
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Sail), (commands) => {
            commands.spawn(Sail.of({ cloth: 1, canvas: 2 }));
          })
        );
        const SailNow = Component.define("sv/Sail", {
          canvas: Field.u8.pipe(Migrate.was("cloth")),
        });
        expect(unwrap(Save.fit(App.define({}), save)).changes).toEqual([
          { _tag: "FieldDropped", component: "sv/Sail", field: "cloth" },
        ]);
        expect(yield* valuesIn(unwrap(yield* loadedBy(save)), SailNow)).toEqual(
          [{ canvas: 2 }]
        );
      })
  );

  it.effect(
    "lists a transient field `Migrate.was` gives an old name as renamed, where the load would list it dropped and added, and holds no value in it",
    () =>
      Effect.gen(function* () {
        const Flag = Component.define("sv/Flag", {
          mast: Field.u8,
          cloth: Field.transient<string>(),
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Flag), (commands) => {
            commands.spawn(Flag.of({ mast: 4, cloth: "red" }));
          })
        );
        Component.define("sv/Flag", {
          mast: Field.u8,
          banner: Field.transient<string>(),
        });
        expect(unwrap(Save.fit(App.define({}), save)).changes).toEqual([
          { _tag: "FieldDropped", component: "sv/Flag", field: "cloth" },
          { _tag: "FieldAdded", component: "sv/Flag", field: "banner" },
        ]);
        const FlagNow = Component.define("sv/Flag", {
          mast: Field.u8,
          banner: Field.transient<string>().pipe(Migrate.was("cloth")),
        });
        expect(unwrap(Save.fit(App.define({}), save)).changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "sv/Flag",
            from: "cloth",
            to: "banner",
          },
        ]);
        expect(yield* valuesIn(unwrap(yield* loadedBy(save)), FlagNow)).toEqual(
          [{ mast: 4, banner: undefined }]
        );
      })
  );

  it("is refused where it is defined when `Migrate.was` gives the name of one of its fields, or one name to two fields", () => {
    expect(() =>
      Component.define("sv/Deck", {
        a: Field.f32.pipe(Migrate.was("b")),
        b: Field.f32,
      })
    ).toThrow(
      'Migrate.was says "sv/Deck.a" was "b", a field of "sv/Deck" now: a save\'s "b" is that field.'
    );
    expect(() =>
      Component.define("sv/Deck", {
        a: Field.f32.pipe(Migrate.was("old")),
        b: Field.f32.pipe(Migrate.was("older", "old")),
      })
    ).toThrow(
      'Migrate.was says both "sv/Deck.a" and "sv/Deck.b" were "old": a save\'s "old" loads as one field.'
    );
    expect(() =>
      Component.relation("sv/Line", {
        onTargetDespawn: "remove",
        fields: { slack: Field.f32.pipe(Migrate.was("target")) },
      })
    ).toThrow(
      'Migrate.was says "sv/Line.slack" was "target", a field of "sv/Line" now: a save\'s "target" is that field.'
    );
    expect(() =>
      Singleton.define(
        "sv/Mark",
        { at: Field.f32.pipe(Migrate.was("at")) },
        { at: 0 }
      )
    ).toThrow(
      'Migrate.was says "sv/Mark.at" was "at", a field of "sv/Mark" now: a save\'s "at" is that field.'
    );
  });

  it.effect("is no part of what a save holds or of the world's hash", () =>
    Effect.gen(function* () {
      const playedWith = (Raft: ComponentDef<{ logs: typeof Field.u8 }>) =>
        Effect.gen(function* () {
          const app = yield* App.make(
            App.define({
              plugins: [
                Plugin.make("sv/Rafts", {
                  setup: Effect.map(Commands.spawns(Raft), (commands) => {
                    commands.spawn(Raft.of({ logs: 5 }));
                  }),
                }),
              ],
            })
          );
          return {
            hash: (yield* app.read(World)).hash(),
            save: Save.encode(yield* Effect.orDie(Save.make(app))),
          };
        });
      const plain = yield* playedWith(
        Component.define("sv/Raft", { logs: Field.u8 })
      );
      const aliased = yield* playedWith(
        Component.define("sv/Raft", {
          logs: Field.u8.pipe(Migrate.was("planks", "boards")),
        })
      );
      expect(aliased).toEqual(plain);
      const renamed = yield* playedWith(
        Component.define("sv/Raft", { logs: Field.u8 }).pipe(
          Migrate.was("sv/Float", "sv/Pontoon")
        )
      );
      expect(renamed).toEqual(plain);
    })
  );

  it.effect(
    "is no part of what a save holds or of the world's hash, given an event, an action or a state",
    () =>
      Effect.gen(function* () {
        const playedWith = (
          Rowed: Event.Event<{ readonly strokes: number }>,
          Row: Action.Action<"sr/Row", { readonly strokes: number }>,
          Tide: State.State<"in" | "out", "sr/Tide">
        ) =>
          Effect.gen(function* () {
            const Oar = Component.define("sr/Oar", { n: Field.u8 });
            const app = yield* App.make(
              App.define({
                plugins: [
                  Plugin.make("sr/Rowing", {
                    setup: Effect.gen(function* () {
                      const out = State.scoped(Tide, "out");
                      (yield* Commands.spawns(Oar, out)).spawn(
                        Oar.of({ n: 1 }),
                        out
                      );
                      (yield* State.Setter(Tide)).set("out");
                    }),
                    systems: [
                      System.tick("sr/Stroke", function* () {
                        (yield* Event.Emitter(Rowed)).emit({ strokes: 2 });
                      }),
                    ],
                    handlers: [Action.handler(Row, function* () {})],
                  }),
                ],
              })
            );
            yield* app.tick(1);
            yield* app.enqueue(Row, { strokes: 3 });
            return {
              hash: (yield* app.read(World)).hash(),
              save: Save.encode(yield* Effect.orDie(Save.make(app))),
            };
          });
        const strokes = Schema.Struct({ strokes: Schema.Int });
        const defined = () =>
          [
            Event.define("sr/Rowed", strokes),
            Action.define("sr/Row", { payload: strokes }),
            State.define("sr/Tide", ["in", "out"]),
          ] as const;
        const plain = yield* playedWith(...defined());
        const [Rowed, Row, Tide] = defined();
        const renamed = yield* playedWith(
          Rowed.pipe(Migrate.was("sr/Paddled")),
          Row.pipe(Migrate.was("sr/Paddle")),
          Tide.pipe(Migrate.was("sr/Ebb"))
        );
        expect(renamed).toEqual(plain);
      })
  );

  it.effect(
    "renames a component, a relation, a tag and a singleton saved under a name `Migrate.was` gives, with their data, and warns of it",
    () =>
      Effect.gen(function* () {
        const Barque = Component.define("sv/Barque", { x: Field.f32 });
        const Tether = Component.relation("sv/Tether", {
          onTargetDespawn: "remove",
        });
        const Moored = Component.tag("sv/Moored");
        const Season = Singleton.define(
          "sv/Season",
          { month: Field.u8 },
          { month: 0 }
        );
        const save = yield* savedBy(
          Effect.gen(function* () {
            const commands = yield* Commands.spawns(Barque, Tether, Moored);
            const target = commands.spawn(Barque.of({ x: 1 }));
            commands.spawn(Barque.of({ x: 2 }), Tether.of({ target }), Moored);
            (yield* Singleton.Write(Season)).month = 4;
          })
        );
        const Brig = Component.define("sv/Brig", { x: Field.f32 }).pipe(
          Migrate.was("sv/Barque")
        );
        const Leash = Component.relation("sv/Leash", {
          onTargetDespawn: "remove",
        }).pipe(Migrate.was("sv/Tether"));
        const Docked = Component.tag("sv/Docked").pipe(
          Migrate.was("sv/Moored")
        );
        const Era = Singleton.define(
          "sv/Era",
          { month: Field.u8 },
          { month: 0 }
        ).pipe(Migrate.was("sv/Season"));
        expect(unwrap(Save.fit(App.define({}), save)).changes).toEqual([
          { _tag: "ComponentRenamed", from: "sv/Barque", to: "sv/Brig" },
          { _tag: "ComponentRenamed", from: "sv/Moored", to: "sv/Docked" },
          { _tag: "ComponentRenamed", from: "sv/Season", to: "sv/Era" },
          { _tag: "ComponentRenamed", from: "sv/Tether", to: "sv/Leash" },
        ]);
        const logged: string[] = [];
        const app = unwrap(yield* loadedBy(save).pipe(loggingTo(logged)));
        const world = yield* app.read(World);
        const [holder] = (yield* app.read(
          Query.View(Query.all(Leash).pipe(Query.with(Docked)))
        )).entities();
        expect(world.get(world.get(holder!, Leash)!.target, Brig)).toEqual({
          x: 1,
        });
        expect(yield* valuesIn(app, Brig)).toEqual([{ x: 1 }, { x: 2 }]);
        expect({ ...(yield* app.read(Singleton.Read(Era))) }).toEqual({
          month: 4,
        });
        expect(logged).toEqual([
          'The save differs from the game, and the load fitted it: "sv/Barque" was renamed "sv/Brig", by `Migrate.was`; "sv/Moored" was renamed "sv/Docked", by `Migrate.was`; "sv/Season" was renamed "sv/Era", by `Migrate.was`; "sv/Tether" was renamed "sv/Leash", by `Migrate.was`.',
        ]);
      })
  );

  it.effect(
    "renames a component and its field that `Migrate.was` renamed together, whether or not a step ran",
    () =>
      Effect.gen(function* () {
        const Ketch = Component.define("sv/Ketch", { sail: Field.f32 });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Ketch), (commands) => {
            commands.spawn(Ketch.of({ sail: 1.5 }));
          })
        );
        const Yawl = Component.define("sv/Yawl", {
          canvas: Field.f32.pipe(Migrate.was("sail")),
        }).pipe(Migrate.was("sv/Ketch"));
        for (const Game of [
          App.define({}),
          App.define({ version: 1, migrations: [Migrate.step(0, () => {})] }),
        ]) {
          expect(unwrap(Save.fit(Game, save)).changes).toEqual([
            { _tag: "ComponentRenamed", from: "sv/Ketch", to: "sv/Yawl" },
            {
              _tag: "FieldRenamed",
              component: "sv/Yawl",
              from: "sail",
              to: "canvas",
            },
          ]);
          const app = unwrap(yield* Effect.exit(App.make(Game, { save })));
          expect(yield* valuesIn(app, Yawl)).toEqual([{ canvas: 1.5 }]);
        }
      })
  );

  it.effect(
    "loads the saves of each name `Migrate.was` gives a component, and refuses one that holds two names that load as one, whether or not a step ran, until a step removes one",
    () =>
      Effect.gen(function* () {
        const Scow = Component.define("sv/Scow", { oars: Field.u8 });
        const Wherry = Component.define("sv/Wherry", { oars: Field.u8 });
        const Lighter = Component.define("sv/Lighter", { oars: Field.u8 });
        const spawning = (...defs: ComponentDef<{ oars: typeof Field.u8 }>[]) =>
          savedBy(
            Effect.map(Commands.spawns(...defs), (commands) => {
              defs.forEach((def, at) => {
                commands.spawn(def.of({ oars: at + 1 }));
              });
            })
          );
        const scow = yield* spawning(Scow);
        const wherry = yield* spawning(Wherry);
        const both = yield* spawning(Scow, Wherry);
        const held = yield* spawning(Lighter, Scow);
        const LighterNow = Component.define("sv/Lighter", {
          oars: Field.u8,
        }).pipe(Migrate.was("sv/Scow", "sv/Wherry"));
        for (const save of [scow, wherry]) {
          const app = unwrap(yield* loadedBy(save));
          expect(yield* valuesIn(app, LighterNow)).toEqual([{ oars: 1 }]);
        }
        const stepping = (step: (contents: Migrate.Contents) => void) =>
          App.define({ version: 1, migrations: [Migrate.step(0, step)] });
        for (const [save, first, second] of [
          [both, "sv/Scow", "sv/Wherry"],
          [held, "sv/Lighter", "sv/Scow"],
        ] as const) {
          for (const Game of [App.define({}), stepping(() => {})]) {
            const error = refusal(Save.fit(Game, save));
            expect([error.problem, error.message]).toEqual([
              "component changed",
              `The save holds both "${first}" and "${second}", which load as "sv/Lighter" by \`Migrate.was\`: a load can't tell which to keep. A step of \`Migrate.step\` removes one with \`removeComponent\`.`,
            ]);
          }
          const Removing = stepping((contents) => {
            contents.removeComponent(first);
          });
          const app = unwrap(yield* Effect.exit(App.make(Removing, { save })));
          expect(yield* valuesIn(app, LighterNow)).toEqual([{ oars: 2 }]);
        }
      })
  );

  it.effect(
    "renames an event, an action and a state saved under a name `Migrate.was` gives, with what each carries, and warns of it",
    () =>
      Effect.gen(function* () {
        const Rang = Event.define(
          "sr/Rang",
          Schema.Struct({ peal: Schema.Int })
        );
        const Toll = Action.define("sr/Toll", {
          payload: Schema.Struct({ times: Schema.Int }),
        });
        const Watch = State.define("sr/Watch", ["day", "night"]);
        const Lamp = Component.define("sr/Lamp", { lit: Field.u8 });
        const playing = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("sr/Belfry", {
                setup: Effect.gen(function* () {
                  const night = State.scoped(Watch, "night");
                  const commands = yield* Commands.spawns(Lamp, night);
                  commands.spawn(Lamp.of({ lit: 1 }), night);
                  commands.spawn(Lamp.of({ lit: 2 }), night);
                  (yield* State.Setter(Watch)).set("night");
                }),
                systems: [
                  System.tick("sr/Ring", function* () {
                    (yield* Event.Emitter(Rang)).emit({ peal: 3 });
                  }),
                  System.tick("sr/Hear", function* () {
                    (yield* Event.Reader(Rang)).read();
                  }),
                ],
                handlers: [Action.handler(Toll, function* () {})],
              }),
            ],
          })
        );
        yield* playing.tick(1);
        yield* playing.enqueue(Toll, { times: 2 });
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        expect(stored(save, Event.STORE)).toEqual([
          { name: "sr/Rang", waiting: [{ peal: 3 }], read: { "sr/Hear": 1 } },
        ]);

        const Pealed = Event.define(
          "sr/Pealed",
          Schema.Struct({ peal: Schema.Int })
        ).pipe(Migrate.was("sr/Rang"));
        const Strike = Action.define("sr/Strike", {
          payload: Schema.Struct({ times: Schema.Int }),
        }).pipe(Migrate.was("sr/Toll"));
        const Vigil = State.define("sr/Vigil", ["day", "night"]).pipe(
          Migrate.was("sr/Watch")
        );
        const Dawn = Action.define("sr/Dawn");
        const heard: Record<string, number[]> = {};
        const hearing = (name: string) =>
          System.tick(name, function* () {
            for (const { peal } of (yield* Event.Reader(Pealed)).read()) {
              (heard[name] ??= []).push(peal);
            }
          });
        const struck: number[] = [];
        const Later = App.define({
          systems: [hearing("sr/Hear"), hearing("sr/Late")],
          handlers: [
            Action.handler(Strike, function* ({ times }) {
              struck.push(times);
            }),
            Action.handler(Dawn, function* () {
              (yield* State.Setter(Vigil)).set("day");
            }),
          ],
        });
        expect(unwrap(Save.fit(Later, save)).changes).toEqual([
          { _tag: "StateRenamed", from: "sr/Watch", to: "sr/Vigil" },
          { _tag: "EventRenamed", from: "sr/Rang", to: "sr/Pealed" },
          { _tag: "ActionRenamed", from: "sr/Toll", to: "sr/Strike" },
        ]);
        const logged: string[] = [];
        const app = yield* App.make(Later, { save }).pipe(loggingTo(logged));
        expect(logged).toEqual([
          'The save differs from the game, and the load fitted it: the state "sr/Watch" was renamed "sr/Vigil", by `Migrate.was`; the event "sr/Rang" was renamed "sr/Pealed", by `Migrate.was`; the action "sr/Toll" was renamed "sr/Strike", by `Migrate.was`.',
        ]);
        expect((yield* app.read(State.Reader(Vigil))).value).toBe("night");
        expect(yield* valuesIn(app, Lamp)).toEqual([{ lit: 1 }, { lit: 2 }]);
        yield* app.tick(1);
        // The reader that had read the waiting event goes on from where it
        // was, and the other reads it.
        expect(heard).toEqual({ "sr/Late": [3] });
        expect(struck).toEqual([2]);
        // The lamps are the state's still: leaving its value takes them.
        yield* app.dispatch(Dawn);
        yield* app.tick(1);
        expect(yield* valuesIn(app, Lamp)).toEqual([]);
      })
  );

  it.effect(
    "keeps the events waiting under a name `Migrate.was` gives, which it drops as an event's the game no longer defines until then, with each reader's place",
    () =>
      Effect.gen(function* () {
        const Tolled = Event.define(
          "sr/Tolled",
          Schema.Struct({ at: Schema.Int })
        );
        const save = yield* savedBy(
          Effect.map(Event.Emitter(Tolled), (tolled) => {
            tolled.emit({ at: 0 });
          })
        );
        // As a build that named the event otherwise wrote it.
        const contents = readSnapshot(save.world);
        contents.stores = contents.stores.map((store) =>
          store.name === Event.STORE
            ? {
                name: store.name,
                data: [
                  {
                    name: "sr/Bong",
                    waiting: [{ at: 1 }, { at: 2 }, { at: 3 }],
                    read: { "sr/Listen": 2 },
                  },
                ],
              }
            : store
        );
        const older = { ...save, world: writeSnapshot(contents) };
        expect(unwrap(Save.fit(App.define({}), older)).changes).toEqual([
          { _tag: "EventDropped", event: "sr/Bong", count: 3 },
        ]);
        Tolled.pipe(Migrate.was("sr/Bong"));
        const fitted = unwrap(Save.fit(App.define({}), older));
        expect(fitted.changes).toEqual([
          { _tag: "EventRenamed", from: "sr/Bong", to: "sr/Tolled" },
        ]);
        expect(stored(fitted.save, Event.STORE)).toEqual([
          {
            name: "sr/Tolled",
            waiting: [{ at: 1 }, { at: 2 }, { at: 3 }],
            read: { "sr/Listen": 2 },
          },
        ]);
      })
  );

  it.effect(
    "refuses a save that holds events waiting, or a state, under two names that load as one, whether or not a step ran, until a step removes one",
    () =>
      Effect.gen(function* () {
        const Clang = Event.define("sr/Clang", Schema.Int);
        const Clong = Event.define("sr/Clong", Schema.Int);
        const Clanged = Event.define("sr/Clanged", Schema.Int);
        const Ebb = State.define("sr/Ebb", ["slack", "running"]);
        const Flow = State.define("sr/Flow", ["slack", "running"]);
        const Current = State.define("sr/Current", ["slack", "running"]);
        const Drift = Component.define("sr/Drift", { n: Field.u8 });
        const savedWith = (
          events: readonly Event.Event<number>[],
          states: readonly State.State<"slack" | "running">[]
        ) =>
          savedBy(
            Effect.gen(function* () {
              for (const [at, event] of events.entries()) {
                (yield* Event.Emitter(event)).emit(at);
              }
              for (const state of states) {
                const running = State.scoped(state, "running");
                (yield* Commands.spawns(Drift, running)).spawn(
                  Drift.of({ n: 1 }),
                  running
                );
                (yield* State.Setter(state)).set("running");
              }
            })
          );
        const events = [
          [yield* savedWith([Clang, Clong], []), "sr/Clang", "sr/Clong"],
          [yield* savedWith([Clanged, Clang], []), "sr/Clanged", "sr/Clang"],
        ] as const;
        const states = [
          [yield* savedWith([], [Ebb, Flow]), "sr/Ebb", "sr/Flow"],
          [yield* savedWith([], [Current, Ebb]), "sr/Current", "sr/Ebb"],
        ] as const;
        Clanged.pipe(Migrate.was("sr/Clang", "sr/Clong"));
        Current.pipe(Migrate.was("sr/Ebb", "sr/Flow"));
        const stepping = (step: (contents: Migrate.Contents) => void) =>
          App.define({ version: 1, migrations: [Migrate.step(0, step)] });
        for (const [save, first, second] of events) {
          for (const Game of [App.define({}), stepping(() => {})]) {
            const error = refusal(Save.fit(Game, save));
            expect([error.problem, error.message]).toEqual([
              "store changed",
              `The save holds events waiting to be read named both "${first}" and "${second}", which load as "sr/Clanged" by \`Migrate.was\`: a load can't tell which come first. A step of \`Migrate.step\` removes one with \`removeEvent\`.`,
            ]);
          }
          const removing = stepping((contents) => {
            contents.removeEvent(first);
          });
          expect(unwrap(Save.fit(removing, save)).changes).toEqual([
            { _tag: "EventRenamed", from: second, to: "sr/Clanged" },
          ]);
        }
        for (const [save, first, second] of states) {
          for (const Game of [App.define({}), stepping(() => {})]) {
            const error = refusal(Save.fit(Game, save));
            expect([error.problem, error.message]).toEqual([
              "component changed",
              `The save holds the state "sr/Current" under both "${first}" and "${second}", which load as "sr/Current" by \`Migrate.was\`: a load can't tell which to keep. A step of \`Migrate.step\` removes one, and each tag of its values, with \`removeComponent\`.`,
            ]);
          }
          const removing = stepping((contents) => {
            contents.removeComponent(first);
            contents.removeComponent(`${first}.Scoped.running`);
          });
          const app = unwrap(yield* Effect.exit(App.make(removing, { save })));
          yield* app.tick(1);
          expect((yield* app.read(State.Reader(Current))).value).toBe(
            "running"
          );
        }
      })
  );

  it.effect(
    "loads the actions queued under two names that load as one by `Migrate.was`, each in its place",
    () =>
      Effect.gen(function* () {
        const Bid = Action.define("sr/Bid", { payload: Schema.Int });
        const Offer = Action.define("sr/Offer", { payload: Schema.Int });
        const playing = yield* App.make(
          App.define({
            handlers: [
              Action.handler(Bid, function* () {}),
              Action.handler(Offer, function* () {}),
            ],
          })
        );
        yield* playing.enqueue(Bid, 1);
        yield* playing.enqueue(Offer, 2);
        yield* playing.enqueue(Bid, 3);
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        const Proposal = Action.define("sr/Proposal", {
          payload: Schema.Int,
        }).pipe(Migrate.was("sr/Bid", "sr/Offer"));
        const proposed: number[] = [];
        const Later = App.define({
          handlers: [
            Action.handler(Proposal, function* (n) {
              proposed.push(n);
            }),
          ],
        });
        expect(unwrap(Save.fit(Later, save)).changes).toEqual([
          { _tag: "ActionRenamed", from: "sr/Bid", to: "sr/Proposal" },
          { _tag: "ActionRenamed", from: "sr/Offer", to: "sr/Proposal" },
        ]);
        const app = yield* App.make(Later, { save });
        yield* app.tick(1);
        expect(proposed).toEqual([1, 2, 3]);
      })
  );

  it.effect(
    "is loaded as the very bytes it was given when its components and waiting events are the game's, and hashes as the saved game did",
    () =>
      Effect.gen(function* () {
        const playing = yield* App.make(Played, start);
        for (let tick = 0; tick < 6; tick++) {
          yield* move(playing, tick);
          yield* playing.tick(1 / 60);
        }
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        // An event waits, which one system has read and another has not.
        expect(stored(save, Event.STORE)).toMatchObject([
          { name: "sv/Sounded", read: { Echo: 1 } },
        ]);
        const app = yield* App.make(Played, { save, hashEvery: 1 });
        // The log starts from the save as the world read it: the one given.
        expect((yield* Replay.record(app)).save?.world).toBe(save.world);
        expect((yield* app.read(World)).hash()).toBe(
          (yield* playing.read(World)).hash()
        );
        yield* Save.load(app, save);
        expect((yield* Replay.record(app)).save?.world).toBe(save.world);
      })
  );

  it.effect(
    "warns of what its load changed to fit it, made from it or loaded in place, and of nothing for a save of the game as it is",
    () =>
      Effect.gen(function* () {
        const Kit = Component.define("sv/Kit", {
          a: Field.u8,
          b: Field.f32,
          c: Field.f32,
          gone: Field.json<string>(""),
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Kit), (commands) => {
            commands.spawn(Kit.of({ a: 1, b: 2, c: 3, gone: "x" }));
          })
        );
        Component.define("sv/Kit", {
          c: Field.f32,
          b: Field.f32,
          a: Field.u16,
          fresh: Field.i32,
        });
        const logged: string[] = [];
        const logging = loggingTo(logged);
        const app = yield* App.make(App.define({}), { save }).pipe(logging);
        const warning =
          'The save differs from the game, and the load fitted it: "sv/Kit.gone" was dropped, with its values; "sv/Kit.a" was widened from u8 to u16; "sv/Kit.fresh" was added, as a component given bare holds it; the fields of "sv/Kit" were put in the game\'s order.';
        expect(logged).toEqual([warning]);
        yield* Save.load(app, save).pipe(logging);
        expect(logged).toEqual([warning, warning]);
        const now = unwrap(yield* Effect.exit(Save.make(app)));
        yield* Save.load(app, now).pipe(logging);
        yield* App.make(App.define({}), { save: now }).pipe(logging);
        expect(logged).toEqual([warning, warning]);
      })
  );

  it.effect(
    "drops the waiting events of an event the game no longer defines, made from it or loaded in place, and keeps the others",
    () =>
      Effect.gen(function* () {
        const Heard = Event.define(
          "sv/Heard",
          Schema.Struct({ volume: Schema.Number })
        );
        const save = yield* savedBy(
          Effect.map(Event.Emitter(Heard), (heard) => {
            heard.emit({ volume: 1 });
            heard.emit({ volume: 2 });
          })
        );
        const heard = {
          name: "sv/Heard",
          waiting: [{ volume: 1 }, { volume: 2 }],
          read: {},
        };
        expect(stored(save, Event.STORE)).toEqual([heard]);
        // As a build that had an event the game has since removed wrote it.
        const contents = readSnapshot(save.world);
        contents.stores = contents.stores.map((store) =>
          store.name === Event.STORE
            ? {
                name: store.name,
                data: [
                  heard,
                  {
                    name: "sv/Removed",
                    waiting: [{ at: 1 }, { at: 2 }, { at: 3 }],
                    read: { "sv/Listen": 2 },
                  },
                ],
              }
            : store
        );
        const older = { ...save, world: writeSnapshot(contents) };
        const logged: string[] = [];
        const app = unwrap(yield* loadedBy(older).pipe(loggingTo(logged)));
        const waitingIn = Effect.map(Effect.exit(Save.make(app)), (now) =>
          stored(unwrap(now), Event.STORE)
        );
        expect(yield* waitingIn).toEqual([heard]);
        yield* Save.load(app, older).pipe(loggingTo(logged));
        expect(yield* waitingIn).toEqual([heard]);
        const warning =
          'The save differs from the game, and the load fitted it: 3 "sv/Removed" events waiting to be read were dropped, as the game no longer defines the event.';
        expect(logged).toEqual([warning, warning]);
      })
  );

  it.effect(
    "drops the waiting events in a form their schema no longer takes, keeps the others, and moves each reader back past those it had read",
    () =>
      Effect.gen(function* () {
        const PingThen = Event.define(
          "sv/Ping",
          Schema.Struct({ n: Schema.Number })
        );
        const pinging = (...ns: number[]) =>
          function* () {
            const ping = yield* Event.Emitter(PingThen);
            for (const n of ns) {
              ping.emit({ n });
            }
          };
        const reading = function* () {
          (yield* Event.Reader(PingThen)).read();
        };
        const playing = yield* App.make(
          App.define({
            plugins: [
              Plugin.make("sv/Pinged", {
                systems: [
                  System.tick("sv/Early", reading),
                  System.tick("sv/First", pinging(1.5, 2)),
                  System.tick("sv/Mid", reading),
                  System.tick("sv/Second", pinging(3.5, 4)),
                ],
              }),
            ],
          })
        );
        yield* playing.tick(1 / 60);
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        expect(stored(save, Event.STORE)).toEqual([
          {
            name: "sv/Ping",
            waiting: [{ n: 1.5 }, { n: 2 }, { n: 3.5 }, { n: 4 }],
            read: { "sv/Mid": 2 },
          },
        ]);

        // The next build takes whole numbers only.
        const PingNow = Event.define(
          "sv/Ping",
          Schema.Struct({ n: Schema.Int })
        );
        const heard: Record<string, number[]> = {};
        const hearing = (name: string) =>
          System.tick(name, function* () {
            for (const { n } of (yield* Event.Reader(PingNow)).read()) {
              (heard[name] ??= []).push(n);
            }
          });
        const Later = App.define({
          plugins: [
            Plugin.make("sv/Pinged", {
              systems: [hearing("sv/Early"), hearing("sv/Mid")],
            }),
          ],
        });
        const logged: string[] = [];
        const app = yield* App.make(Later, { save }).pipe(loggingTo(logged));
        yield* app.tick(1 / 60);
        expect(heard).toEqual({ "sv/Early": [2, 4], "sv/Mid": [4] });
        // Loaded in place, into a game that has met the event.
        const fresh = yield* App.make(Later);
        yield* fresh.tick(1 / 60);
        delete heard["sv/Early"];
        delete heard["sv/Mid"];
        yield* Save.load(fresh, save).pipe(loggingTo(logged));
        yield* fresh.tick(1 / 60);
        expect(heard).toEqual({ "sv/Early": [2, 4], "sv/Mid": [4] });
        const warning =
          'The save differs from the game, and the load fitted it: 2 "sv/Ping" events waiting to be read were dropped, in a form the event\'s schema no longer takes.';
        expect(logged).toEqual([warning, warning]);
      })
  );

  it.effect(
    "is read no further than its list of components and its stores to find that they are the game's",
    () =>
      Effect.gen(function* () {
        const Kept = Component.define("sv/Kept", { x: Field.f64 });
        const Tick = Event.define("sv/Tick", Schema.Struct({ n: Schema.Int }));
        const save = yield* savedBy(
          Effect.gen(function* () {
            const commands = yield* Commands.spawns(Kept);
            for (let n = 0; n < 50; n++) {
              commands.spawn(Kept.of({ x: n }));
            }
            (yield* Event.Emitter(Tick)).emit({ n: 1 });
          })
        );
        expect(stored(save, Event.STORE)).toEqual([
          { name: "sv/Tick", waiting: [{ n: 1 }], read: {} },
        ]);
        // Cut short in its entities, which a read of all of it refuses.
        const cut = save.world.subarray(0, -100);
        expect(() => readSnapshot(cut)).toThrow(
          /short of what it says it holds/
        );
        const events = new EventBus(new EcsWorld());
        const fitted = conform(cut, definedComponent, (name) =>
          events._defined(name)
        );
        expect(fitted.bytes).toBe(cut);
        expect(fitted.changes).toEqual([]);
      })
  );
});

// --- what a load reads of a save ----------------------------------------------------

describe("what a load reads of a save, which Save.fit returns", () => {
  it.effect(
    "is the save fitted to the game, with each change, as App.make reads it",
    () =>
      Effect.gen(function* () {
        const Rig = Component.define("sv/Rig", {
          a: Field.u8,
          b: Field.f32,
          gone: Field.json<string>(""),
        });
        const Rang = Event.define("sv/Rang", Schema.Struct({ n: Schema.Int }));
        const save = yield* savedBy(
          Effect.gen(function* () {
            (yield* Commands.spawns(Rig)).spawn(
              Rig.of({ a: 7, b: 0.5, gone: "x" })
            );
            const rang = yield* Event.Emitter(Rang);
            rang.emit({ n: 1 });
            rang.emit({ n: 2 });
          })
        );
        Component.define("sv/Rig", {
          b: Field.f32,
          a: Field.u16,
          fresh: Field.i32,
        });
        Event.define("sv/Rang", Schema.Struct({ n: Schema.String }));
        const Game = App.define({});

        const fitted = unwrap(Save.fit(Game, save));
        const changes: readonly Save.Change[] = [
          { _tag: "FieldDropped", component: "sv/Rig", field: "gone" },
          {
            _tag: "FieldWidened",
            component: "sv/Rig",
            field: "a",
            from: "u8",
            to: "u16",
          },
          { _tag: "FieldAdded", component: "sv/Rig", field: "fresh" },
          { _tag: "FieldsReordered", component: "sv/Rig" },
          { _tag: "PayloadsDropped", event: "sv/Rang", count: 2 },
        ];
        expect(fitted.changes).toEqual(changes);
        expect(fitted.save.version).toBe(save.version);

        const logged: string[] = [];
        const given = yield* App.make(Game, { save }).pipe(loggingTo(logged));
        const read = yield* App.make(Game, { save: fitted.save }).pipe(
          loggingTo(logged)
        );
        expect(logged).toHaveLength(1);
        expect((yield* read.read(World)).hash()).toBe(
          (yield* given.read(World)).hash()
        );
        expect(Save.fit(Game, fitted.save)).toEqual(
          Exit.succeed({ save: fitted.save, changes: [] })
        );
      })
  );

  it.effect(
    "is the very save given, with no change, for a save of the game as it is",
    () =>
      Effect.gen(function* () {
        const playing = yield* App.make(Played, start);
        for (let tick = 0; tick < 4; tick++) {
          yield* move(playing, tick);
          yield* playing.tick(1 / 60);
        }
        const save = unwrap(yield* Effect.exit(Save.make(playing)));
        const fitted = unwrap(Save.fit(Played, save));
        expect(fitted.save).toBe(save);
        expect(fitted.changes).toEqual([]);
      })
  );

  it.effect(
    "brings a save up to the game's version with its migrations, then fits it",
    () =>
      Effect.gen(function* () {
        const Hull = Component.define("sv/Hull", { hp: Field.f32 });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Hull), (commands) => {
            commands.spawn(Hull.of({ hp: 3 }));
          })
        );
        const HullNow = Component.define("sv/Hull", {
          points: Field.f64.pipe(Migrate.was("hp")),
          armor: Field.u8,
        });
        const migrations = [
          Migrate.step(0, (contents) => {
            contents.addField(HullNow, "armor", 0);
          }),
        ];
        const fitted = unwrap(
          Save.fit(App.define({ version: 1, migrations }), save)
        );
        expect(fitted.save.version).toBe(1);
        // The step added armor, and the fit widened what the step left.
        expect(fitted.changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "sv/Hull",
            from: "hp",
            to: "points",
          },
          {
            _tag: "FieldWidened",
            component: "sv/Hull",
            field: "points",
            from: "f32",
            to: "f64",
          },
        ]);
        expect(
          refusal(Save.fit(App.define({ version: 2, migrations }), save))
            .problem
        ).toBe("no migration");
      })
  );

  it.effect(
    "names a field `Migrate.was` renamed as the save held it, and fits it as the field it is now: widened, or refused as a field of that name would be, whether or not a step ran",
    () =>
      Effect.gen(function* () {
        const Mast = Component.define("sv/Mast", { height: Field.f32 });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Mast), (commands) => {
            commands.spawn(Mast.of({ height: 1.5 }));
          })
        );
        const MastNow = Component.define("sv/Mast", {
          reach: Field.f64.pipe(Migrate.was("height")),
        });
        const Game = App.define({});
        expect(unwrap(Save.fit(Game, save)).changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "sv/Mast",
            from: "height",
            to: "reach",
          },
          {
            _tag: "FieldWidened",
            component: "sv/Mast",
            field: "reach",
            from: "f32",
            to: "f64",
          },
        ]);
        expect(yield* valuesIn(unwrap(yield* loadedBy(save)), MastNow)).toEqual(
          [{ reach: 1.5 }]
        );
        Component.define("sv/Mast", {
          reach: Field.u8.pipe(Migrate.was("height")),
        });
        const error = refusal(Save.fit(Game, save));
        expect(error.problem).toBe("component changed");
        expect(error.message).toBe(
          'The u8 field "reach" of "sv/Mast" was f32 when the snapshot was taken, and a load widens a field alone only to a kind that holds each of its values as it was. A step of `Migrate.step` converts its values with `mapField`.'
        );
        const stepped = refusal(
          Save.fit(
            App.define({ version: 1, migrations: [Migrate.step(0, () => {})] }),
            save
          )
        );
        expect([stepped.problem, stepped.message]).toEqual([
          error.problem,
          error.message,
        ]);
      })
  );

  it.effect(
    "renames by `Migrate.was` before each step runs, so that a step names a field as the game does, and lists the rename once, with what the load fitted",
    () =>
      Effect.gen(function* () {
        const Oar = Component.define("sv/Oar", {
          blade: Field.f32,
          grip: Field.u8,
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Oar), (commands) => {
            commands.spawn(Oar.of({ blade: 2, grip: 1 }));
          })
        );
        const OarNow = Component.define("sv/Oar", {
          paddle: Field.f32.pipe(Migrate.was("blade")),
          grip: Field.u16,
        });
        const Game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, (contents) => {
              contents.mapField(OarNow, "paddle", (v: number) => v * 100);
            }),
          ],
        });
        expect(unwrap(Save.fit(Game, save)).changes).toEqual([
          {
            _tag: "FieldRenamed",
            component: "sv/Oar",
            from: "blade",
            to: "paddle",
          },
          {
            _tag: "FieldWidened",
            component: "sv/Oar",
            field: "grip",
            from: "u8",
            to: "u16",
          },
        ]);
        const logged: string[] = [];
        const app = yield* App.make(Game, { save }).pipe(loggingTo(logged));
        expect(yield* valuesIn(app, OarNow)).toEqual([
          { paddle: 200, grip: 1 },
        ]);
        expect(logged).toEqual([
          'The save differs from the game, and the load fitted it: "sv/Oar.blade" was renamed "paddle", by `Migrate.was`; "sv/Oar.grip" was widened from u8 to u16.',
        ]);
        const loadedInPlace = yield* App.make(Game);
        yield* Save.load(loadedInPlace, save);
        expect(yield* valuesIn(loadedInPlace, OarNow)).toEqual([
          { paddle: 200, grip: 1 },
        ]);
      })
  );

  it.effect(
    "renames a component by `Migrate.was` before each step runs, so that a step names it and its fields by its definition",
    () =>
      Effect.gen(function* () {
        const Punt = Component.define("sv/Punt", {
          pole: Field.f32,
          depth: Field.u8,
        });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Punt), (commands) => {
            commands.spawn(Punt.of({ pole: 2, depth: 1 }));
          })
        );
        const Gondola = Component.define("sv/Gondola", {
          oar: Field.f32.pipe(Migrate.was("pole")),
          depth: Field.u8,
        }).pipe(Migrate.was("sv/Punt"));
        const Game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, (contents) => {
              contents.mapField(Gondola, "oar", (v: number) => v * 100);
            }),
          ],
        });
        expect(unwrap(Save.fit(Game, save)).changes).toEqual([
          { _tag: "ComponentRenamed", from: "sv/Punt", to: "sv/Gondola" },
          {
            _tag: "FieldRenamed",
            component: "sv/Gondola",
            from: "pole",
            to: "oar",
          },
        ]);
        const logged: string[] = [];
        const app = yield* App.make(Game, { save }).pipe(loggingTo(logged));
        expect(yield* valuesIn(app, Gondola)).toEqual([{ oar: 200, depth: 1 }]);
        expect(logged).toEqual([
          'The save differs from the game, and the load fitted it: "sv/Punt" was renamed "sv/Gondola", by `Migrate.was`; "sv/Gondola.pole" was renamed "oar", by `Migrate.was`.',
        ]);
        const loadedInPlace = yield* App.make(Game);
        yield* Save.load(loadedInPlace, save);
        expect(yield* valuesIn(loadedInPlace, Gondola)).toEqual([
          { oar: 200, depth: 1 },
        ]);
      })
  );

  it.effect(
    "fails a step that renames a field `Migrate.was` renamed before it, and says so",
    () =>
      Effect.gen(function* () {
        const Hull = Component.define("sv/Hull", { armor: Field.f64 });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Hull), (commands) => {
            commands.spawn(Hull.of({ armor: 3 }));
          })
        );
        const HullNow = Component.define("sv/Hull", {
          shield: Field.f64.pipe(Migrate.was("armor")),
        });
        const Game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, (contents) => {
              contents.renameField(HullNow, "armor", "shield");
            }),
          ],
        });
        const error = refusal(Save.fit(Game, save));
        expect(error.problem).toBe("migration failed");
        expect(error.message).toBe(
          'The migration of the game from version 0 to version 1 failed: "sv/Hull.armor" was renamed "shield" by `Migrate.was` already: remove the step\'s `renameField`.'
        );
      })
  );

  it.effect(
    "fails a step that renames a component `Migrate.was` renamed before it, and says so",
    () =>
      Effect.gen(function* () {
        const Vessel = Component.define("sv/Vessel", { x: Field.f32 });
        const save = yield* savedBy(
          Effect.map(Commands.spawns(Vessel), (commands) => {
            commands.spawn(Vessel.of({ x: 1 }));
          })
        );
        const Galley = Component.define("sv/Galley", { x: Field.f32 }).pipe(
          Migrate.was("sv/Vessel")
        );
        const Game = App.define({
          version: 1,
          migrations: [
            Migrate.step(0, (contents) => {
              contents.renameComponent("sv/Vessel", Galley);
            }),
          ],
        });
        const error = refusal(Save.fit(Game, save));
        expect(error.problem).toBe("migration failed");
        expect(error.message).toBe(
          'The migration of the game from version 0 to version 1 failed: "sv/Vessel" was renamed "sv/Galley" by `Migrate.was` already: remove the step\'s `renameComponent`.'
        );
      })
  );

  it.effect("is refused as App.make and Save.load refuse the save", () =>
    Effect.gen(function* () {
      const Gauge = Component.define("sv/Dial", { x: Field.f32, y: Field.f32 });
      const save = yield* savedBy(
        Effect.map(Commands.spawns(Gauge), (commands) => {
          commands.spawn(Gauge.of({ x: 1, y: 2 }));
        })
      );
      Component.define("sv/Dial", { x: Field.f32, z: Field.f32 });
      const Game = App.define({});
      const app = yield* App.make(Game);
      for (const given of [save, { ...save, version: 1 }]) {
        const refused = refusal(Save.fit(Game, given));
        expect(
          refusal(yield* Effect.exit(App.make(Game, { save: given })))
        ).toEqual(refused);
        expect(refusal(yield* Effect.exit(Save.load(app, given)))).toEqual(
          refused
        );
      }
      expect(refusal(Save.fit(Game, save)).problem).toBe("component changed");
      expect(refusal(Save.fit(Game, { ...save, version: 1 })).problem).toBe(
        "newer version"
      );
    })
  );
});

// --- a save loaded into the app that is running -------------------------------------

/** Plays `ticks` ticks of moves from `first` on. */
const played = Effect.fnUntraced(function* (
  app: GameApp,
  first: number,
  ticks: number
) {
  for (let tick = first; tick < first + ticks; tick++) {
    yield* move(app, tick);
    yield* app.tick(1 / 60);
  }
});

describe("a save loaded in place", () => {
  it.effect(
    "is the game a new app makes from the save, and plays on to the same hashes",
    () =>
      Effect.gen(function* () {
        for (const saveAt of [0, 7, 30]) {
          const app = yield* App.make(Played, start);
          const world = yield* app.read(World);
          yield* played(app, 0, saveAt);
          // Some of what was asked for is waiting when it is saved.
          yield* move(app, saveAt);
          const save = unwrap(yield* Effect.exit(Save.make(app)));
          const then = { hash: world.hash(), time: { ...app.time } };
          yield* played(app, saveAt, 20);
          expect(world.hash()).not.toBe(then.hash);

          yield* Save.load(app, save);
          expect(world.hash()).toBe(then.hash);
          expect(app.time).toEqual(then.time);
          // Its log starts again, as an app made from the save starts.
          expect(app.actionLog).toEqual([]);
          const fresh = yield* App.make(Played, { save, hashEvery: 1 });
          const freshWorld = yield* fresh.read(World);
          expect(freshWorld.hash()).toBe(then.hash);
          for (let tick = 100; tick < 140; tick++) {
            yield* move(app, tick);
            yield* move(fresh, tick);
            yield* app.tick(1 / 60);
            yield* fresh.tick(1 / 60);
            expect(world.hash()).toBe(freshWorld.hash());
          }
          expect(yield* talliesOf(app)).toEqual(yield* talliesOf(fresh));
          expect(app.actionLog).toEqual(fresh.actionLog);
          // What it played since the load is recorded from the save, and
          // replays to where it is.
          const replayed = yield* Replay.verify(
            yield* Replay.record(app),
            Played,
            { hashEvery: 1 }
          );
          expect((yield* replayed.read(World)).hash()).toBe(world.hash());
        }
      })
  );

  it.effect(
    "goes on with the states the save holds, a move it was waiting for among them",
    () =>
      Effect.gen(function* () {
        const Phase = State.define("sv/Phase", ["menu", "playing"]);
        const Begin = Action.define("sv/Begin");
        // Nothing but the handler names the state: the app that loads the
        // save has never met it.
        const Phased = App.define({
          handlers: [
            Action.handler(Begin, function* () {
              (yield* State.Setter(Phase)).set("playing");
            }),
          ],
        });
        // Saved with the move to "playing" asked for, and not made yet.
        const app = yield* App.make(Phased);
        yield* app.dispatch(Begin);
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        {
          const app = yield* App.make(Phased);
          const world = yield* app.read(World);
          yield* app.tick(1 / 60);
          yield* Save.load(app, save);
          const fresh = yield* App.make(Phased, { save });
          const freshWorld = yield* fresh.read(World);
          yield* app.tick(1 / 60);
          yield* fresh.tick(1 / 60);
          expect((yield* app.read(State.Reader(Phase))).value).toBe("playing");
          expect((yield* fresh.read(State.Reader(Phase))).value).toBe(
            "playing"
          );
          expect(world.hash()).toBe(freshWorld.hash());
        }
      })
  );

  it.effect(
    "has the stages between ticks hear the loaded game, and nothing of the game it replaced",
    () =>
      Effect.gen(function* () {
        const Rang = Event.define("sv/Rang", Schema.Struct({ n: Schema.Int }));
        const Ring = Action.define("sv/Ring", {
          payload: Schema.Struct({ n: Schema.Int }),
        });
        const heard: number[] = [];
        const Rings = App.define({
          systems: [
            System.frame("sv/Hear", function* () {
              for (const rang of (yield* Event.Reader(Rang)).read()) {
                heard.push(rang.n);
              }
            }),
          ],
          handlers: [
            Action.handler(Ring, function* ({ n }) {
              (yield* Event.Emitter(Rang)).emit({ n });
            }),
          ],
        });
        const app = yield* App.make(Rings);
        yield* app.enqueue(Ring, { n: 1 });
        yield* app.tick(1 / 60);
        yield* app.frame();
        const save = unwrap(yield* Effect.exit(Save.make(app)));
        // Rung, and not heard yet when the save is loaded.
        yield* app.enqueue(Ring, { n: 2 });
        yield* app.tick(1 / 60);
        yield* Save.load(app, save);
        yield* app.frame();
        yield* app.enqueue(Ring, { n: 3 });
        yield* app.tick(1 / 60);
        yield* app.frame();
        expect(heard).toEqual([1, 3]);
      })
  );

  it.effect(
    "is refused as App.make refuses it, and leaves the game as it was",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(10, 5);
        const contents = readSnapshot(save.world);
        contents.stores = [
          ...contents.stores.filter((store) => store.name !== Action.INTAKE),
          { name: Action.INTAKE, data: { queued: "none" } },
        ];
        const refused = [
          // Damaged, which is found as its world is read.
          { ...save, world: save.world.subarray(0, save.world.length - 9) },
          // Queued actions not as a game saves them, found once the entities
          // and the singletons are read.
          { ...save, world: writeSnapshot(contents) },
          { ...save, version: 3 },
        ];
        const twin = yield* App.make(Played, start);
        const twinWorld = yield* twin.read(World);
        const app = yield* App.make(Played, start);
        const world = yield* app.read(World);
        yield* played(app, 0, 20);
        yield* played(twin, 0, 20);
        const before = {
          hash: world.hash(),
          time: { ...app.time },
          log: structuredClone(app.actionLog),
        };
        const problems = [];
        for (const one of refused) {
          const error = refusal(yield* Effect.exit(Save.load(app, one)));
          expect(error).toBeInstanceOf(Save.LoadRefused);
          problems.push(error.problem);
        }
        expect(["truncated", "corrupt"]).toContain(problems[0]);
        expect(problems.slice(1)).toEqual(["store changed", "newer version"]);
        expect({
          hash: world.hash(),
          time: { ...app.time },
          log: app.actionLog,
        }).toEqual(before);
        // And it plays on as the game that never tried does.
        for (let tick = 20; tick < 40; tick++) {
          yield* played(app, tick, 1);
          yield* played(twin, tick, 1);
          expect(world.hash()).toBe(twinWorld.hash());
        }
      })
  );

  it.effect(
    "is loaded between ticks, into an app nobody else steps, and leaves the moments of the game before it behind",
    () =>
      Effect.gen(function* () {
        const { save } = yield* record(10, 5);
        let app: App.Any | undefined;
        let inTick: unknown;
        const Greedy = System.tick("sv/Greedy", function* () {
          const loaded = yield* Effect.exit(Save.load(app!, save));
          inTick = Exit.isFailure(loaded)
            ? Cause.squash(loaded.cause)
            : undefined;
        });
        const made = yield* App.make(App.define({ systems: [Greedy] }));
        app = made;
        yield* made.tick(1);
        expect(String(inTick)).toMatch(/load\(\) was called during a tick/);

        const steered = yield* Build.build(Played, start);
        steered.take(() => {});
        expect(yield* thrown(Save.load(steered.app, save))).toThrow(
          /load\(\) was called on an app that a session has taken over/
        );

        {
          const made = yield* App.make(Played, start);
          const before = unwrap(yield* Effect.exit(Timeline.capture(made)));
          yield* made.tick(1 / 60);
          yield* Save.load(made, save);
          expect(yield* thrown(Timeline.rewind(made, before))).toThrow(
            "Timeline.rewind() was given a moment captured before the app loaded a save, of the game the load replaced. To go back there, save that game and load the save."
          );
          const since = unwrap(yield* Effect.exit(Timeline.capture(made)));
          const loaded = yield* talliesOf(made);
          yield* played(made, 0, 3);
          yield* Timeline.rewind(made, since);
          expect(yield* talliesOf(made)).toEqual(loaded);
        }
      })
  );
});

// --- a game in a page, saved to a slot and loaded from it ---------------------------

const Ball = Component.define("sv/Ball", { x: Field.f32, speed: Field.f32 });
const Rolling = Query.all(Ball).pipe(Query.writes(Ball));
const Balls = Query.all(Ball);
const Kick = Action.define("sv/Kick", {
  payload: Schema.Struct({ by: Schema.Number }),
});
const Lit = State.define("sv/Lit", ["dark", "lit"]);
const Distance = View.define("sv/Distance", 0);
const Tunes = Sound.sheet("sv/Tunes", { theme: "/theme.ogg" });
/** Where each frame drew the balls. */
const drawn: number[][] = [];

const Rolled = Plugin.make("sv/Rolls", {
  plugins: [View.plugin, Sound.plugin, Assets.plugin],
  systems: [
    System.tick("sv/Roll", function* () {
      const { delta } = yield* Time;
      (yield* Query.View(Rolling)).each((ball) => {
        ball.x += ball.speed * delta;
      });
    }),
    System.frame("sv/Draw", function* () {
      const xs: number[] = [];
      (yield* Query.View(Balls)).each((ball) => {
        xs.push(ball.x);
      });
      drawn.push(xs);
    }),
    View.publish(Distance, function* () {
      let sum = 0;
      (yield* Query.View(Balls)).each((ball) => {
        sum += ball.x;
      });
      return sum;
    }),
    Sound.music("sv/Theme", function* () {
      return (yield* State.Reader(Lit)).value === "lit"
        ? (yield* Sound.Clips(Tunes)).theme
        : undefined;
    }),
  ],
  handlers: [
    Action.handler(Kick, function* ({ by }) {
      (yield* Query.View(Rolling)).each((ball) => {
        ball.speed += by;
      });
      (yield* State.Setter(Lit)).set("lit");
    }),
  ],
  setup: Effect.map(Commands.spawns(Ball), (commands) => {
    commands.spawn(Ball.of({ x: 0, speed: 1 }));
    commands.spawn(Ball.of({ x: 10, speed: -1 }));
  }),
});
const Rolls = App.define({ plugins: [Rolled] });

describe("a game saved to a slot", () => {
  it.effect(
    "is loaded from it into the app that runs, with its frame, its view and its music going on",
    () =>
      Effect.gen(function* () {
        drawn.length = 0;
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        let ui: View.Bridge | undefined;
        let made:
          | Effect.Success<ReturnType<typeof App.make<[], [], [typeof Rolled]>>>
          | undefined;
        const run = yield* Driver.start(Rolls, { hz: 60, seed: 1 }).pipe(
          Effect.provide(
            Layer.mergeAll(Driver.layer(display), Sound.layer(sound))
          )
        );
        made = run.app;
        ui = run.ui;
        let now = 0;
        const frames = (count: number) => {
          for (let i = 0; i < count; i++) {
            display.frame(now);
            now += 1000 / 60;
          }
        };
        const app = made!;
        const world = yield* app.read(World);
        View.listen(ui!, Distance, () => {});
        frames(1);
        yield* app.enqueue(Kick, { by: 2 });
        frames(30);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });

        // A button that saves to a slot.
        yield* Save.write("slot2", yield* Save.make(app));
        const saved = { hash: world.hash(), tick: app.time.tick };
        yield* app.enqueue(Kick, { by: 5 });
        frames(30);
        expect(world.hash()).not.toBe(saved.hash);

        // And one that loads from it.
        const scored = sound.scored.length;
        const slot = yield* Save.read("slot2");
        yield* Save.load(app, Option.getOrThrow(slot));
        expect(world.hash()).toBe(saved.hash);
        expect(app.time.tick).toBe(saved.tick);

        // The same frame loop goes on with the loaded game: it draws it,
        // shows it, and the theme it was playing plays on.
        const draws = drawn.length;
        frames(10);
        expect(drawn.length).toBe(draws + 10);
        const xs: number[] = [];
        (yield* app.read(Query.View(Balls))).each((ball) => {
          xs.push(ball.x);
        });
        expect(drawn.at(-1)).toEqual(xs);
        expect(ui!.get(Distance)).toBeCloseTo(xs[0]! + xs[1]!, 4);
        expect(app.time.tick).toBe(saved.tick + 10);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        expect(sound.scored.length).toBe(scored);
      }).pipe(Effect.scoped, Effect.provide(Save.layer(Save.makeMemory())))
  );

  it.effect("is empty until something is written to it", () =>
    Effect.gen(function* () {
      expect(Option.isNone(yield* Save.read("nothing"))).toBe(true);
      const { save } = yield* record(3, 1);
      yield* Save.write("one", save);
      yield* Save.write("two", save);
      const store = yield* Save.Store;
      expect((yield* store.slots).toSorted()).toEqual(["one", "two"]);
      yield* store.remove("one");
      expect(yield* store.slots).toEqual(["two"]);
      expect(Option.getOrThrow(yield* Save.read("two"))).toEqual(save);
    }).pipe(Effect.provide(Save.layer(Save.makeMemory())))
  );
});

// --- a save the rules ask for --------------------------------------------------------

const Coins = Singleton.define("sv/Coins", { got: Field.i32 }, { got: 0 });
const Grab = Action.define("sv/Grab");
const Finish = Action.define("sv/Finish");
const finish = Action.handler(Finish, function* () {
  (yield* Event.Emitter(Save.Asked)).emit({ slot: "finished" });
});
const Levels = App.define({
  systems: [
    // The level ends with the third coin, and the rules ask to keep it.
    System.tick("sv/LevelEnd", function* () {
      if ((yield* Singleton.Read(Coins)).got === 3) {
        (yield* Event.Emitter(Save.Asked)).emit({ slot: "level" });
      }
    }),
    // And every second of the game's time.
    System.tick("sv/Every", function* () {
      (yield* Event.Emitter(Save.Asked)).emit({ slot: "auto" });
    }).pipe(Timer.every(1)),
  ],
  handlers: [
    Action.handler(Grab, function* () {
      (yield* Singleton.Write(Coins)).got++;
    }),
    finish,
  ],
});

const Finished = Save.slot("finished");
const Status = View.define<Save.SlotStatus>("sv/Status", { _tag: "Off" });
const Small = Singleton.define(
  "sv/Small",
  { tiles: Grid.tiles(2, 2) },
  { tiles: Grid.fill(2, 2) }
);
const Spoil = Action.define("sv/Spoil");
const Told = App.define({
  plugins: [View.plugin],
  systems: [
    View.publish(Status, function* () {
      return yield* Save.Status(Finished);
    }),
  ],
  handlers: [
    finish,
    // A grid of another size is a save that can't be taken.
    Action.handler(Spoil, function* () {
      (yield* Singleton.Write(Small)).tiles = Grid.fill(3, 3);
      (yield* Event.Emitter(Save.Asked)).emit({ slot: Finished.name });
    }),
  ],
});

describe("a save the rules ask for", () => {
  it.effect(
    "is taken after the tick that asked, and kept in its slot, with nothing outside watching the world",
    () => {
      const slots = Save.makeMemory();
      return Effect.gen(function* () {
        const app = yield* App.make(Levels);
        const world = yield* app.read(World);
        yield* Save.autosave(app);
        const hashes: number[] = [];
        for (let i = 0; i < 3; i++) {
          yield* app.enqueue(Grab);
          yield* app.tick(1 / 60);
          hashes.push(world.hash());
          expect(yield* slots.slots).toEqual(i < 2 ? [] : ["level"]);
        }
        // The game as the tick that asked left it.
        const level = Option.getOrThrow(yield* Save.read("level"));
        const loaded = yield* App.make(Levels, { save: level });
        expect((yield* loaded.read(World)).hash()).toBe(hashes[2]);
        // A handler that a dispatch runs asks as well, and the save is of
        // the game as the dispatch left it.
        yield* app.dispatch(Finish);
        const finished = world.hash();
        yield* app.tick(1 / 60);
        yield* Save.load(app, Option.getOrThrow(yield* Save.read("finished")));
        expect(world.hash()).toBe(finished);
      }).pipe(Effect.provide(Save.layer(slots)), Effect.scoped);
    }
  );

  it.effect(
    "is kept on the interval the rules keep, under a driver, and the game goes on from it after a reload",
    () =>
      Effect.gen(function* () {
        const slots = Save.makeMemory();
        const display = Driver.makeManualDisplay();
        let made: App.Any | undefined;
        const visit = (save?: Save.Save) =>
          Effect.forkScoped(
            Effect.scoped(
              Effect.gen(function* () {
                const run = yield* Driver.start(Levels, {
                  hz: 60,
                  ...(save === undefined ? {} : { save }),
                });
                made = run.app;
                yield* Save.autosave(run.app);
                return yield* run.join;
              })
            ).pipe(
              Effect.provide(
                Layer.merge(Driver.layer(display), Save.layer(slots))
              )
            ),
            { startImmediately: true }
          );
        let now = 0;
        const frames = (count: number) => {
          for (let i = 0; i < count; i++) {
            display.frame(now);
            now += 1000 / 60;
          }
        };
        const first = yield* visit();
        frames(1);
        frames(150);
        const world = yield* made!.read(World);
        expect(made!.time.tick).toBe(150);
        // Kept at one second, and again at two.
        const kept = Option.getOrThrow(
          yield* Save.read("auto").pipe(Effect.provide(Save.layer(slots)))
        );
        const at = yield* App.make(Levels, { save: kept });
        expect(at.time.tick).toBe(120);
        const keptHash = (yield* at.read(World)).hash();
        expect(world.hash()).not.toBe(keptHash);
        yield* Fiber.interrupt(first);

        // A reload: the game starts from the slot, where it was kept.
        yield* visit(kept);
        frames(1);
        expect(made!.time.tick).toBe(120);
        expect((yield* made!.read(World)).hash()).toBe(keptHash);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "adds no step of Effect's to a tick in which the rules ask for none",
    () =>
      Effect.gen(function* () {
        // The fiber asks its scheduler whether to yield once a step.
        const outer = yield* Scheduler.Scheduler;
        let steps = 0;
        const counting: Scheduler.Scheduler = {
          executionMode: outer.executionMode,
          shouldYield: () => {
            steps++;
            return false;
          },
          makeDispatcher: () => outer.makeDispatcher(),
        };
        const stepsOf = <A, E>(effect: Effect.Effect<A, E>) =>
          Effect.suspend(() => {
            steps = 0;
            return effect.pipe(
              Effect.provideService(Scheduler.Scheduler, counting),
              Effect.map(() => steps)
            );
          });
        const plain = yield* App.make(Levels);
        const saved = yield* App.make(Levels);
        yield* Save.autosave(saved);
        expect(yield* stepsOf(saved.tick(1 / 60))).toBe(
          yield* stepsOf(plain.tick(1 / 60))
        );
        // A dispatch whose handler asks runs the save.
        expect(yield* stepsOf(saved.dispatch(Finish))).toBeGreaterThan(
          yield* stepsOf(plain.dispatch(Finish))
        );
      }).pipe(Effect.provide(Save.layer(Save.makeMemory())), Effect.scoped)
  );

  it.effect(
    "that can't be kept is logged as an error, and the game goes on",
    () =>
      Effect.gen(function* () {
        const logged: string[] = [];
        const full: Save.StoreShape = {
          ...Save.makeMemory(),
          set: (slot) =>
            Effect.fail(new Save.StoreFailed({ slot, message: "It is full." })),
        };
        yield* Effect.gen(function* () {
          const app = yield* App.make(Levels);
          yield* Save.autosave(app);
          yield* app.dispatch(Finish);
          yield* app.tick(1 / 60);
          expect(app.time.tick).toBe(1);
        }).pipe(
          Effect.provide(
            Layer.merge(
              Save.layer(full),
              Logger.layer([
                Logger.make((entry) => {
                  logged.push(String(entry.message));
                }),
              ])
            )
          )
        );
        expect(logged).toEqual([
          'Save.autosave could not keep the save the game asked for in "finished": It is full.',
        ]);
      }).pipe(Effect.scoped)
  );

  for (const first of ["Timeline.keep", "Save.autosave"] as const) {
    it.effect(
      `is recorded from, read from its slot, once the turn after it is undone, with ${first} asked first`,
      () =>
        Effect.gen(function* () {
          const app = yield* App.make(Levels);
          const world = yield* app.read(World);
          yield* Effect.gen(function* () {
            const keep = Timeline.keep(app);
            const autosave = Save.autosave(app);
            yield* first === "Timeline.keep"
              ? Effect.andThen(keep, autosave)
              : Effect.andThen(autosave, keep);
            for (let i = 0; i < 3; i++) {
              yield* app.enqueue(Grab);
              yield* app.tick(1 / 60);
            }
            const level = world.hash();
            yield* app.enqueue(Grab);
            yield* app.tick(1 / 60);
            expect(yield* Timeline.undo(app)).toBe(true);
            expect(world.hash()).toBe(level);
            const kept = Option.getOrThrow(yield* Save.read("level"));
            yield* app.enqueue(Grab);
            yield* app.tick(1 / 60);
            const replayed = yield* Replay.verify(
              yield* Replay.record(app, kept),
              Levels
            );
            expect((yield* replayed.read(World)).hash()).toBe(world.hash());
          }).pipe(Effect.provide(Save.layer(Save.makeMemory())), Effect.scoped);
        })
    );
  }
  it.effect(
    "has its slot's status told to the game's UI: off, unasked, failed until a later ask keeps it, and off once nothing keeps the saves",
    () => {
      let full = true;
      const slots = Save.makeMemory();
      const store: Save.StoreShape = {
        ...slots,
        set: (slot, bytes) =>
          full
            ? Effect.fail(
                new Save.StoreFailed({ slot, message: "It is full." })
              )
            : slots.set(slot, bytes),
      };
      return Effect.gen(function* () {
        const game = yield* Test.make(Told);
        const told: Save.SlotStatus[] = [];
        View.listen(game.ui, Status, (status) => {
          told.push(status);
        });
        yield* game.step();
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* Save.autosave(game.app);
            yield* game.step();
            yield* game.app.dispatch(Finish);
            yield* game.step();
            full = false;
            yield* game.app.dispatch(Finish);
            yield* game.step();
          })
        );
        yield* game.step();
        expect(told).toEqual([
          { _tag: "Off" },
          { _tag: "Unasked" },
          {
            _tag: "Failed",
            error: new Save.StoreFailed({
              slot: "finished",
              message: "It is full.",
            }),
          },
          { _tag: "Saved" },
          { _tag: "Off" },
        ]);
        expect(yield* slots.slots).toEqual(["finished"]);
      }).pipe(
        Effect.provide(Layer.merge(Save.layer(store), Logger.layer([]))),
        Effect.scoped
      );
    }
  );

  it.effect("that can't be taken is told as Save.Refused", () => {
    const slots = Save.makeMemory();
    return Effect.gen(function* () {
      const game = yield* Test.make(Told);
      const told: Save.SlotStatus[] = [];
      View.listen(game.ui, Status, (status) => {
        told.push(status);
      });
      yield* Save.autosave(game.app);
      yield* game.app.dispatch(Spoil);
      yield* game.step();
      expect(told.at(-1)).toEqual({
        _tag: "Failed",
        error: new Save.Refused({
          message: `"sv/Small.tiles" holds a value its codec refuses: a map of 3 by 3 is in a field of 2 by 2`,
        }),
      });
      expect(yield* slots.slots).toEqual([]);
    }).pipe(
      Effect.provide(Layer.merge(Save.layer(slots), Logger.layer([]))),
      Effect.scoped
    );
  });

  it.effect(
    "that a store of the game's own throws for is a defect: the game stops, and its run dies with what it threw",
    () =>
      Effect.gen(function* () {
        const quota = new Error("The quota is exceeded.");
        const logged: string[] = [];
        const display = Driver.makeManualDisplay();
        const running = yield* Effect.forkScoped(
          Effect.scoped(
            Effect.gen(function* () {
              const run = yield* Driver.start(Levels, { hz: 60 });
              yield* Save.autosave(run.app);
              return yield* run.join;
            })
          ).pipe(
            Effect.provide(
              Layer.mergeAll(
                Driver.layer(display),
                Save.layer({
                  ...Save.makeMemory(),
                  set: () =>
                    Effect.sync(() => {
                      throw quota;
                    }),
                }),
                Logger.layer([
                  Logger.make((entry) => {
                    logged.push(String(entry.message));
                  }),
                ])
              )
            )
          ),
          { startImmediately: true }
        );
        // The rules ask for "auto" at one second of the game's time.
        for (let i = 0; i < 70; i++) {
          display.frame((i * 1000) / 60);
        }
        expect(logged).toEqual([]);
        const exit = running.pollUnsafe();
        assert(exit !== undefined, "the run is still running");
        expect(Result.getOrThrow(Exit.findDefect(exit))).toBe(quota);
      }).pipe(Effect.scoped)
  );

  it("whose slot's status is not for the code of the tick to read", () => {
    const Reads = System.tick(
      "sv/Reads",
      // @ts-expect-error what the store did is outside the world, which a tick reads
      function* () {
        yield* Save.Status(Finished);
      }
    );
    expect(Reads.name).toBe("sv/Reads");
  });

  it("has a status that Save.match is given every case of", () => {
    expect(
      Save.match(
        { _tag: "Saved" },
        {
          Off: () => "off",
          Unasked: () => "unasked",
          Saved: () => "saved",
          Failed: ({ error }) => error.message,
        }
      )
    ).toBe("saved");
    // @ts-expect-error a status left out is a case that doesn't compile
    Save.match({ Off: () => "", Unasked: () => "", Saved: () => "" });
  });
});
