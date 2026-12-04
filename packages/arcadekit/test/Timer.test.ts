import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Plugin,
  Query,
  Replay,
  Save,
  Seed,
  Singleton,
  State,
  System,
  Time,
  Timeline,
  Timer,
  World,
} from "../src/index.ts";

// --- a shooter: a gun with a cooldown, bullets that last, and waves ---------

const Gun = Component.define("tm/Gun", { cooldown: Timer.field });
const Bullet = Component.define("tm/Bullet", { x: Field.f32 });

/** What happened, and on which tick, kept in the world so a replay has it. */
const Log = Singleton.define(
  "tm/Log",
  {
    firing: Field.u8,
    shots: Field.json<readonly number[]>([]),
    waves: Field.json<readonly number[]>([]),
  },
  { firing: 0, shots: [], waves: [] }
);

const Trigger = Action.define("tm/Trigger", {
  payload: Schema.Struct({ held: Schema.Boolean }),
});
const Reload = Action.define("tm/Reload", {
  payload: Schema.Struct({ seconds: Schema.Number }),
});

const trigger = Action.handler(Trigger, function* ({ held }) {
  (yield* Singleton.Write(Log)).firing = held ? 1 : 0;
});
const Guns = Query.all(Gun).pipe(Query.writes(Gun));
const reload = Action.handler(Reload, function* ({ seconds }) {
  (yield* Query.View(Guns)).each((gun) => {
    gun.cooldown = seconds;
  });
});

const COOLDOWN = 1;
const BULLET_LIFE = 0.5;

const Fire = System.tick("tm/Fire", function* () {
  const { delta, tick } = yield* Time;
  const log = yield* Singleton.Write(Log);
  const commands = yield* Commands.spawns(Bullet, Timer.Lifetime);
  (yield* Query.View(Guns)).each((gun) => {
    gun.cooldown = Timer.tick(gun.cooldown, delta);
    if (log.firing === 1 && Timer.ready(gun.cooldown)) {
      gun.cooldown = COOLDOWN;
      commands.spawn(Bullet.of({ x: 0 }), Timer.lifetime(BULLET_LIFE));
      log.shots = [...log.shots, tick];
    }
  });
});

const Wave = System.tick("tm/Wave", function* () {
  const { tick } = yield* Time;
  const log = yield* Singleton.Write(Log);
  log.waves = [...log.waves, tick];
}).pipe(Timer.every(1));

const Armed = Plugin.make("tm/Armed", {
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Gun)).spawn(Gun.of({ cooldown: 0 }));
  }),
});

const Rules = Plugin.make("tm/Rules", {
  plugins: [Armed],
  systems: [Fire, Wave],
  handlers: [trigger, reload],
});
const Shooter = App.define({ plugins: [Rules] });

/** A quarter of a second: a sum of these is exact, so ticks are known. */
const DELTA = 0.25;

const Bullets = Query.all(Bullet);

const makeShooter = () => App.make(Shooter).pipe(Seed.withSeed(0));
type ShooterApp = Effect.Success<ReturnType<typeof makeShooter>>;

const run = <E>(
  app: { readonly tick: (delta: number) => Effect.Effect<void, E> },
  ticks: number
) =>
  Effect.gen(function* () {
    for (let i = 0; i < ticks; i++) {
      yield* app.tick(DELTA);
    }
  });

const hashOf = (app: Pick<App.Any, "read">) =>
  Effect.map(app.read(World), (world) => world.hash());

describe("a cooldown", () => {
  it.effect("lets a held trigger fire once each time it runs out", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      yield* app.dispatch(Trigger, { held: true });
      yield* run(app, 12);
      // Ready on the first tick, then once a second: every fourth tick.
      expect((yield* app.read(Singleton.Read(Log))).shots).toEqual([1, 5, 9]);
    })
  );

  it.effect("is hashed, and leaves nothing behind once it runs out", () =>
    Effect.gen(function* () {
      const long = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      const short = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      yield* long.dispatch(Reload, { seconds: 1 });
      yield* short.dispatch(Reload, { seconds: 0.5 });
      yield* run(long, 2);
      yield* run(short, 2);
      expect(yield* hashOf(long)).not.toBe(yield* hashOf(short));
      yield* run(long, 2);
      yield* run(short, 2);
      expect(yield* hashOf(long)).toBe(yield* hashOf(short));
    })
  );

  it.effect("keeps a game that ticks when needed awake until it runs out", () =>
    Effect.gen(function* () {
      const app = yield* App.make(
        App.define({
          plugins: [Armed],
          systems: [Fire],
          handlers: [reload],
        })
      ).pipe(Seed.withSeed(0));
      yield* app.dispatch(Reload, { seconds: 1 });
      const settled: boolean[] = [];
      expect(app.settled).toBe(false);
      for (let i = 0; i < 6; i++) {
        yield* app.tick(DELTA);
        settled.push(app.settled);
      }
      // Four ticks count it down, and the fifth changes nothing.
      expect(settled).toEqual([false, false, false, false, true, true]);
    })
  );
});

const Spark = Component.define("tm/Spark", { x: Field.f32 });
const Sparks = Query.all(Spark);
const SPARK_TICK = 1;
const SPARK_LIFE = 1;
const Kindle = System.tick("tm/Kindle", function* () {
  if ((yield* Time).tick === SPARK_TICK) {
    (yield* Commands.spawns(Spark, Timer.Lifetime)).spawn(
      Spark.of({ x: 0 }),
      Timer.lifetime(SPARK_LIFE)
    );
  }
});

const Phase = State.define("tm/Phase", ["menu"]);
const Banner = Component.define("tm/Banner", { x: Field.f32 });
const Banners = Query.all(Banner);
const BANNER_LIFE = 0.5;
const Announce = State.onEnter(Phase, "menu", "Announce", function* () {
  (yield* Commands.spawns(Banner, Timer.Lifetime)).spawn(
    Banner.of({ x: 0 }),
    Timer.lifetime(BANNER_LIFE)
  );
});

describe("a lifetime", () => {
  it.effect("despawns its entity on the tick it runs out", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      yield* app.dispatch(Trigger, { held: true });
      const counts: number[] = [];
      for (let i = 0; i < 6; i++) {
        yield* app.tick(DELTA);
        counts.push((yield* app.read(Query.View(Bullets))).count());
      }
      // Spawned on the first tick and the fifth, each there for two ticks.
      expect(counts).toEqual([1, 1, 0, 0, 1, 1]);
    })
  );

  it.effect(
    "despawns its entity on the tick it runs out in a game that lists no plugin",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(App.define({ systems: [Kindle] })).pipe(
          Seed.withSeed(0)
        );
        const last = SPARK_TICK + SPARK_LIFE / DELTA;
        yield* run(app, last - 1);
        expect((yield* app.read(Query.View(Sparks))).count()).toBe(1);
        yield* app.tick(DELTA);
        expect((yield* app.read(Query.View(Sparks))).count()).toBe(0);
      })
  );

  it.effect(
    "lasts as long when a state's hook spawns it as when a system does",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(App.define({ systems: [Announce] })).pipe(
          Seed.withSeed(0)
        );
        const counts: number[] = [];
        for (let i = 0; i <= BANNER_LIFE / DELTA; i++) {
          yield* app.tick(DELTA);
          counts.push((yield* app.read(Query.View(Banners))).count());
        }
        expect(counts).toEqual([1, 1, 0]);
      })
  );
});

const Ember = Component.define(
  "tm/Ember",
  { x: Field.f32 },
  { requires: [Timer.lifetime(0.5)] }
);
const Cinder = Component.tag("tm/Cinder", { requires: [Ember] });
const Kindled = Plugin.make("tm/Kindled", {
  setup: Effect.gen(function* () {
    (yield* Commands.spawns(Cinder)).spawn(Cinder);
  }),
});
const Embers = Query.all(Ember);

describe("a component that requires a lifetime", () => {
  it.effect("despawns with it", () =>
    Effect.gen(function* () {
      const app = yield* App.make(App.define({ plugins: [Kindled] })).pipe(
        Seed.withSeed(0)
      );
      const [cinder] = (yield* app.read(Query.View(Embers))).entities();
      const world = yield* app.read(World);
      expect(world.has(cinder!, Timer.Lifetime)).toBe(true);
      const counts: number[] = [];
      for (let i = 0; i < 3; i++) {
        yield* app.tick(DELTA);
        counts.push((yield* app.read(Query.View(Embers))).count());
      }
      // Half a second, from the first tick: gone on the second.
      expect(counts).toEqual([1, 0, 0]);
    })
  );
});

describe("a system that runs every so often", () => {
  it.effect("runs on the first tick at or after each period", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      const delta = 0.375;
      const expected: number[] = [];
      for (let tick = 1; tick <= 20; tick++) {
        yield* app.tick(delta);
        if (Math.floor(tick * delta) > Math.floor((tick - 1) * delta)) {
          expected.push(tick);
        }
      }
      expect((yield* app.read(Singleton.Read(Log))).waves).toEqual(expected);
      expect(expected.slice(0, 4)).toEqual([3, 6, 8, 11]);
    })
  );

  it.effect("runs once on a tick longer than its period", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      yield* app.tick(2.5);
      yield* app.tick(0.25);
      yield* app.tick(2.5);
      expect((yield* app.read(Singleton.Read(Log))).waves).toEqual([1, 3]);
    })
  );

  it.effect(
    "waits while an earlier condition keeps it from being checked",
    () =>
      Effect.gen(function* () {
        const Gate = Singleton.define(
          "tm/Gate",
          { open: Field.u8 },
          { open: 1 }
        );
        const Shut = Action.define("tm/Shut");
        const shut = Action.handler(Shut, function* () {
          (yield* Singleton.Write(Gate)).open = 0;
        });
        const Gated = System.tick("tm/Gated", function* () {
          const log = yield* Singleton.Write(Log);
          log.waves = [...log.waves, (yield* Time).tick];
        }).pipe(
          System.runIf(
            Effect.map(Singleton.Read(Gate), (gate) => gate.open === 1)
          ),
          Timer.every(1)
        );
        const app = yield* App.make(
          App.define({ systems: [Gated], handlers: [shut] })
        ).pipe(Seed.withSeed(0));
        yield* run(app, 2);
        yield* app.dispatch(Shut);
        yield* run(app, 10);
        expect((yield* app.read(Singleton.Read(Log))).waves).toEqual([]);
      })
  );

  it("refuses a period that is not a positive number", () => {
    const Idle = System.tick("tm/Idle", function* () {});
    for (const seconds of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => Idle.pipe(Timer.every(seconds))).toThrow(
        `Timer.every(${seconds}) on system "tm/Idle"`
      );
    }
  });

  it("does not compile on a system of the frame", () => {
    const Draw = System.frame("tm/Draw", function* () {});
    // @ts-expect-error a frame system has no game time to count
    expect(() => Timer.every(Draw, 1)).not.toThrow();
    // @ts-expect-error in a pipe as well
    expect(() => Draw.pipe(Timer.every(1))).not.toThrow();
    const Late = System.tick("tm/Late", function* () {}).pipe(
      System.inStage("postUpdate"),
      Timer.every(1)
    );
    expect(Late.stage).toBe("postUpdate");
  });
});

// --- what the timers are across saves, rewinds and replays -------------------

/** A game that fires, stops and fires again, and what it logged. */
const played = (app: ShooterApp, from: number, to: number) =>
  Effect.gen(function* () {
    for (let tick = from; tick < to; tick++) {
      if (tick === 3) {
        yield* app.enqueue(Trigger, { held: true });
      }
      if (tick === 14) {
        yield* app.enqueue(Trigger, { held: false });
      }
      if (tick === 17) {
        yield* app.enqueue(Trigger, { held: true });
      }
      yield* app.tick(DELTA);
    }
    return {
      log: yield* app.read(Singleton.Read(Log)),
      hash: yield* hashOf(app),
    };
  });

describe("timers in the world", () => {
  it.effect("fire on the same ticks in a replay", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(3));
      const first = yield* played(app, 0, 30);
      expect(first.log.shots.length).toBeGreaterThan(3);
      expect(first.log.waves.length).toBe(7);
      const again = yield* Replay.verify(yield* Replay.record(app), Shooter, {
        hashEvery: 1,
      });
      expect(yield* again.read(Singleton.Read(Log))).toEqual(first.log);
      expect(yield* hashOf(again)).toBe(first.hash);
    })
  );

  it.effect("go on from a save as they would have", () =>
    Effect.gen(function* () {
      const whole = yield* played(
        yield* App.make(Shooter).pipe(Seed.withSeed(0)),
        0,
        30
      );
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      // Mid-cooldown and mid-period.
      yield* played(app, 0, 11);
      const loaded = yield* App.make(Shooter, {
        save: yield* Save.make(app),
      }).pipe(Seed.withSeed(0));
      expect(yield* played(loaded, 11, 30)).toEqual(whole);
    })
  );

  it.effect("are put back by a rewind", () =>
    Effect.gen(function* () {
      const app = yield* App.make(Shooter).pipe(Seed.withSeed(0));
      yield* played(app, 0, 11);
      const moment = yield* Timeline.capture(app);
      const first = yield* played(app, 11, 30);
      yield* Timeline.rewind(app, moment);
      expect(yield* played(app, 11, 30)).toEqual(first);
    })
  );
});
