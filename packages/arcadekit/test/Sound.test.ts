import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Effect, Exit, Schema, Scope } from "effect";

import {
  Action,
  App,
  Commands,
  Component,
  Driver,
  Event,
  Field,
  Plugin,
  Query,
  Replay,
  Save,
  Seed,
  Singleton,
  Sound,
  State,
  System,
  Test,
  Time,
  World,
} from "../src/index.ts";
import { gameIn, thrown } from "./checks.ts";
import { steered } from "./coinGame.ts";
import * as Menu from "./volumeMenu.ts";

// --- a game that makes noise -------------------------------------------------------
// Balls fall and bounce off the floor. The simulation says so with an
// event, and knows nothing of sound.
const Ball = Component.define("sd/Ball", { y: Field.f32, speed: Field.f32 });
const Balls = Query.all(Ball).pipe(Query.writes(Ball));
const Bounces = Singleton.define(
  "sd/Bounces",
  { count: Field.i32 },
  { count: 0 }
);
const Phase = State.define("sd/Phase", ["playing", "muted"]);

const Bounced = Event.define(
  "sd/Bounced",
  Schema.Struct({ speed: Schema.Finite })
);
const Dropped = Event.define("sd/Dropped");
class TooHigh extends Schema.TaggedError<TooHigh>()("TooHigh", {}) {}
const Drop = Action.define("sd/Drop", {
  payload: Schema.Struct({ height: Schema.Finite }),
  error: TooHigh,
});
const Mute = Action.define("sd/Mute", {
  payload: Schema.Struct({ on: Schema.Boolean }),
});
const Throw = Action.define("sd/Throw", {
  payload: Schema.Struct({ speed: Schema.Finite }),
});

const Fall = System.tick("sd/Fall", function* () {
  const { delta } = yield* Time;
  const bounced = yield* Event.Emitter(Bounced);
  const bounces = yield* Singleton.Write(Bounces);
  let count = 0;
  (yield* Query.View(Balls)).each((ball) => {
    ball.speed += 10 * delta;
    ball.y -= ball.speed * delta;
    if (ball.y <= 0) {
      bounced.emit({ speed: ball.speed });
      ball.y = 0;
      ball.speed = -ball.speed;
      count++;
    }
  });
  if (count > 0) {
    bounces.count += count;
  }
});

/** The game's sounds, by the names a recorder records them by. */
const Sfx = Sound.sheet("sd/Sfx", {
  whoosh: "/whoosh.wav",
  thud: "/thud.wav",
  bang: "/bang.wav",
  click: "/click.wav",
  ping: "/ping.wav",
  anything: "/anything.wav",
  a: "/a.wav",
  b: "/b.wav",
});

/** How often a line was asked what an event sounds like. */
let asked = 0;
const Cues = Sound.cues("sd/Cues", Sfx, ({ thud, whoosh }) => [
  Sound.on(Dropped, whoosh),
  Sound.on(Bounced, ({ speed }) => {
    asked++;
    // A slow one makes no sound at all.
    return speed < 2
      ? undefined
      : {
          cue: thud,
          volume: Math.min(1, speed / 10),
          rate: speed > 8 ? 2 : 1,
        };
  }),
]);

const Rules = Plugin.make("sd/Rules", {
  systems: [Fall],
  handlers: [
    Action.handler(Drop, function* ({ height }) {
      (yield* Event.Emitter(Dropped)).emit();
      if (height > 100) {
        return yield* TooHigh.make({});
      }
      (yield* Commands.spawns(Ball)).spawn(Ball.of({ y: height, speed: 0 }));
    }),
    Action.handler(Mute, function* ({ on }) {
      (yield* State.Setter(Phase)).set(on ? "muted" : "playing");
    }),
    Action.handler(Throw, function* ({ speed }) {
      (yield* Commands.spawns(Ball)).spawn(Ball.of({ y: 0.001, speed }));
    }),
  ],
});
const Game = Plugin.make("sd/Game", {
  plugins: [Rules, Sound.plugin],
  systems: [Cues],
});

const Noisy = App.define({ plugins: [Game] });

const play = Effect.fnUntraced(function* (
  output: Sound.Speaker | undefined,
  seed = 1
) {
  asked = 0;
  return yield* App.make(Noisy, { hashEvery: 1 }).pipe(
    Seed.withSeed(seed),
    Effect.provide(
      output === undefined ? Sound.layerNowhere : Sound.layer(output)
    )
  );
});

/** A ball that hits the floor on the next tick, at `speed`. */
const about = Effect.fnUntraced(function* (
  app: Effect.Success<ReturnType<typeof play>>,
  speed: number
) {
  yield* app.dispatch(Throw, { speed });
});

describe("Sound.cues", () => {
  it.effect(
    "plays a cue once when a rewind runs its tick again, and what the tick now does",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const reins = yield* App.steer(Noisy, {
          hashEvery: 1,
        }).pipe(Seed.withSeed(1), Effect.provide(Sound.layer(sound)));
        const session = steered(reins);
        const { app } = session;
        yield* session.tick(0.1);
        yield* app.frame();
        const moment = yield* session.capture();
        yield* app.enqueue(Drop, { height: 5 });
        yield* session.tick(0.1);
        yield* app.frame();
        expect(sound.played.map((one) => one.cue)).toEqual(["whoosh"]);
        // A session goes back, and runs the tick again with the same drop: it
        // was heard already, so it isn't played twice.
        yield* session.rewind(moment);
        yield* app.enqueue(Drop, { height: 5 });
        yield* session.tick(0.1);
        yield* app.frame();
        expect(sound.played.map((one) => one.cue)).toEqual(["whoosh"]);
        // Gone back again, the tick runs without it: nothing to play. Then a drop
        // of its own, past where the game had got to, is heard.
        yield* session.rewind(moment);
        yield* session.tick(0.1);
        yield* app.frame();
        yield* app.enqueue(Drop, { height: 5 });
        yield* session.tick(0.1);
        yield* app.frame();
        expect(sound.played.map((one) => one.cue)).toEqual([
          "whoosh",
          "whoosh",
        ]);
      })
  );

  it.effect(
    "plays what each event sounds like, once, in the frame after it happened",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const app = yield* play(sound);
        yield* app.dispatch(Drop, { height: 5 });
        // Nothing is played until a frame is drawn: not by the action, not by a tick.
        expect(sound.played).toEqual([]);
        yield* app.tick(0.1);
        expect(sound.played).toEqual([]);
        yield* app.frame();
        expect(sound.played).toEqual([{ cue: "whoosh", volume: 1, rate: 1 }]);
        // Heard once: the next frames have nothing new to play.
        yield* app.frame(0.5);
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played.length).toBe(1);

        // A payload decides the cue, how loud, and how fast.
        yield* about(app, 5);
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played.at(-1)).toEqual({
          cue: "thud",
          volume: 0.6,
          rate: 1,
        });
        yield* about(app, 20);
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played.at(-1)).toEqual({
          cue: "thud",
          volume: 1,
          rate: 2,
        });
        // Or that there is nothing to hear.
        const before = sound.played.length;
        const lines = asked;
        yield* about(app, 0.5);
        yield* app.tick(0.1);
        yield* app.frame();
        expect(asked).toBe(lines + 1);
        expect(sound.played.length).toBe(before);
      })
  );

  it.effect(
    "hears every event of every tick since the last frame, and none twice",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const app = yield* play(sound);
        yield* app.frame();
        // Three ticks and then one frame: a drop in the first, a bounce in the last.
        yield* app.enqueue(Drop, { height: 0.001 });
        yield* app.tick(0.1);
        yield* app.tick(0.1);
        yield* about(app, 6);
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played.map((one) => one.cue)).toEqual(["whoosh", "thud"]);
        // A frame with no tick before it, and ticks with nothing to say.
        yield* app.frame(0.4);
        yield* app.tick(0.001);
        yield* app.frame();
        expect(sound.played.length).toBe(2);
      })
  );

  it.effect(
    "plays a cue once for all the events of a frame that ask for it, as the loudest asked, in the order first asked",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const app = yield* play(sound);
        for (const speed of [3, 9, 4, 0.1]) {
          yield* about(app, speed);
        }
        yield* app.enqueue(Drop, { height: 50 });
        yield* app.enqueue(Drop, { height: 60 });
        yield* app.tick(0.01);
        yield* app.frame();
        // Four bounces and two drops: two sounds. The loudest bounce was the
        // fast one, and it is played at its own rate.
        expect(asked).toBe(4);
        expect(sound.played).toEqual([
          { cue: "whoosh", volume: 1, rate: 1 },
          // The speed is a 32-bit float in the world.
          { cue: "thud", volume: Math.fround(9 + 10 * 0.01) / 10, rate: 2 },
        ]);
        // The next frame's events are another frame's: played again.
        yield* about(app, 3);
        yield* app.tick(0.01);
        yield* app.frame();
        expect(sound.played.length).toBe(3);
        expect(sound.played[2]!.cue).toBe("thud");
        expect(sound.played[2]!.rate).toBe(1);
      })
  );

  it.effect("makes no sound for what a refused action emitted", () =>
    Effect.gen(function* () {
      const sound = Sound.makeRecorder();
      const app = yield* play(sound);
      expect(yield* Effect.exit(app.dispatch(Drop, { height: 500 }))).toEqual(
        Exit.fail(TooHigh.make({}))
      );
      yield* app.enqueue(Drop, { height: 500 });
      yield* app.tick(0.1);
      yield* app.frame();
      expect(sound.played).toEqual([]);
    })
  );

  it.effect(
    "plays nothing while its system does not run, and nothing later of what happened meanwhile",
    () =>
      Effect.gen(function* () {
        const Quiet = Sound.cues("sd/Quiet", Sfx, ({ whoosh }) => [
          Sound.on(Dropped, whoosh),
        ]).pipe(System.runIf(State.is(Phase, "playing")));
        const sound = Sound.makeRecorder();
        const app = yield* App.make(
          App.define({ plugins: [Rules, Sound.plugin], systems: [Quiet] })
        ).pipe(Seed.withSeed(0), Effect.provide(Sound.layer(sound)));
        yield* app.dispatch(Mute, { on: true });
        yield* app.tick(0.1);
        yield* app.dispatch(Drop, { height: 1 });
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played).toEqual([]);
        yield* app.dispatch(Mute, { on: false });
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played).toEqual([]);
        yield* app.dispatch(Drop, { height: 1 });
        yield* app.tick(0.1);
        yield* app.frame();
        expect(sound.played).toEqual([{ cue: "whoosh", volume: 1, rate: 1 }]);
        expect(Quiet.name).toBe("sd/Quiet");
        expect(Quiet.stage).toBe("frame");
      })
  );

  it.effect("reads nothing and plays nothing where sound goes nowhere", () =>
    Effect.gen(function* () {
      const app = yield* play(undefined);
      yield* about(app, 5);
      yield* app.dispatch(Drop, { height: 1 });
      yield* app.tick(0.1);
      yield* app.frame();
      expect(asked).toBe(0);
      // With an output, the same frame asks.
      const heard = yield* play(Sound.makeRecorder());
      yield* about(heard, 5);
      yield* heard.tick(0.1);
      yield* heard.frame();
      expect(asked).toBe(1);
    })
  );

  it.effect("is driven by a driver's frames like anything that draws", () =>
    Effect.gen(function* () {
      const sound = Sound.makeRecorder();
      const app = yield* play(sound);
      const advance = Driver.fixedStep(app, { hz: 10 });
      yield* about(app, 5);
      yield* app.enqueue(Drop, { height: 3 });
      // A frame in which no tick is due plays nothing: nothing happened.
      yield* advance(0.01);
      expect(sound.played).toEqual([]);
      yield* advance(0.1);
      expect(sound.played.map((one) => one.cue)).toEqual(["whoosh", "thud"]);
    })
  );
});

describe("Sound.Player", () => {
  it("is never called by the simulation: a tick system or a handler cannot play", () => {
    System.tick(
      "sd/Loud",
      // @ts-expect-error sound is the frame's
      function* () {
        (yield* Sound.Player).play(Sound.clip("bang"));
      }
    );
    const Bang = Action.define("sd/Bang");
    Action.handler(
      Bang,
      // @ts-expect-error sound is the frame's
      function* () {
        (yield* Sound.Player).play(Sound.clip("bang"));
      }
    );
    // Nor can it take a sheet's sounds, which are only to play.
    System.tick(
      "sd/Sheeted",
      // @ts-expect-error sound is the frame's
      function* () {
        yield* Sound.Clips(Sfx);
      }
    );
    expect(Bang.name).toBe("sd/Bang");
  });

  it.effect(
    "plays for a system of the frame stage, as it is told, once the frame's systems have run",
    () =>
      Effect.gen(function* () {
        let clicks: readonly (Sound.PlayOptions | undefined)[] = [];
        const heard: number[] = [];
        const sound = Sound.makeRecorder();
        const Click = System.frame("sd/Click", function* () {
          const { click } = yield* Sound.Clips(Sfx);
          const player = yield* Sound.Player;
          for (const options of clicks) {
            player.play(click, options);
          }
          // Asked for, and not played yet: the frame is not over.
          heard.push(sound.played.length);
        });
        const app = yield* App.make(
          App.define({ plugins: [Sound.plugin], systems: [Click] })
        ).pipe(Seed.withSeed(0), Effect.provide(Sound.layer(sound)));
        const frame = Effect.fnUntraced(function* (
          ...asked: (Sound.PlayOptions | undefined)[]
        ) {
          clicks = asked;
          sound.played.length = 0;
          yield* app.frame();
          return [...sound.played];
        });
        // As it is, and as it is told.
        expect(yield* frame(undefined)).toEqual([
          { cue: "click", volume: 1, rate: 1 },
        ]);
        expect(yield* frame({ volume: 0.25 })).toEqual([
          { cue: "click", volume: 0.25, rate: 1 },
        ]);
        expect(yield* frame({ rate: 1.5 })).toEqual([
          { cue: "click", volume: 1, rate: 1.5 },
        ]);
        // Not below nothing.
        expect(yield* frame({ volume: -3, rate: 0.5 })).toEqual([
          { cue: "click", volume: 0, rate: 0.5 },
        ]);
        expect(heard).toEqual([0, 0, 0, 0]);
        // Asked several times in one frame it is one sound, as the loudest
        // asked, and of two as loud the first.
        expect(
          yield* frame(
            { volume: 0.5, rate: 2 },
            { volume: 0.9, rate: 3 },
            { volume: 0.9 }
          )
        ).toEqual([{ cue: "click", volume: 0.9, rate: 3 }]);
        // And nothing is left of a frame for the next.
        expect(yield* frame()).toEqual([]);
        expect(app.frameOrder).toEqual([
          "arcadekit/Sound.Begin",
          "sd/Click",
          "arcadekit/Sound.Flush",
        ]);
      })
  );

  it.effect(
    "makes one sound of a cue that several systems play in one frame, whichever they are",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const Theirs = Sound.cues("sd/Theirs", Sfx, ({ thud, whoosh }) => [
          Sound.on(Bounced, { cue: thud, volume: 0.3 }),
          Sound.on(Dropped, whoosh),
        ]);
        const Mine = System.frame("sd/Mine", function* () {
          const { ping, whoosh } = yield* Sound.Clips(Sfx);
          (yield* Sound.Player).play(whoosh, { volume: 0.2, rate: 2 });
          (yield* Sound.Player).play(ping);
        });
        const app = yield* App.make(
          App.define({ plugins: [Game], systems: [Theirs, Mine] })
        ).pipe(Seed.withSeed(0), Effect.provide(Sound.layer(sound)));
        yield* about(app, 5);
        yield* app.dispatch(Drop, { height: 50 });
        yield* app.tick(0.1);
        yield* app.frame();
        // The game's own cues ask for a whoosh and a thud, the second system
        // for both again, and the third for a whoosh: one of each, each as
        // the loudest asked, in the order they were first asked for.
        expect(sound.played.map((one) => one.cue)).toEqual([
          "whoosh",
          "thud",
          "ping",
        ]);
        expect(sound.played[0]).toEqual({ cue: "whoosh", volume: 1, rate: 1 });
        expect(sound.played[1]!.volume).toBeGreaterThan(0.3);
      })
  );

  it.effect("plays nothing that a failed frame asked for", () =>
    Effect.gen(function* () {
      const sound = Sound.makeRecorder();
      let failing = true;
      const Click = System.frame("sd/Click", function* () {
        if (failing) {
          (yield* Sound.Player).play((yield* Sound.Clips(Sfx)).click);
          return yield* Effect.fail("broken");
        }
      });
      const app = yield* App.make(
        App.define({ plugins: [Sound.plugin], systems: [Click] })
      ).pipe(Seed.withSeed(0), Effect.provide(Sound.layer(sound)));
      expect(yield* thrown(app.frame())).toThrow("broken");
      failing = false;
      yield* app.frame();
      expect(sound.played).toEqual([]);
    })
  );

  it.effect("says whether sound goes anywhere", () =>
    Effect.gen(function* () {
      const seen: boolean[] = [];
      const Ask = System.frame("sd/Ask", function* () {
        seen.push((yield* Sound.Player).audible);
        // Playing to nowhere is no mistake.
        (yield* Sound.Player).play((yield* Sound.Clips(Sfx)).anything);
      });
      const Asking = App.define({ plugins: [Sound.plugin], systems: [Ask] });
      yield* (yield* App.make(Asking).pipe(
        Seed.withSeed(0),
        Effect.provide(Sound.layerNowhere)
      )).frame();
      yield* (yield* App.make(Asking).pipe(
        Seed.withSeed(0),
        Effect.provide(Sound.layer(Sound.makeRecorder()))
      )).frame();
      expect(seen).toEqual([false, true]);
    })
  );

  it("is what a plugin's systems need: a game with cues that leaves out Sound.plugin does not compile", () => {
    // Sound.Player is still needed: Sound.plugin provides it.
    expectTypeOf(
      App.make(App.define({ plugins: [Rules], systems: [Cues] })).pipe(
        Seed.withSeed(0)
      )
    ).not.toExtend<Effect.Effect<unknown, never>>();
    expectTypeOf(
      App.make(App.define({ plugins: [Game] })).pipe(
        Seed.withSeed(0),
        Effect.provide(Sound.layerNowhere)
      )
    ).toExtend<Effect.Effect<unknown, never>>();
  });
});

describe("a game with sound", () => {
  it.effect(
    "is the same game as one with none: the same hash, log and saved world, tick for tick",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const heard = yield* App.make(App.define({ plugins: [Game] }), {
          hashEvery: 1,
          verifyFrames: true,
        }).pipe(Seed.withSeed(9), Effect.provide(Sound.layer(sound)));
        // No output, and no system that plays: the rules alone.
        const deaf = yield* App.make(App.define({ plugins: [Rules] }), {
          hashEvery: 1,
        }).pipe(Seed.withSeed(9));
        for (const app of [heard, deaf]) {
          yield* app.dispatch(Drop, { height: 2 });
          yield* app.dispatch(Drop, { height: 0.5 });
        }
        const heardWorld = yield* heard.read(World);
        const deafWorld = yield* deaf.read(World);
        for (let i = 0; i < 80; i++) {
          yield* heard.tick(0.05);
          yield* heard.frame(0.5);
          yield* deaf.tick(0.05);
          expect(heardWorld.hash()).toBe(deafWorld.hash());
        }
        expect(heard.actionLog).toEqual(deaf.actionLog);
        const saves = [
          yield* Effect.exit(Save.make(heard)),
          yield* Effect.exit(Save.make(deaf)),
        ].map((save) =>
          Exit.isSuccess(save) ? gameIn(save.value) : undefined
        );
        expect(saves[0]).toBeDefined();
        // A save lists the game's plugins, and the two games' differ.
        expect({ ...saves[0], plugins: undefined }).toEqual({
          ...saves[1],
          plugins: undefined,
        });
        // And it was heard: every bounce that was fast enough.
        expect(
          (yield* heard.read(Singleton.Read(Bounces))).count
        ).toBeGreaterThan(5);
        expect(
          sound.played.filter((one) => one.cue === "thud").length
        ).toBeGreaterThan(5);
        expect(sound.played.filter((one) => one.cue === "whoosh").length).toBe(
          1
        );
      })
  );

  it.effect(
    "replays in silence: a replay runs no frame, and plays nothing",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const app = yield* play(sound, 3);
        yield* app.dispatch(Drop, { height: 1 });
        for (let i = 0; i < 30; i++) {
          yield* app.tick(0.05);
          yield* app.frame();
        }
        expect(sound.played.length).toBeGreaterThan(1);
        const again = Sound.makeRecorder();
        const recording = yield* Replay.record(app);
        const replayed = yield* Replay.verify(recording, Noisy, {
          hashEvery: 1,
        }).pipe(Effect.provide(Sound.layer(again)));
        expect((yield* replayed.read(World)).hash()).toBe(
          (yield* app.read(World)).hash()
        );
        expect(again.played).toEqual([]);
      })
  );
});

describe("Sound.makeRecorder", () => {
  it.effect(
    "notes what it was asked to play, oldest first, and plays nothing",
    () =>
      Effect.gen(function* () {
        const { a, b } = yield* Effect.provide(
          Sound.Clips(Sfx),
          Sound.layerNowhere
        );
        const sound = Sound.makeRecorder();
        const ended: string[] = [];
        sound.play(a, { volume: 1, rate: 1 }, () => ended.push("a"));
        sound.play(b, { volume: 0.5, rate: 2 }, () => ended.push("b"));
        expect(sound.played).toEqual([
          { cue: "a", volume: 1, rate: 1 },
          { cue: "b", volume: 0.5, rate: 2 },
        ]);
        // Its cues sound until it ends them, each once.
        expect(ended).toEqual([]);
        sound.end();
        sound.end();
        expect(ended).toEqual(["a", "b"]);
        // Each its own.
        expect(Sound.makeRecorder().played).toEqual([]);
      })
  );
});

describe("a cue sheet", () => {
  it.effect(
    "names each sound as a clip, and a cue that is not in it doesn't compile",
    () =>
      Effect.gen(function* () {
        const Named = Sound.sheet("sd/Named", {
          coin: "/coin.wav",
          thud: "/thud.wav",
        });
        const sounds = yield* Effect.provide(
          Sound.Clips(Named),
          Sound.layerNowhere
        );
        expect(Named.name).toBe("sd/Named");
        expect(Object.keys(sounds)).toEqual(["coin", "thud"]);
        expect(sounds.coin).toBeInstanceOf(Sound.Clip);
        expect(sounds.coin.name).toBe("coin");
        const lines = [
          Sound.on(Dropped, sounds.coin),
          // @ts-expect-error A sound the sheet doesn't have.
          Sound.on(Dropped, sounds.coni),
          // @ts-expect-error A name is no sound: a sheet's sound is.
          Sound.on(Dropped, "coin"),
        ];
        expect(lines.length).toBe(3);
        // @ts-expect-error Its sounds are Sound.Clips': a game has none outside it.
        expect(Named.coin).toBeUndefined();
      })
  );

  it("is played only where it is had: a game that plays from it requires it of what runs the game", () => {
    const Tunes = Sound.sheet("sd/Tunes", { theme: "/theme.ogg" });
    const Theme = Sound.music("sd/Theme", function* () {
      return (yield* Sound.Clips(Tunes)).theme;
    });
    const Tuned = App.define({ plugins: [Game], systems: [Theme] });
    // Of every sheet the game plays from, cues and music alike.
    expectTypeOf(App.make(Tuned).pipe(Seed.withSeed(0))).toExtend<
      Effect.Effect<
        unknown,
        never,
        Sound.Plays<"sd/Sfx"> | Sound.Plays<"sd/Tunes">
      >
    >();
    expectTypeOf(App.make(Tuned).pipe(Seed.withSeed(0))).not.toExtend<
      Effect.Effect<unknown, never, Sound.Plays<"sd/Sfx">>
    >();
    // A speaker of one's own has them all, and so has nowhere.
    expectTypeOf(
      App.make(Tuned).pipe(
        Seed.withSeed(0),
        Effect.provide(Sound.layer(Sound.makeRecorder()))
      )
    ).toExtend<Effect.Effect<unknown, never>>();
    expectTypeOf(
      App.make(Tuned).pipe(Seed.withSeed(0), Effect.provide(Sound.layerNowhere))
    ).toExtend<Effect.Effect<unknown, never>>();
    expectTypeOf(Test.make(Tuned).pipe(Seed.withSeed(0))).toExtend<
      Effect.Effect<unknown, never>
    >();
  });

  it.effect(
    "is recorded by its names, and a clip of a bundle with itself",
    () =>
      Effect.gen(function* () {
        const Recorded = Sound.sheet("sd/Recorded", { coin: "/coin.wav" });
        const { coin } = yield* Effect.provide(
          Sound.Clips(Recorded),
          Sound.layerNowhere
        );
        const loaded = Sound.clip("chirp", { samples: 2 });
        const sound = Sound.makeRecorder();
        sound.play(coin, { volume: 1, rate: 1 }, () => {});
        sound.play(loaded, { volume: 1, rate: 1 }, () => {});
        sound.music("music", coin, { volume: 1, fade: 0, once: false });
        expect(sound.played).toEqual([
          { cue: "coin", volume: 1, rate: 1 },
          { cue: "chirp", volume: 1, rate: 1, clip: loaded },
        ]);
        expect(sound.scored).toEqual([
          { channel: "music", track: "coin", volume: 1, fade: 0 },
        ]);
      })
  );
});

describe("a paced sound", () => {
  const Hits = Sound.sheet("sd/Hits", {
    hit: { file: "/hit.wav", maxVoices: 3 },
    step: { file: "/step.wav", minGap: 0.1 },
    tick: { file: "/tick.wav", minGap: 0.05 },
    swing: { file: "/swing.wav", rateJitter: 0.1, volumeJitter: 0.2 },
  });

  /** An app whose every frame plays one sound of `Hits` as many times as `plays.times`. */
  const playing = Effect.fnUntraced(function* (
    cue: "hit" | "step" | "tick" | "swing",
    options?: Sound.PlayOptions,
    seed = 1
  ) {
    const sound = Sound.makeRecorder();
    const plays = { times: 1 };
    const Hit = System.frame("sd/Hit", function* () {
      const clip = (yield* Sound.Clips(Hits))[cue];
      const player = yield* Sound.Player;
      for (let i = 0; i < plays.times; i++) {
        player.play(clip, options);
      }
    });
    const app = yield* App.make(
      App.define({ plugins: [Sound.plugin], systems: [Hit] }),
      { verifyFrames: true }
    ).pipe(Seed.withSeed(seed), Effect.provide(Sound.layer(sound)));
    return { app, sound, plays };
  });

  it.effect(
    "starts no more of it at once than its maxVoices, and again once they end",
    () =>
      Effect.gen(function* () {
        const { app, plays, sound } = yield* playing("hit");
        plays.times = 10;
        // Ten plays in one frame are one, as of any cue.
        yield* app.frame(1, 1 / 60);
        expect(sound.played.length).toBe(1);
        // Each frame starts one while the others sound, up to three.
        for (let i = 0; i < 5; i++) {
          yield* app.frame(1, 1 / 60);
        }
        expect(sound.played.length).toBe(3);
        // They end, and it starts again, up to three.
        sound.end();
        yield* app.frame(1, 1 / 60);
        expect(sound.played.length).toBe(4);
        for (let i = 0; i < 5; i++) {
          yield* app.frame(1, 1 / 60);
        }
        expect(sound.played.length).toBe(6);
      })
  );

  it.effect(
    "starts it no sooner than its minGap after its last start, in the frames' seconds",
    () =>
      Effect.gen(function* () {
        const step = yield* playing("step");
        // Two plays 0.05 s apart start one.
        yield* step.app.frame(1, 0.05);
        yield* step.app.frame(1, 0.05);
        expect(step.sound.played.length).toBe(1);
        // 0.1 s after it, another.
        yield* step.app.frame(1, 0.05);
        expect(step.sound.played.length).toBe(2);
        // At 60 frames a second, a gap of 0.05 s is every third frame.
        const tick = yield* playing("tick");
        const started: number[] = [];
        for (let frame = 1; frame <= 12; frame++) {
          const before = tick.sound.played.length;
          yield* tick.app.frame(1, 1 / 60);
          if (tick.sound.played.length > before) {
            started.push(frame);
          }
        }
        expect(started).toEqual([1, 4, 7, 10]);
      })
  );

  it.effect(
    "draws each start's rate and volume within its jitter, the same from the same seed, and leaves the game as it was",
    () =>
      Effect.gen(function* () {
        const heard = Effect.fnUntraced(function* (seed: number) {
          // Made with verifyFrames: a frame that drew from the world's
          // generator would fail.
          const { app, sound } = yield* playing(
            "swing",
            { volume: 0.5, rate: 2 },
            seed
          );
          for (let i = 0; i < 40; i++) {
            yield* app.frame(1, 1 / 60);
          }
          return sound.played;
        });
        const played = yield* heard(7);
        const rates = played.map((one) => one.rate);
        const volumes = played.map((one) => one.volume);
        expect(played.length).toBe(40);
        for (const rate of rates) {
          expect(rate).toBeGreaterThanOrEqual(1.8);
          expect(rate).toBeLessThanOrEqual(2.2);
        }
        for (const volume of volumes) {
          expect(volume).toBeGreaterThanOrEqual(0.4);
          expect(volume).toBeLessThanOrEqual(0.6);
        }
        // Each its own, on both sides of what was asked.
        expect(new Set(rates).size).toBe(40);
        expect(Math.min(...rates)).toBeLessThan(2);
        expect(Math.max(...rates)).toBeGreaterThan(2);
        expect(Math.min(...volumes)).toBeLessThan(0.5);
        expect(Math.max(...volumes)).toBeGreaterThan(0.5);
        expect(yield* heard(7)).toEqual(played);
        expect(yield* heard(8)).not.toEqual(played);
      })
  );

  it("is refused when its pace is out of range", () => {
    const pacing = (pace: Omit<Sound.SheetEntry, "file">) => () =>
      Sound.sheet("sd/Bad", { hit: { file: "/hit.wav", ...pace } });
    for (const wrong of [
      { maxVoices: 0 },
      { maxVoices: 1.5 },
      { minGap: -1 },
      { rateJitter: 1 },
      { volumeJitter: 1.5 },
      { minGap: Number.NaN },
    ]) {
      expect(pacing(wrong)).toThrow(
        'The sound "hit" of the sheet "sd/Bad" is paced out of range'
      );
    }
    expect(
      pacing({ maxVoices: 1, rateJitter: 0.99, volumeJitter: 1 })
    ).not.toThrow();
  });
});

describe("a bus", () => {
  it.effect(
    "is set by a frame system from the game's settings: the music at half and the effects silent while both play, and back",
    () =>
      Effect.gen(function* () {
        const game = yield* Test.make(Menu.Game).pipe(Seed.withSeed(0));
        yield* game.app.dispatch(Menu.Catch);
        yield* game.step();
        expect(game.sound.played).toEqual([
          { cue: "coin", volume: 1, rate: 1 },
        ]);
        expect(game.sound.scored).toEqual([
          { channel: "music", track: "theme", volume: 1, fade: 0.5 },
        ]);

        // The menu: the music at half, the effects off.
        yield* game.app.dispatch(Menu.Choose, { music: 0.5, effects: false });
        yield* game.app.dispatch(Menu.Catch);
        yield* game.step();
        // The coin is played silent, and the theme plays on at half, at once.
        expect(game.sound.played.at(-1)).toEqual({
          cue: "coin",
          volume: 0,
          rate: 1,
        });
        expect(game.sound.scored.at(-1)).toEqual({
          channel: "music",
          track: "theme",
          volume: 0.5,
          fade: 0,
        });
        // Set again each frame, it is no change.
        yield* game.step();
        expect(game.sound.scored.length).toBe(2);

        yield* game.app.dispatch(Menu.Choose, { music: 1, effects: true });
        yield* game.app.dispatch(Menu.Catch);
        yield* game.step();
        expect(game.sound.played.at(-1)).toEqual({
          cue: "coin",
          volume: 1,
          rate: 1,
        });
        expect(game.sound.scored.at(-1)).toEqual({
          channel: "music",
          track: "theme",
          volume: 1,
          fade: 0,
        });
      })
  );

  it.effect(
    "scales only what plays on it: a cue or a channel that names another bus is as loud as it asks",
    () =>
      Effect.gen(function* () {
        const Buzz = Sound.sheet("sd/Buses", {
          click: "/click.wav",
          hum: "/hum.wav",
        });
        const UiBus = Sound.bus("ui");
        const sound = Sound.makeRecorder();
        const Loud = System.frame("sd/Loud", function* () {
          const { click, hum } = yield* Sound.Clips(Buzz);
          const player = yield* Sound.Player;
          player.volume(Sound.EffectsBus, 0.25);
          player.volume(Sound.MusicBus, 0);
          player.play(click, { volume: 0.8 });
          player.play(hum, { bus: UiBus });
          player.music("ui", hum, { bus: UiBus, fade: 0 });
        });
        const app = yield* App.make(
          App.define({ plugins: [Sound.plugin], systems: [Loud] })
        ).pipe(Seed.withSeed(0), Effect.provide(Sound.layer(sound)));
        yield* app.frame();
        expect(sound.played).toEqual([
          { cue: "click", volume: 0.2, rate: 1 },
          { cue: "hum", volume: 1, rate: 1 },
        ]);
        expect(sound.scored).toEqual([
          { channel: "ui", track: "hum", volume: 1, fade: 0 },
        ]);
      })
  );

  it("is a bus that was declared, or doesn't compile", () => {
    const UiBus = Sound.bus("ui");
    const Buses = { music: Sound.MusicBus, ui: UiBus };
    const Declared = Sound.sheet("sd/Declared", { click: "/click.wav" });
    const Menu = System.frame("sd/Menu", function* () {
      const { click } = yield* Sound.Clips(Declared);
      const player = yield* Sound.Player;
      player.volume(UiBus, 0.5);
      // @ts-expect-error A bus is a declared value, never a name.
      player.volume("musci", 0.5);
      // @ts-expect-error No bus of that name was declared.
      player.volume(Buses.musci, 0.5);
      // @ts-expect-error The bus of a cue is a declared one too.
      player.play(click, { bus: "ui" });
    });
    const Cues = Sound.cues("sd/Declared", Declared, ({ click }) => [
      // @ts-expect-error The bus of a cue is a declared one too.
      Sound.on(Dropped, { cue: click, bus: "effects" }),
    ]);
    expect([Menu.stage, Cues.stage]).toEqual(["frame", "frame"]);
    expect([Sound.MusicBus.name, Sound.EffectsBus.name, UiBus.name]).toEqual([
      "music",
      "effects",
      "ui",
    ]);
  });

  it.effect("refuses a volume below silence or that is no number", () =>
    Effect.gen(function* () {
      for (const volume of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
        const Wrong = System.frame("sd/Wrong", function* () {
          (yield* Sound.Player).volume(Sound.MusicBus, volume);
        });
        const app = yield* App.make(
          App.define({ plugins: [Sound.plugin], systems: [Wrong] })
        ).pipe(
          Seed.withSeed(0),
          Effect.provide(Sound.layer(Sound.makeRecorder()))
        );
        expect(yield* thrown(app.frame())).toThrow(
          `The bus "music" was given the volume ${volume}.`
        );
      }
    })
  );
});

describe("Sound.openPlayer", () => {
  it.effect(
    "plays at once with no app: a cue as often as it is asked, and a channel's change once, at the volumes of its own buses",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const scope = Scope.makeUnsafe();
        const player = yield* Sound.openPlayer.pipe(
          Scope.provide(scope),
          Effect.provide(Sound.layer(sound))
        );
        const { a, b, click } = yield* Effect.provide(
          Sound.Clips(Sfx),
          Sound.layerNowhere
        );
        expect(player.audible).toBe(true);
        // A button pressed twice: each press is heard, at once.
        player.play(click);
        player.play(click, { volume: 0.5, rate: 2 });
        expect(sound.played).toEqual([
          { cue: "click", volume: 1, rate: 1 },
          { cue: "click", volume: 0.5, rate: 2 },
        ]);
        // A screen that sets its music each time it is drawn says it once.
        player.music("menu", a);
        player.music("menu", a);
        // A later track takes over, fading as asked.
        player.music("menu", b, { fade: 1 });
        // The music at half: what plays on it is made softer at once.
        player.volume(Sound.MusicBus, 0.5);
        expect(sound.scored).toEqual([
          { channel: "menu", track: "a", volume: 1, fade: 0.5 },
          { channel: "menu", track: "b", volume: 1, fade: 1 },
          { channel: "menu", track: "b", volume: 0.5, fade: 0 },
        ]);
        player.volume(Sound.EffectsBus, 0.25);
        player.play(click, { volume: 0.8 });
        expect(sound.played.at(-1)).toEqual({
          cue: "click",
          volume: 0.2,
          rate: 1,
        });
        expect(() => player.volume(Sound.MusicBus, -1)).toThrow(
          'The bus "music" was given the volume -1.'
        );
        // Its scope closed, its music stops at once.
        yield* Scope.close(scope, Exit.void);
        expect(sound.scored.at(-1)).toEqual({
          channel: "menu",
          track: undefined,
          volume: 0,
          fade: 0,
        });
        expect(sound.playing.size).toBe(0);
        // Where nothing says where sound goes, it goes nowhere.
        expect((yield* Effect.scoped(Sound.openPlayer)).audible).toBe(false);
      })
  );

  it.effect(
    "plays its music on while an app is made and closed, which silences only its own",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const scope = Scope.makeUnsafe();
        const player = yield* Sound.openPlayer.pipe(
          Scope.provide(scope),
          Effect.provide(Sound.layer(sound))
        );
        const { a } = yield* Effect.provide(
          Sound.Clips(Sfx),
          Sound.layerNowhere
        );
        player.music("menu", a);
        for (const _run of [1, 2]) {
          const app = yield* App.make(Menu.Game).pipe(
            Seed.withSeed(0),
            Effect.provide(Sound.layer(sound))
          );
          yield* app.frame();
          expect(Object.fromEntries(sound.playing)).toEqual({
            menu: "a",
            music: "theme",
          });
          yield* app.close;
          expect(Object.fromEntries(sound.playing)).toEqual({ menu: "a" });
        }
        // Told once, and never again: it played on throughout.
        player.music("menu", a);
        expect(
          sound.scored.filter(({ channel }) => channel === "menu")
        ).toEqual([{ channel: "menu", track: "a", volume: 1, fade: 0.5 }]);
        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "follows no display, since no run plays it: a tab hidden and a run set aside beside it leave its music playing",
    () =>
      Effect.gen(function* () {
        const sound = Sound.makeRecorder();
        const display = Driver.makeManualDisplay();
        const player = yield* Sound.openPlayer.pipe(
          Effect.provide(Sound.layer(sound)),
          Effect.provideService(Driver.Display, display)
        );
        const { a } = yield* Effect.provide(
          Sound.Clips(Sfx),
          Sound.layerNowhere
        );
        player.music("menu", a);
        const run = yield* Driver.start(Menu.Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Sound.layer(sound)),
          Effect.provideService(Driver.Display, display)
        );
        display.frame(0);
        expect(Object.fromEntries(sound.playing)).toEqual({
          menu: "a",
          music: "theme",
        });
        // The run's music falls silent while its tab is hidden, under a
        // speaker that never sleeps, and while it is set aside.
        display.hide();
        expect(Object.fromEntries(sound.playing)).toEqual({ menu: "a" });
        display.show();
        display.frame(1000 / 60);
        expect(Object.fromEntries(sound.playing)).toEqual({
          menu: "a",
          music: "theme",
        });
        yield* run.setAside;
        expect(Object.fromEntries(sound.playing)).toEqual({ menu: "a" });
        // Told once, and never again.
        expect(
          sound.scored.filter(({ channel }) => channel === "menu")
        ).toEqual([{ channel: "menu", track: "a", volume: 1, fade: 0.5 }]);
      }).pipe(Effect.scoped)
  );
});
