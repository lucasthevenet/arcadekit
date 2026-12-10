import { assert, describe, expect, expectTypeOf, it, vi } from "@effect/vitest";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Fiber,
  Layer,
  Schema,
  Scope,
  Stream,
} from "effect";

import * as Browser from "../src/Browser/Browser.ts";
import {
  Action,
  App,
  Assets,
  Commands,
  Component,
  Driver,
  Field,
  Frame,
  Input,
  Plugin,
  Query,
  Save,
  Seed,
  Singleton,
  Sound,
  System,
  Time,
  View,
} from "../src/index.ts";

const Ball = Component.define("run/Ball", { x: Field.f32, vx: Field.f32 });
const Balls = Query.all(Ball).pipe(Query.writes(Ball));
const Rolling = Query.all(Ball);
const Score = Singleton.define(
  "run/Score",
  { points: Field.i32 },
  { points: 0 }
);
const Add = Action.define("run/Add", {
  payload: Schema.Struct({ by: Schema.Int }),
});
const add = Action.handler(Add, function* ({ by }) {
  (yield* Singleton.Write(Score)).points += by;
});

/** A frame every 1/60 s, starting at `from` milliseconds. */
const turn = (
  display: Driver.ManualDisplay,
  frames: number,
  from = 0
): void => {
  for (let i = 0; i < frames; i++) {
    display.frame(from + (i * 1000) / 60);
  }
};

/** A game that says what it holds on to, and when it lets go. */
const makeGame = () => {
  const log: string[] = [];
  const Roll = System.tick("Roll", function* () {
    const { delta } = yield* Time;
    (yield* Query.View(Balls)).each((ball) => {
      ball.x += ball.vx * delta;
    });
  });
  const Draw = System.frame("Draw", function* () {
    if ((yield* Frame).count === 1) {
      log.push("first frame");
    }
  });
  const Game = Plugin.make("Game", {
    handlers: [add],
    systems: [Roll, Draw],
    layer: Layer.effectDiscard(
      Effect.acquireRelease(
        Effect.sync(() => log.push("sound opened")),
        () => Effect.sync(() => log.push("sound closed"))
      )
    ),
    setup: Effect.map(Commands.spawns(Ball), (commands) => {
      log.push("setup");
      commands.spawn(Ball.of({ x: 0, vx: 60 }));
    }),
  });
  return { Game, log };
};

const position = Effect.fnUntraced(function* (app: App.Any) {
  let x = Number.NaN;
  (yield* app.read(Query.View(Rolling))).each((ball) => {
    ({ x } = ball);
  });
  return x;
});

/**
 * Runs a game as `Driver.run` runs it, until interrupted, and hands its app
 * to `made` once it is made.
 */
const played = <
  S extends App.Systems,
  H extends App.Handlers,
  P extends App.Plugins,
>(
  game: App.Game<S, H, P>,
  options: Driver.StepOptions & App.StartOptions<Save.Save | undefined>,
  made: (app: App.App<App.TickError<S, P>, App.AllHandlers<H, P>>) => void
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const run = yield* Driver.start(game, options).pipe(Seed.withSeed(0));
      made(run.app);
      return yield* run.join;
    })
  );

const Jump = Input.button("run/Jump", ["Space"]);
const Controls = Input.controls("run/Controls", [Jump]);
const Heard = Action.define("run/Heard", {
  payload: Schema.Struct({ keys: Schema.Array(Schema.String) }),
});

/**
 * Starts a game whose player jumps with Space, on a display and devices of
 * its own. Each tick says what Space and the jump did, as `t2 Space:DP
 * Jump:DP`: down, or `-`, then pressed and released. Its input stage issues
 * `Heard` with the keys pressed, and `heard` lists them as it is applied.
 */
const startJumping = Effect.fnUntraced(function* () {
  const display = Driver.makeManualDisplay();
  const keys = Input.makeManualSource();
  const seen: string[] = [];
  const heard: string[] = [];
  const said = (down: boolean, pressed: boolean, released: boolean) =>
    `${down ? "D" : "-"}${pressed ? "P" : ""}${released ? "R" : ""}`;
  const Game = App.define({
    plugins: [Controls],
    handlers: [
      Action.handler(Heard, function* ({ keys }) {
        heard.push(keys.join(" "));
      }),
    ],
    systems: [
      System.input("run/Hear", function* () {
        const { pressed } = yield* Input.Devices;
        if (pressed.length > 0) {
          (yield* Action.Actions).enqueue(Heard, { keys: pressed });
        }
      }),
      System.tick("run/Read", function* () {
        const keyboard = yield* Input.Keyboard;
        const jump = yield* Input.Read(Jump);
        const space = said(
          keyboard.down("Space"),
          keyboard.pressed("Space"),
          keyboard.released("Space")
        );
        seen.push(
          `t${(yield* Time).tick} Space:${space} Jump:${said(jump.held, jump.pressed, jump.released)}`
        );
      }),
    ],
  });
  const run = yield* Driver.start(Game, { hz: 60 }).pipe(
    Seed.withSeed(0),
    Effect.provide(Input.layer(keys)),
    Effect.provideService(Driver.Display, display)
  );
  return { display, heard, keys, run, seen };
});

describe("Driver.run", () => {
  it.effect(
    "makes the app, follows the display, and leaves nothing running when it is interrupted",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        let made: App.Any | undefined;
        const fiber = yield* Effect.forkChild(
          played(App.define({ plugins: [Game] }), { hz: 60 }, (app) => {
            log.push("made");
            made = app;
          }).pipe(Effect.provideService(Driver.Display, display)),
          { startImmediately: true }
        );
        // Made, with its setup run.
        expect(log).toEqual(["sound opened", "setup", "made"]);
        expect(display.pending).toBe(1);
        expect(display.watching).toBe(1);
        turn(display, 4);
        expect(made!.time.tick).toBe(3);
        expect(yield* position(made!)).toBeCloseTo(3, 4);
        expect(log.at(-1)).toBe("first frame");
        // It does not end by itself.
        expect(fiber.pollUnsafe()).toBeUndefined();

        yield* Fiber.interrupt(fiber);
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
        expect(log.slice(4)).toEqual(["sound closed"]);
        expect(display.frame(1000)).toBe(0);
        expect(made!.time.tick).toBe(3);
      })
  );

  it("fails with and needs what its game does, and not what the place it is put in allows", () => {
    const { Game } = makeGame();
    class Menu extends Context.Service<Menu, {}>()("run/Placed") {}
    class Lost extends Data.TaggedError("Lost")<{}> {}
    // Put where an effect that may fail and need more is expected, a game
    // that needs nothing still fails with nothing and needs nothing.
    const game = Driver.run(App.define({ plugins: [Game] }), {
      hz: 60,
    }).pipe(Seed.withSeed(0)) satisfies Effect.Effect<never, Lost, Menu>;
    expectTypeOf(game).toEqualTypeOf<Effect.Effect<never>>();
    // Nor does a session.
    const session: Driver.Paced & Driver.Closes = {
      hz: 60,
      tick: () => Effect.void,
      frame: () => Effect.void,
      close: Effect.void,
    };
    const online = Driver.run(Effect.succeed(session)).pipe(
      Seed.withSeed(0)
    ) satisfies Effect.Effect<never, Lost, Menu>;
    expectTypeOf(online).toEqualTypeOf<Effect.Effect<never>>();
  });

  it.effect(
    "fails with what making the app fails with, holding on to nothing",
    () =>
      Effect.gen(function* () {
        class NoCanvas extends Data.TaggedError("NoCanvas")<{}> {}
        class NoSound extends Data.TaggedError("NoSound")<{}> {}
        const { Game } = makeGame();
        const display = Driver.makeManualDisplay();
        const Silent = Plugin.make("Silent", {
          layer: Layer.effectDiscard(Effect.fail(new NoSound())),
        });
        const exit = yield* Effect.exit(
          Driver.run(App.define({ plugins: [Silent] }), { hz: 60 }).pipe(
            Seed.withSeed(0)
          )
        ).pipe(Effect.provideService(Driver.Display, display));
        // Typed: what making the app can fail with, and nothing else.
        const typed: Exit.Exit<never, NoSound> = exit;
        expect(
          Cause.squash((typed as Exit.Failure<never, NoSound>).cause)
        ).toEqual(new NoSound());
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);

        // A step tapped onto the making, which would leave the app open when it
        // fails, has nowhere to go.
        void Driver.run(
          // @ts-expect-error it takes the game, and makes the app itself
          App.make(App.define({ plugins: [Game] })).pipe(
            Seed.withSeed(0),
            Effect.tap(() => Effect.fail(new NoCanvas()))
          ),
          { hz: 60 }
        ).pipe(Seed.withSeed(0));
      })
  );

  it.effect(
    "goes on from a save when given one, and says why when the save cannot be loaded",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        let made: App.Any | undefined;
        const keep = (app: App.Any): void => {
          made = app;
        };
        const first = yield* Effect.forkChild(
          played(App.define({ plugins: [Game] }), { hz: 60 }, keep).pipe(
            Effect.provideService(Driver.Display, display)
          ),
          { startImmediately: true }
        );
        turn(display, 6);
        const taken = yield* Effect.exit(Save.make(made!));
        assert(Exit.isSuccess(taken));
        const save = taken.value;
        expect(made!.time.tick).toBe(5);
        yield* Fiber.interrupt(first);

        log.length = 0;
        const second = yield* Effect.forkChild(
          played(App.define({ plugins: [Game] }), { save, hz: 60 }, keep).pipe(
            Effect.provideService(Driver.Display, display)
          ),
          { startImmediately: true }
        );
        // No setup: the save holds what it spawned.
        expect(log).toEqual(["sound opened"]);
        expect(made!.time.tick).toBe(5);
        expect(yield* position(made!)).toBeCloseTo(5, 4);
        turn(display, 3, 5000);
        expect(made!.time.tick).toBe(7);
        expect(yield* position(made!)).toBeCloseTo(7, 4);
        yield* Fiber.interrupt(second);

        // A save of a game that this is not.
        const exit = yield* Effect.exit(
          Driver.run(App.define({ systems: [] }), {
            save: { ...save, world: new Uint8Array([1, 2, 3]) },
            hz: 60,
          }).pipe(Seed.withSeed(0))
        ).pipe(Effect.provideService(Driver.Display, display));
        const typed: Exit.Exit<never, Save.LoadRefused> = exit;
        expect(Exit.isFailure(typed)).toBe(true);
        expect(
          Cause.squash((typed as Exit.Failure<never, Save.LoadRefused>).cause)
        ).toBeInstanceOf(Save.LoadRefused);
        expect(display.pending).toBe(0);
        // Without a save, loading is not among what can go wrong.
        const fresh: Effect.Effect<never, never> = Driver.run(
          App.define({ systems: [] }),
          { hz: 60 }
        ).pipe(Seed.withSeed(0));
        void fresh;
      })
  );

  it.effect(
    "fails with what a tick fails with, which a program catches by its tag, and lets go of everything",
    () =>
      Effect.gen(function* () {
        class Jammed extends Data.TaggedError("Jammed")<{}> {}
        const { Game, log } = makeGame();
        const Jam = System.tick("Jam", function* () {
          if ((yield* Time).tick === 2) {
            return yield* new Jammed();
          }
        });
        const display = Driver.makeManualDisplay();
        const fiber = yield* Effect.forkChild(
          Driver.run(App.define({ plugins: [Game], systems: [Jam] }), {
            hz: 60,
          }).pipe(
            Seed.withSeed(0),
            Effect.provideService(Driver.Display, display),
            Effect.catchTag("Jammed", (jammed) => Effect.succeed(jammed))
          ),
          { startImmediately: true }
        );
        turn(display, 3);
        expect(yield* Fiber.await(fiber)).toEqual(Exit.succeed(new Jammed()));
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
        expect(log.includes("sound closed")).toBe(true);
      })
  );

  it.effect(
    "runs a game that moves when its player does: drawn every frame, and ticked only while something waits",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        let frames = 0;
        const Count = System.frame("run/Count", function* () {
          frames++;
        });
        let made: App.Any | undefined;
        let ask = (_by: number): Effect.Effect<void> => Effect.void;
        const fiber = yield* Effect.forkChild(
          played(
            App.define({ handlers: [add], systems: [Count] }),
            { hz: 60, ticks: "whenNeeded" },
            (app) => {
              made = app;
              ask = (by) => Effect.orDie(app.enqueue(Add, { by }));
            }
          ).pipe(Effect.provideService(Driver.Display, display)),
          { startImmediately: true }
        );
        let now = 0;
        const repaint = (count: number): void => {
          for (let i = 0; i < count; i++) {
            display.frame(now);
            now += 1000 / 60;
          }
        };
        repaint(90);
        expect(frames).toBe(90);
        // The tick a new game runs, which changes nothing but its time.
        expect(made!.time.tick).toBe(1);
        // A move: the tick that applies it, and the one that finds nothing
        // more to change.
        yield* ask(4);
        repaint(1);
        expect(made!.time.tick).toBe(2);
        expect((yield* made!.read(Singleton.Read(Score))).points).toBe(4);
        repaint(60);
        expect(made!.time.tick).toBe(3);
        expect(frames).toBe(151);
        yield* Fiber.interrupt(fiber);
        expect(display.pending).toBe(0);
      })
  );

  it.effect("passes on how a long stall is handled", () =>
    Effect.gen(function* () {
      const { Game } = makeGame();
      const display = Driver.makeManualDisplay();
      let made: App.Any | undefined;
      const fiber = yield* Effect.forkChild(
        played(
          App.define({ plugins: [Game] }),
          { hz: 60, maxStepsPerCall: 2 },
          (app) => {
            made = app;
          }
        ).pipe(Effect.provideService(Driver.Display, display)),
        { startImmediately: true }
      );
      display.frame(0);
      display.frame(3000);
      expect(made!.time.tick).toBe(2);
      yield* Fiber.interrupt(fiber);
    })
  );

  it.effect(
    "keeps what is provided to it for as long as it runs, as a page's devices need",
    () =>
      Effect.gen(function* () {
        // A page that counts who is listening to it.
        class Page extends EventTarget {
          listening = 0;

          override addEventListener(
            type: string,
            listener: EventListenerOrEventListenerObject | null
          ): void {
            this.listening++;
            super.addEventListener(type, listener);
          }

          override removeEventListener(
            type: string,
            listener: EventListenerOrEventListenerObject | null
          ): void {
            this.listening--;
            super.removeEventListener(type, listener);
          }
        }
        const page = new Page();
        const display = Driver.makeManualDisplay();
        const seen: boolean[] = [];
        const Watch = System.tick("Watch", function* () {
          seen.push((yield* Input.Keyboard).down("KeyA"));
        });
        const fiber = yield* Effect.forkChild(
          Driver.run(
            App.define({ plugins: [Input.plugin], systems: [Watch] }),
            {
              hz: 60,
            }
          ).pipe(
            Seed.withSeed(0),
            // The page's devices, and a display turned by hand in place of the
            // page's: what is provided nearer the game is the one it gets.
            Effect.provideService(Driver.Display, display),
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            )
          ),
          { startImmediately: true }
        );
        expect(page.listening).toBe(8);
        turn(display, 2);
        page.dispatchEvent(
          Object.assign(new Event("keydown"), { code: "KeyA", repeat: false })
        );
        turn(display, 2, 2000 / 60);
        expect(seen).toEqual([false, true, true]);
        yield* Fiber.interrupt(fiber);
        expect(page.listening).toBe(0);
      })
  );

  it.effect("runs where there is no page, on a timer", () =>
    Effect.gen(function* () {
      // The timer runs on the test's clock: its timeouts, and the time it
      // gives each frame.
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "performance"],
      });
      const { Game, log } = makeGame();
      let made: App.Any | undefined;
      const fiber = yield* Effect.forkChild(
        played(App.define({ plugins: [Game] }), { hz: 200 }, (app) => {
          made = app;
        }),
        { startImmediately: true }
      );
      vi.advanceTimersByTime(120);
      yield* Fiber.interrupt(fiber);
      expect(made!.time.tick).toBeGreaterThan(3);
      expect(log.includes("sound closed")).toBe(true);
      const ticks = made!.time.tick;
      vi.advanceTimersByTime(50);
      expect(made!.time.tick).toBe(ticks);
    }).pipe(Effect.ensuring(Effect.sync(() => vi.useRealTimers())))
  );
});

describe("Driver.start", () => {
  it.effect(
    "hands back the app it made, and runs it until the scope it was started in closes, which closes the app and leaves nothing running",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        const scope = Scope.makeUnsafe();
        const run = yield* Scope.provide(
          Driver.start(App.define({ plugins: [Game] }), { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provideService(Driver.Display, display)
          ),
          scope
        );
        expect(log).toEqual(["sound opened", "setup"]);
        expect(display.pending).toBe(1);
        expect(display.watching).toBe(1);
        turn(display, 4);
        expect(run.app.time.tick).toBe(3);
        expect(yield* position(run.app)).toBeCloseTo(3, 4);

        yield* Scope.close(scope, Exit.void);
        expect(log.slice(2)).toEqual(["first frame", "sound closed"]);
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
        expect(display.frame(1000)).toBe(0);
        expect(run.app.time.tick).toBe(3);
        // Stopped already, it closes nothing more.
        yield* run.stop;
        expect(log.slice(4)).toEqual([]);
      })
  );

  it.effect(
    "pauses: no tick runs, the frame stage runs each frame with its time going on and its alpha held, and on resume the time it was paused doesn't count",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const frames: { alpha: number; delta: number; time: number }[] = [];
        let inputs = 0;
        const Draw = System.frame("run/Draw", function* () {
          const { alpha, delta, time } = yield* Frame;
          frames.push({ alpha, delta, time });
        });
        const Read = System.input("run/Read", function* () {
          inputs++;
        });
        const scope = Scope.makeUnsafe();
        const run = yield* Scope.provide(
          Driver.start(App.define({ systems: [Draw, Read] }), { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provideService(Driver.Display, display)
          ),
          scope
        );
        /** A frame every 25 ms, a tick and a half, from `from` ms. */
        const every25 = (count: number, from: number): void => {
          for (let i = 0; i < count; i++) {
            display.frame(from + i * 25);
          }
        };
        every25(2, 0);
        // 25 ms in: one tick, and half of the next.
        expect(run.app.time.tick).toBe(1);
        expect(inputs).toBe(1);
        expect(frames.at(-1)!.alpha).toBeCloseTo(0.5, 9);
        expect(run.paused).toBe(false);

        yield* run.pause;
        expect(run.paused).toBe(true);
        // A second of frames, paused.
        every25(40, 50);
        expect(run.app.time.tick).toBe(1);
        expect(inputs).toBe(1);
        expect(frames.length).toBe(42);
        for (const frame of frames.slice(2)) {
          expect(frame.alpha).toBeCloseTo(0.5, 9);
          expect(frame.delta).toBeCloseTo(0.025, 9);
        }
        expect(frames.at(-1)!.time).toBeCloseTo(41 * 0.025, 9);
        // A second pause changes nothing.
        yield* run.pause;
        expect(display.pending).toBe(1);

        yield* run.resume;
        expect(run.paused).toBe(false);
        every25(1, 1050);
        // The half tick owed before the pause and this frame's 25 ms: two
        // ticks, and none for the second it was paused.
        expect(run.app.time.tick).toBe(3);
        expect(inputs).toBe(3);
        expect(frames.at(-1)!.alpha).toBeCloseTo(0, 9);
        expect(run.app.time.elapsed).toBeCloseTo(3 / 60, 9);
        // A second resume changes nothing.
        yield* run.resume;
        expect(display.pending).toBe(1);

        // While its tab is hidden, a paused run asks for no frame either.
        yield* run.pause;
        display.hide();
        expect(display.pending).toBe(0);
        display.show();
        expect(display.pending).toBe(1);
        yield* Scope.close(scope, Exit.void);
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      })
  );

  it.effect(
    "hands back the bridge of a game with View.plugin, whose views follow the frames the display draws, and none for a game without",
    () =>
      Effect.gen(function* () {
        const Points = View.define("run/Points", 0);
        const Shown = App.define({
          plugins: [View.plugin],
          handlers: [add],
          systems: [
            View.publish(Points, function* () {
              return (yield* Singleton.Read(Score)).points;
            }),
          ],
        });
        const display = Driver.makeManualDisplay();
        const run = yield* Driver.start(Shown, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        expectTypeOf(run.ui).not.toEqualTypeOf<undefined>();
        expectTypeOf(run.ui.send).toBeCallableWith(Add, { by: 1 });
        const points = yield* Stream.toPull(run.ui.changes(Points));
        expect(yield* points).toEqual([0]);
        // Sent between two frames: the next frame's tick applies it, and
        // its frame stage publishes what the UI reads.
        yield* run.ui.send(Add, { by: 2 });
        turn(display, 2);
        expect(run.app.time.tick).toBe(1);
        expect(yield* points).toEqual([2]);
        // Paused, the frame stage still publishes, and nothing changes.
        yield* run.pause;
        yield* run.ui.send(Add, { by: 3 });
        turn(display, 3, 2000 / 60);
        expect(run.app.time.tick).toBe(1);
        yield* run.resume;
        turn(display, 1, 5000 / 60);
        expect(yield* points).toEqual([5]);

        const plain = yield* Driver.start(App.define({ handlers: [add] }), {
          hz: 60,
        }).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        expectTypeOf(plain.ui).toEqualTypeOf<undefined>();
        expect(plain.ui).toBeUndefined();
      }).pipe(Effect.scoped)
  );

  it.effect("stops when told: the app is closed, and join is interrupted", () =>
    Effect.gen(function* () {
      const { Game, log } = makeGame();
      const display = Driver.makeManualDisplay();
      const scope = Scope.makeUnsafe();
      const run = yield* Scope.provide(
        Driver.start(App.define({ plugins: [Game] }), { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        ),
        scope
      );
      const joined = yield* Effect.forkChild(run.join, {
        startImmediately: true,
      });
      turn(display, 2);
      yield* run.stop;
      expect(log.at(-1)).toBe("sound closed");
      expect(display.pending).toBe(0);
      expect(display.watching).toBe(0);
      const exit = yield* Fiber.await(joined);
      assert(Exit.isFailure(exit));
      expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      // Once stopped, it stays stopped.
      yield* run.resume;
      expect(display.pending).toBe(0);
      yield* run.stop;
      yield* Scope.close(scope, Exit.void);
      expect(log.filter((line) => line === "sound closed").length).toBe(1);
    })
  );

  it.effect(
    "ends when a tick fails, closing the app, and join fails with what the tick failed with",
    () =>
      Effect.gen(function* () {
        class Jammed extends Data.TaggedError("Jammed")<{}> {}
        const Jam = System.tick("Jam", function* () {
          if ((yield* Time).tick === 2) {
            return yield* new Jammed();
          }
        });
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        const run = yield* Driver.start(
          App.define({ plugins: [Game], systems: [Jam] }),
          { hz: 60 }
        ).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        expectTypeOf(run.join).toEqualTypeOf<Effect.Effect<never, Jammed>>();
        const joined = yield* Effect.forkChild(run.join, {
          startImmediately: true,
        });
        turn(display, 3);
        expect(yield* Fiber.await(joined)).toEqual(Exit.fail(new Jammed()));
        expect(log.at(-1)).toBe("sound closed");
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails with what making the app fails with, and leaves nothing running",
    () =>
      Effect.gen(function* () {
        class NoSound extends Data.TaggedError("NoSound")<{}> {}
        const Silent = Plugin.make("Silent", {
          layer: Layer.effectDiscard(Effect.fail(new NoSound())),
        });
        const display = Driver.makeManualDisplay();
        const exit = yield* Effect.exit(
          Effect.scoped(
            Driver.start(App.define({ plugins: [Silent] }), { hz: 60 }).pipe(
              Seed.withSeed(0)
            )
          )
        ).pipe(Effect.provideService(Driver.Display, display));
        assert(Exit.isFailure(exit));
        const typed: Cause.Cause<NoSound> = exit.cause;
        expect(Cause.squash(typed)).toEqual(new NoSound());
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      })
  );

  it.effect(
    "lets go of the app it was making when the start is interrupted",
    () =>
      Effect.gen(function* () {
        const log: string[] = [];
        const Slow = Plugin.make("Slow", {
          layer: Layer.effectDiscard(
            Effect.andThen(
              Effect.acquireRelease(
                Effect.sync(() => log.push("opened")),
                () => Effect.sync(() => log.push("closed"))
              ),
              Effect.never
            )
          ),
        });
        const display = Driver.makeManualDisplay();
        const scope = Scope.makeUnsafe();
        const starting = yield* Effect.forkChild(
          Scope.provide(
            Driver.start(App.define({ plugins: [Slow] }), { hz: 60 }).pipe(
              Seed.withSeed(0),
              Effect.provideService(Driver.Display, display)
            ),
            scope
          ),
          { startImmediately: true }
        );
        expect(log).toEqual(["opened"]);
        yield* Fiber.interrupt(starting);
        // The scope is still open, and holds no run.
        expect(log).toEqual(["opened", "closed"]);
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
        yield* Scope.close(scope, Exit.void);

        // Started in that scope, closed now, it makes nothing.
        const exit = yield* Effect.exit(
          Scope.provide(
            Driver.start(App.define({ plugins: [Slow] }), { hz: 60 }).pipe(
              Seed.withSeed(0),
              Effect.provideService(Driver.Display, display)
            ),
            scope
          )
        );
        assert(Exit.isFailure(exit));
        expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true);
        expect(log).toEqual(["opened", "closed"]);
        expect(display.pending).toBe(0);
      })
  );

  it.effect("starts a session at its own hz, and closes it when stopped", () =>
    Effect.gen(function* () {
      let ticks = 0;
      let closed = 0;
      const session: Driver.Paced & Driver.Closes = {
        hz: 30,
        tick: () =>
          Effect.sync(() => {
            ticks++;
          }),
        frame: () => Effect.void,
        close: Effect.sync(() => {
          closed++;
        }),
      };
      const display = Driver.makeManualDisplay();
      const run = yield* Driver.start(Effect.succeed(session)).pipe(
        Seed.withSeed(0),
        Effect.provideService(Driver.Display, display)
      );
      expect(run.app).toBe(session);
      turn(display, 5);
      expect(ticks).toBe(2);
      yield* run.stop;
      expect(closed).toBe(1);
    }).pipe(Effect.scoped)
  );

  it.effect(
    "runs two apps side by side: each pauses and stops by itself, and the scope stops both",
    () =>
      Effect.gen(function* () {
        const game = makeGame();
        const demo = makeGame();
        const display = Driver.makeManualDisplay();
        const scope = Scope.makeUnsafe();
        const [played, shown] = yield* Scope.provide(
          Effect.all([
            Driver.start(App.define({ plugins: [game.Game] }), { hz: 60 }).pipe(
              Seed.withSeed(0)
            ),
            Driver.start(App.define({ plugins: [demo.Game] }), { hz: 30 }).pipe(
              Seed.withSeed(0)
            ),
          ]).pipe(Effect.provideService(Driver.Display, display)),
          scope
        );
        // Each asks for its own frame of the one display.
        expect(display.pending).toBe(2);
        turn(display, 3);
        expect(played.app.time.tick).toBe(2);
        expect(shown.app.time.tick).toBe(1);

        yield* shown.pause;
        // Paused, it still draws each frame.
        expect(display.pending).toBe(2);
        turn(display, 2, 3000 / 60);
        expect(played.app.time.tick).toBe(4);
        expect(shown.app.time.tick).toBe(1);

        yield* shown.resume;
        yield* played.stop;
        expect(game.log.at(-1)).toBe("sound closed");
        expect(demo.log.includes("sound closed")).toBe(false);
        expect(display.pending).toBe(1);
        turn(display, 3, 5000 / 60);
        expect(shown.app.time.tick).toBe(2);
        expect(played.app.time.tick).toBe(4);

        yield* Scope.close(scope, Exit.void);
        expect(demo.log.at(-1)).toBe("sound closed");
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      })
  );

  it.effect(
    "sets the program's own run aside while a match plays, so that one run draws each frame, and brings it back where it stood",
    () =>
      Effect.gen(function* () {
        const drew: string[] = [];
        const counts: number[] = [];
        const notes: (string | undefined)[] = [];
        const jumps: boolean[] = [];
        const log: string[] = [];
        // A field no save holds, as a sprite's.
        const Note = Component.define("run/Note", {
          text: Field.transient<string>(),
        });
        const Tracks = Sound.sheet("run/Tracks", { theme: "/theme.ogg" });
        const Menu = Plugin.make("run/Menu", {
          layer: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => log.push("renderer made")),
              () => Effect.sync(() => log.push("renderer let go"))
            )
          ),
          setup: Effect.map(Commands.spawns(Note), (commands) => {
            commands.spawn(Note.of({ text: "made at setup" }));
          }),
        });
        const FreePlay = App.define({
          plugins: [Menu, Input.plugin, Sound.plugin, Assets.plugin],
          systems: [
            System.tick("run/Jump", function* () {
              jumps.push((yield* Input.Keyboard).pressed("Space"));
            }),
            System.frame("run/DrawMenu", function* () {
              drew.push("menu");
              counts.push((yield* Frame).count);
              (yield* Query.View(Query.all(Note))).each(({ text }) => {
                notes.push(text);
              });
            }),
            Sound.music("run/Score", function* () {
              return (yield* Sound.Clips(Tracks)).theme;
            }),
          ],
        });
        const Match = App.define({
          systems: [
            System.frame("run/DrawMatch", function* () {
              drew.push("match");
            }),
          ],
        });
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const sound = Sound.makeRecorder();
        const own = yield* Driver.start(FreePlay, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Layer.merge(Input.layer(keys), Sound.layer(sound))),
          Effect.provideService(Driver.Display, display)
        );
        turn(display, 3);
        expect(own.app.time.tick).toBe(2);

        // The match begins, and the program's own run is set aside.
        yield* own.setAside;
        yield* own.setAside;
        expect(own.aside).toBe(true);
        const match = yield* Driver.start(Match, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        keys.tap("Space");
        turn(display, 60, 3000 / 60);
        expect(own.app.time.tick).toBe(2);
        // Its music is silent.
        expect(Object.fromEntries(sound.playing)).toEqual({});

        // The match ends, and the run comes back.
        yield* match.stop;
        yield* own.bringBack;
        expect(own.aside).toBe(false);
        turn(display, 2, 63000 / 60);
        expect(drew).toEqual([
          ...Array<string>(3).fill("menu"),
          ...Array<string>(60).fill("match"),
          ...Array<string>(2).fill("menu"),
        ]);
        // The first frame back runs no tick, as after a tab shown again:
        // one tick, and none for the second away.
        expect(own.app.time.tick).toBe(3);
        // The key tapped while it was aside never reaches it.
        expect(jumps).toEqual([false, false, false]);
        // Its frame stage, its layer and what no save holds are as it left
        // them.
        expect(counts).toEqual([1, 2, 3, 4, 5]);
        expect(notes).toEqual(Array<string>(5).fill("made at setup"));
        expect(log).toEqual(["renderer made"]);

        // A run paused when it is set aside comes back paused.
        yield* own.pause;
        yield* own.setAside;
        yield* own.bringBack;
        yield* own.bringBack;
        expect(own.paused).toBe(true);
        turn(display, 2, 65000 / 60);
        expect(own.app.time.tick).toBe(3);
        expect(counts.length).toBe(7);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "silences a run set aside, and plays its music again when it comes back, after the match played and closed on the same channel",
    () =>
      Effect.gen(function* () {
        const Tracks = Sound.sheet("run/Score", {
          theme: "/theme.ogg",
          fight: "/fight.ogg",
        });
        const scored = (name: string, track: "theme" | "fight") =>
          App.define({
            plugins: [Sound.plugin, Assets.plugin],
            systems: [
              Sound.music(name, function* () {
                return (yield* Sound.Clips(Tracks))[track];
              }),
            ],
          });
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        const told = () =>
          sound.scored
            .splice(0)
            .map(({ channel, track, fade }) => ({ channel, track, fade }));
        const start = (app: ReturnType<typeof scored>) =>
          Driver.start(app, { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provide(Sound.layer(sound)),
            Effect.provideService(Driver.Display, display)
          );
        const own = yield* start(scored("run/Theme", "theme"));
        turn(display, 2);
        expect(told()).toEqual([
          { channel: "music", track: "theme", fade: 0.5 },
        ]);

        // Set aside, its theme stops at once, with no other music to take
        // over from it.
        yield* own.setAside;
        expect(told()).toEqual([
          { channel: "music", track: undefined, fade: 0 },
        ]);
        const match = yield* start(scored("run/Fight", "fight"));
        turn(display, 3, 2000 / 60);
        expect(told()).toEqual([
          { channel: "music", track: "fight", fade: 0.5 },
        ]);
        yield* match.stop;
        expect(told()).toEqual([
          { channel: "music", track: undefined, fade: 0 },
        ]);

        // Back, its theme plays again from its first frame, though the game
        // asks for nothing new.
        yield* own.bringBack;
        expect(told()).toEqual([]);
        turn(display, 2, 5000 / 60);
        expect(told()).toEqual([
          { channel: "music", track: "theme", fade: 0.5 },
        ]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });

        // Stopped while it is aside, it leaves the match's music playing,
        // and is aside no more.
        yield* own.setAside;
        yield* start(scored("run/Fight", "fight"));
        turn(display, 1, 7000 / 60);
        yield* own.stop;
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "fight" });
        expect(own.aside).toBe(false);
        yield* own.setAside;
        expect(own.aside).toBe(false);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "tells the output once of the track the game asks for when the run comes back, though an action changed it just before the run was set aside",
    () =>
      Effect.gen(function* () {
        const Tracks = Sound.sheet("run/Songs", {
          theme: "/theme.ogg",
          fight: "/fight.ogg",
        });
        const Song = Singleton.define(
          "run/Song",
          { fight: Field.bool },
          { fight: false }
        );
        const Fight = Action.define("run/Fight");
        const Game = App.define({
          plugins: [Sound.plugin, Assets.plugin],
          handlers: [
            Action.handler(Fight, function* () {
              (yield* Singleton.Write(Song)).fight = true;
            }),
          ],
          systems: [
            Sound.music("run/Score", function* () {
              const { theme, fight } = yield* Sound.Clips(Tracks);
              return (yield* Singleton.Read(Song)).fight ? fight : theme;
            }),
          ],
        });
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        const told = () =>
          sound.scored
            .splice(0)
            .map(({ channel, track, fade }) => ({ channel, track, fade }));
        const run = yield* Driver.start(Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Sound.layer(sound)),
          Effect.provideService(Driver.Display, display)
        );
        turn(display, 2);
        expect(told()).toEqual([
          { channel: "music", track: "theme", fade: 0.5 },
        ]);

        // The fight begins between two frames, and the run is set aside
        // before one draws it.
        yield* run.app.dispatch(Fight);
        yield* run.setAside;
        expect(told()).toEqual([
          { channel: "music", track: undefined, fade: 0 },
        ]);
        yield* run.bringBack;
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual([
          { channel: "music", track: "fight", fade: 0.5 },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "plays each track again when the run comes back, but for one it played once",
    () =>
      Effect.gen(function* () {
        const Tracks = Sound.sheet("run/Tunes", {
          theme: "/theme.ogg",
          fanfare: "/fanfare.ogg",
        });
        const Game = App.define({
          plugins: [Sound.plugin, Assets.plugin],
          systems: [
            System.frame("run/Score", function* () {
              const { theme, fanfare } = yield* Sound.Clips(Tracks);
              const player = yield* Sound.Player;
              player.music("music", theme, { fade: 0 });
              player.music("win", fanfare, { fade: 0, once: true });
            }),
          ],
        });
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        const told = () =>
          sound.scored
            .splice(0)
            .map(({ channel, track, fade }) => ({ channel, track, fade }));
        const run = yield* Driver.start(Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Sound.layer(sound)),
          Effect.provideService(Driver.Display, display)
        );
        turn(display, 2);
        expect(told()).toEqual([
          { channel: "music", track: "theme", fade: 0 },
          { channel: "win", track: "fanfare", fade: 0 },
        ]);
        yield* run.setAside;
        expect(told()).toEqual([
          { channel: "music", track: undefined, fade: 0 },
          { channel: "win", track: undefined, fade: 0 },
        ]);
        yield* run.bringBack;
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual([{ channel: "music", track: "theme", fade: 0 }]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "with no devices, a key reported from elsewhere stays held under Driver.start",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const down: boolean[] = [];
        const Game = App.define({
          plugins: [Input.plugin],
          systems: [
            System.tick("Hold", function* () {
              down.push((yield* Input.Keyboard).down("Space"));
            }),
          ],
        });
        const run = yield* Driver.start(Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        yield* run.app.dispatch(Input.Report, { down: ["Space"] });
        turn(display, 3);
        expect(down).toEqual([true, true]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "a key pressed while aside, still held when it comes back, is never pressed",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const pressed: boolean[] = [];
        const Game = App.define({
          plugins: [Input.plugin],
          systems: [
            System.tick("Jump", function* () {
              pressed.push((yield* Input.Keyboard).pressed("Space"));
            }),
          ],
        });
        const run = yield* Driver.start(Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Input.layer(keys)),
          Effect.provideService(Driver.Display, display)
        );
        turn(display, 2);
        yield* run.setAside;
        keys.press("Space");
        yield* run.bringBack;
        turn(display, 3, 2000 / 60);
        expect(pressed).toEqual([false, false, false]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "a run brought back holds the keys held then, and lets go of those let go while it was aside, pressing and releasing none",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const Jump = Input.button("run/Jump", ["Space"]);
        const seen: string[] = [];
        const Game = App.define({
          plugins: [Input.controls("run/Controls", [Jump])],
          systems: [
            System.tick("Read", function* () {
              const keyboard = yield* Input.Keyboard;
              const jump = yield* Input.Read(Jump);
              const keys = ["KeyA", "Space"] as const;
              const said: [string, boolean][] = [
                ["KeyA", keyboard.down("KeyA")],
                ["Space", keyboard.down("Space")],
                ["Jump", jump.held],
                [
                  "pressed",
                  keys.some((key) => keyboard.pressed(key)) || jump.pressed,
                ],
                [
                  "released",
                  keys.some((key) => keyboard.released(key)) || jump.released,
                ],
              ];
              seen.push(
                said
                  .filter(([, on]) => on)
                  .map(([name]) => name)
                  .join(" ")
              );
            }),
          ],
        });
        const run = yield* Driver.start(Game, { hz: 60 }).pipe(
          Seed.withSeed(0),
          Effect.provide(Input.layer(keys)),
          Effect.provideService(Driver.Display, display)
        );
        keys.press("KeyA");
        turn(display, 2);
        yield* run.setAside;
        keys.release("KeyA");
        keys.press("Space");
        yield* run.bringBack;
        turn(display, 3, 2000 / 60);
        // Let go of after it came back, a key is released as ever.
        keys.release("Space");
        keys.press("KeyA");
        turn(display, 1, 5000 / 60);
        expect(seen).toEqual([
          "KeyA pressed",
          "Space Jump",
          "Space Jump",
          "KeyA pressed released",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "sets a session aside with its ticks going on, and without the sound and the devices the session was made with",
    () =>
      Effect.gen(function* () {
        const Tracks = Sound.sheet("run/Online", { theme: "/theme.ogg" });
        const pressed: boolean[] = [];
        const Game = App.define({
          plugins: [Input.plugin, Sound.plugin, Assets.plugin],
          systems: [
            System.tick("Jump", function* () {
              pressed.push((yield* Input.Keyboard).pressed("Space"));
            }),
            Sound.music("run/Score", function* () {
              return (yield* Sound.Clips(Tracks)).theme;
            }),
          ],
        });
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const sound = Sound.makeRecorder();
        // A session of one peer, which is given its sound and its devices
        // where it is made.
        const online = Effect.map(App.make(Game), (app) => ({
          app,
          hz: 60,
          tick: () => Effect.andThen(app.input(), app.tick(1 / 60)),
          frame: app.frame,
          close: Effect.void,
        })).pipe(
          Effect.provide(Layer.merge(Input.layer(keys), Sound.layer(sound)))
        );
        const run = yield* Driver.start(online).pipe(
          Seed.withSeed(0),
          Effect.provideService(Driver.Display, display)
        );
        turn(display, 2);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        yield* run.setAside;
        expect(Object.fromEntries(sound.playing)).toEqual({});
        keys.press("Space");
        yield* run.bringBack;
        turn(display, 3, 2000 / 60);
        // Its ticks went on while it was aside, so no frame starts its time
        // over when it comes back: three frames are three ticks.
        expect(pressed).toEqual([false, false, false, false]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "rebinds a run set aside with no input stage run: a key pressed meanwhile is held when it comes back and never pressed, nothing is issued for it, and the new bindings count",
    () =>
      Effect.gen(function* () {
        const { display, heard, keys, run, seen } = yield* startJumping();
        turn(display, 2);
        yield* run.setAside;
        keys.press("Space");
        yield* Input.settingsOf(run.app, Controls).rebind(Jump, [
          "Space",
          "KeyK",
        ]);
        yield* run.bringBack;
        turn(display, 3, 2000 / 60);
        expect(heard).toEqual([]);
        // K jumps from then on.
        keys.release("Space");
        turn(display, 1, 5000 / 60);
        keys.press("KeyK");
        turn(display, 1, 6000 / 60);
        expect(seen).toEqual([
          "t1 Space:- Jump:-",
          "t2 Space:D Jump:D",
          "t3 Space:D Jump:D",
          "t4 Space:-R Jump:-R",
          "t5 Space:- Jump:DP",
        ]);
        expect(heard).toEqual(["KeyK"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "brings back a run that isn't aside to no effect: a tap waiting for the next sample is heard",
    () =>
      Effect.gen(function* () {
        const { display, keys, run, seen } = yield* startJumping();
        turn(display, 2);
        keys.tap("Space");
        yield* run.bringBack;
        turn(display, 1, 2000 / 60);
        expect(seen).toEqual(["t1 Space:- Jump:-", "t2 Space:-PR Jump:-PR"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "hears a key pressed once the run is brought back, before its first frame back, as pressed",
    () =>
      Effect.gen(function* () {
        const { display, keys, run, seen } = yield* startJumping();
        turn(display, 2);
        yield* run.setAside;
        yield* run.bringBack;
        keys.press("Space");
        turn(display, 2, 2000 / 60);
        expect(seen).toEqual(["t1 Space:- Jump:-", "t2 Space:DP Jump:DP"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "plays the music of a run brought back under the last frames of the match, which the match leaves playing when it stops",
    () =>
      Effect.gen(function* () {
        const Tracks = Sound.sheet("run/Finale", {
          theme: "/theme.ogg",
          fight: "/fight.ogg",
        });
        const scored = (name: string, track: "theme" | "fight") =>
          App.define({
            plugins: [Sound.plugin, Assets.plugin],
            systems: [
              Sound.music(name, function* () {
                return (yield* Sound.Clips(Tracks))[track];
              }),
            ],
          });
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        const start = (app: ReturnType<typeof scored>) =>
          Driver.start(app, { hz: 60 }).pipe(
            Seed.withSeed(0),
            Effect.provide(Sound.layer(sound)),
            Effect.provideService(Driver.Display, display)
          );
        const own = yield* start(scored("run/Theme", "theme"));
        turn(display, 2);
        yield* own.setAside;
        const match = yield* start(scored("run/Fight", "fight"));
        turn(display, 2, 2000 / 60);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "fight" });

        // The menu fades in under the match's last frames.
        yield* own.bringBack;
        turn(display, 2, 4000 / 60);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        yield* match.stop;
        turn(display, 2, 6000 / 60);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs a demo beside a game on one page: given a page of its own, the demo hears only that page, and both are heard through the sound around them",
    () =>
      Effect.gen(function* () {
        const page = new EventTarget();
        const lesson = new EventTarget();
        const display = Driver.makeManualDisplay();
        // The page's sound, which counts the apps it is open for.
        let open = 0;
        const output: Sound.OutputShape = {
          open: Effect.acquireRelease(
            Effect.sync((): Sound.Speaker => {
              open++;
              return { play() {}, music() {} };
            }),
            () =>
              Effect.sync(() => {
                open--;
              })
          ),
        };
        /** A game that notes whether KeyA is down, each tick. */
        const watching = (seen: boolean[]) =>
          App.define({
            plugins: [Input.plugin, Sound.plugin],
            systems: [
              System.tick("Watch", function* () {
                seen.push((yield* Input.Keyboard).down("KeyA"));
              }),
            ],
          });
        const game: boolean[] = [];
        const demo: boolean[] = [];
        // A display turned by hand in place of each page's: what is provided
        // nearer a game is the one it gets.
        const turned = Effect.provideService(Driver.Display, display);
        const scope = Scope.makeUnsafe();
        const [, shown] = yield* Scope.provide(
          Effect.all([
            Driver.start(watching(game), { hz: 60 }).pipe(
              Seed.withSeed(0),
              turned
            ),
            Driver.start(watching(demo), { hz: 60 }).pipe(
              Seed.withSeed(0),
              turned,
              Effect.provide(
                Browser.layer({
                  window: lesson,
                  gamepads: () => [],
                  sounds: false,
                })
              )
            ),
          ]).pipe(
            Effect.provide(
              Browser.layer({ window: page, gamepads: () => [], sounds: false })
            ),
            Effect.provideService(Sound.Output, output)
          ),
          scope
        );
        expect(open).toBe(2);
        turn(display, 2);
        page.dispatchEvent(
          Object.assign(new Event("keydown"), { code: "KeyA", repeat: false })
        );
        turn(display, 1, 2000 / 60);
        lesson.dispatchEvent(
          Object.assign(new Event("keydown"), { code: "KeyA", repeat: false })
        );
        turn(display, 1, 3000 / 60);
        expect(game).toEqual([false, true, true]);
        expect(demo).toEqual([false, false, true]);

        // Paused, the demo's app is open, and so is its sound.
        yield* shown.pause;
        expect(open).toBe(2);
        yield* shown.stop;
        expect(open).toBe(1);
        yield* Scope.close(scope, Exit.void);
        expect(open).toBe(0);
      })
  );
});

const Songs = Sound.sheet("run/Songs", {
  theme: "/theme.ogg",
  fight: "/fight.ogg",
});

/**
 * A speaker that records what it is told, and sleeps while `display` is
 * hidden, as a page's audio does while its tab is.
 */
const sleepingOn = (display: Driver.DisplayShape) => {
  const sound = Sound.makeRecorder();
  const speaker: Sound.Speaker = {
    play: (cue, options, ended) => sound.play(cue, options, ended),
    music: (channel, track, options) => sound.music(channel, track, options),
    asleep: display.hidden,
  };
  return { sound, speaker };
};

/**
 * Starts a game as `startJumping` does, on `display` and with `keys`, which
 * plays `track` on the channel "music" through `speaker`. `drawn` counts its
 * frames.
 */
const startScored = Effect.fnUntraced(function* (
  display: Driver.ManualDisplay,
  keys: Input.ManualSource,
  speaker: Sound.Speaker,
  track: "theme" | "fight"
) {
  const seen: string[] = [];
  const heard: string[] = [];
  let drawn = 0;
  const said = (down: boolean, pressed: boolean, released: boolean) =>
    `${down ? "D" : "-"}${pressed ? "P" : ""}${released ? "R" : ""}`;
  const Game = App.define({
    plugins: [Controls, Sound.plugin, Assets.plugin],
    handlers: [
      Action.handler(Heard, function* ({ keys }) {
        heard.push(keys.join(" "));
      }),
    ],
    systems: [
      System.input("run/Hear", function* () {
        const { pressed } = yield* Input.Devices;
        if (pressed.length > 0) {
          (yield* Action.Actions).enqueue(Heard, { keys: pressed });
        }
      }),
      System.tick("run/Read", function* () {
        const keyboard = yield* Input.Keyboard;
        const jump = yield* Input.Read(Jump);
        const space = said(
          keyboard.down("Space"),
          keyboard.pressed("Space"),
          keyboard.released("Space")
        );
        seen.push(
          `t${(yield* Time).tick} Space:${space} Jump:${said(jump.held, jump.pressed, jump.released)}`
        );
      }),
      System.frame("run/Draw", function* () {
        drawn++;
      }),
      Sound.music("run/Score", function* () {
        return (yield* Sound.Clips(Songs))[track];
      }),
    ],
  });
  const run = yield* Driver.start(Game, { hz: 60 }).pipe(
    Seed.withSeed(0),
    Effect.provide(Layer.merge(Input.layer(keys), Sound.layer(speaker))),
    Effect.provideService(Driver.Display, display)
  );
  return { run, seen, heard, drawn: () => drawn };
});

/** What a recorder's channels were told since this was last asked. */
const scoredBy = (sound: Sound.Recorder) => (): string[] =>
  sound.scored
    .splice(0)
    .map(({ channel, track }) => `${channel}:${track ?? "-"}`);

/** The reports an app's input stage issued with what it didn't see. */
const unseenOf = (app: App.Any): unknown[] =>
  app.actionLog.flatMap((entry) =>
    !Action.isHashCheck(entry) &&
    entry.name === Input.Report.name &&
    typeof entry.payload === "object" &&
    entry.payload !== null &&
    "unseen" in entry.payload
      ? [entry.payload]
      : []
  );

describe("Driver.start, on a tab that hides", () => {
  it.effect(
    "runs no input stage while the tab is hidden, whoever asks: a key pressed then and still held is held when it shows, and never pressed",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const { speaker } = sleepingOn(display);
        const { run, seen, heard } = yield* startScored(
          display,
          keys,
          speaker,
          "theme"
        );
        turn(display, 2);
        display.hide();
        keys.press("Space");
        // The loop asks for no frame, and the app reads nothing when asked.
        expect(display.frame(2000 / 60)).toBe(0);
        yield* run.app.input();
        yield* Input.settingsOf(run.app, Controls).rebind(Jump, ["Space"]);
        expect(heard).toEqual([]);
        display.show();
        // The first frame back runs no tick, and the next one does.
        turn(display, 2, 3000 / 60);
        expect(seen).toEqual(["t1 Space:- Jump:-", "t2 Space:D Jump:D"]);
        expect(heard).toEqual([]);
        expect(unseenOf(run.app)).toEqual([
          { unseen: { down: ["Space", "run/Jump"] } },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets go of a key released while the tab is hidden, and never releases it",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const { speaker } = sleepingOn(display);
        const { seen } = yield* startScored(display, keys, speaker, "theme");
        keys.press("Space");
        turn(display, 2);
        display.hide();
        keys.release("Space");
        display.show();
        turn(display, 2, 2000 / 60);
        expect(seen).toEqual(["t1 Space:DP Jump:DP", "t2 Space:- Jump:-"]);
      }).pipe(Effect.scoped)
  );

  it.effect("hears nothing of a key tapped while the tab is hidden", () =>
    Effect.gen(function* () {
      const display = Driver.makeManualDisplay();
      const keys = Input.makeManualSource();
      const { speaker } = sleepingOn(display);
      const { run, seen, heard } = yield* startScored(
        display,
        keys,
        speaker,
        "theme"
      );
      turn(display, 2);
      display.hide();
      keys.tap("Space");
      display.show();
      turn(display, 2, 2000 / 60);
      expect(seen).toEqual(["t1 Space:- Jump:-", "t2 Space:- Jump:-"]);
      expect(heard).toEqual([]);
      expect(unseenOf(run.app)).toEqual([]);
    }).pipe(Effect.scoped)
  );

  it.effect(
    "leaves the music to a page's audio that sleeps while the tab is hidden: nothing is silenced, and nothing told again when it shows",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const { sound, speaker } = sleepingOn(display);
        const told = scoredBy(sound);
        yield* startScored(display, Input.makeManualSource(), speaker, "theme");
        turn(display, 2);
        expect(told()).toEqual(["music:theme"]);
        display.hide();
        display.show();
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual([]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "silences the music of a hidden tab whose speaker never sleeps, plays it again from the top on its first frame back, and stopped while hidden tells it nothing more",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const sound = Sound.makeRecorder();
        const told = scoredBy(sound);
        const { run } = yield* startScored(
          display,
          Input.makeManualSource(),
          sound,
          "theme"
        );
        turn(display, 2);
        display.hide();
        expect(told()).toEqual(["music:theme", "music:-"]);
        display.show();
        expect(told()).toEqual([]);
        turn(display, 1, 2000 / 60);
        expect(told()).toEqual(["music:theme"]);
        display.hide();
        yield* run.stop;
        expect(told()).toEqual(["music:-"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "set aside while it plays under a page's audio asleep, as a run on a display the tab doesn't hide does, is silenced at once, and told its music once when it comes back",
    () =>
      Effect.gen(function* () {
        // The page's audio sleeps with the tab, and the run plays on a
        // display of its own, which the tab doesn't hide.
        const page = Driver.makeManualDisplay();
        const display = Driver.makeManualDisplay();
        const { sound, speaker } = sleepingOn(page);
        const told = scoredBy(sound);
        const { run } = yield* startScored(
          display,
          Input.makeManualSource(),
          speaker,
          "theme"
        );
        page.hide();
        turn(display, 2);
        expect(told()).toEqual(["music:theme"]);
        yield* run.setAside;
        expect(told()).toEqual(["music:-"]);
        page.show();
        yield* run.bringBack;
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual(["music:theme"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "set aside, then hidden and shown by the tab, comes back once brought back: no stage runs until then, its music is told once, and the match's is never silenced by it",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const { sound, speaker } = sleepingOn(display);
        const told = scoredBy(sound);
        const own = yield* startScored(display, keys, speaker, "theme");
        turn(display, 2);
        yield* own.run.setAside;
        const match = yield* startScored(
          display,
          Input.makeManualSource(),
          speaker,
          "fight"
        );
        keys.press("Space");
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual(["music:theme", "music:-", "music:fight"]);
        display.hide();
        turn(display, 2, 4000 / 60);
        display.show();
        turn(display, 2, 6000 / 60);
        // Asleep, then awake, the page's audio plays the match on.
        expect(told()).toEqual([]);
        expect([own.drawn(), own.run.app.time.tick]).toEqual([2, 1]);
        yield* own.run.bringBack;
        turn(display, 2, 8000 / 60);
        yield* match.run.stop;
        expect(told()).toEqual(["music:theme"]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        expect(own.seen).toEqual(["t1 Space:- Jump:-", "t2 Space:D Jump:D"]);
        expect(unseenOf(own.run.app).length).toBe(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "set aside while the tab is hidden, is silenced when the tab shows, under the match, and comes back once brought back",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const { sound, speaker } = sleepingOn(display);
        const told = scoredBy(sound);
        const own = yield* startScored(display, keys, speaker, "theme");
        turn(display, 2);
        display.hide();
        keys.press("Space");
        yield* own.run.setAside;
        const match = yield* startScored(
          display,
          Input.makeManualSource(),
          speaker,
          "fight"
        );
        // Asleep, the page's audio keeps the theme where it was.
        expect(told()).toEqual(["music:theme"]);
        display.show();
        // Awake, it plays nothing of the run set aside, and the match.
        expect(told()).toEqual(["music:-"]);
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual(["music:fight"]);
        expect([own.drawn(), own.run.app.time.tick]).toEqual([2, 1]);
        yield* own.run.bringBack;
        turn(display, 2, 4000 / 60);
        yield* match.run.stop;
        expect(told()).toEqual(["music:theme"]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        expect(own.seen).toEqual(["t1 Space:- Jump:-", "t2 Space:D Jump:D"]);
        expect(unseenOf(own.run.app).length).toBe(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "brought back while the tab is hidden, runs nothing and tells nothing until the tab shows, then comes back once",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const { sound, speaker } = sleepingOn(display);
        const told = scoredBy(sound);
        const own = yield* startScored(display, keys, speaker, "theme");
        turn(display, 2);
        yield* own.run.setAside;
        const match = yield* startScored(
          display,
          Input.makeManualSource(),
          speaker,
          "fight"
        );
        turn(display, 2, 2000 / 60);
        expect(told()).toEqual(["music:theme", "music:-", "music:fight"]);
        keys.press("Space");
        display.hide();
        yield* own.run.bringBack;
        turn(display, 2, 4000 / 60);
        expect(told()).toEqual([]);
        expect([own.drawn(), own.run.app.time.tick]).toEqual([2, 1]);
        display.show();
        turn(display, 2, 6000 / 60);
        yield* match.run.stop;
        expect(told()).toEqual(["music:theme"]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });
        expect(own.seen).toEqual(["t1 Space:- Jump:-", "t2 Space:D Jump:D"]);
        expect(unseenOf(own.run.app).length).toBe(1);
      }).pipe(Effect.scoped)
  );
});

describe("an app no loop plays", () => {
  it.effect(
    "watches no display, and runs its input stage and its music whatever the display provided says, until a loop plays it",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const keys = Input.makeManualSource();
        const sound = Sound.makeRecorder();
        const down: boolean[] = [];
        // What a plugin of the game's reads as `Driver.Display`.
        let read: Driver.DisplayShape | undefined;
        const Look = Plugin.make("run/Look", {
          layer: Layer.effectDiscard(
            Effect.gen(function* () {
              read = yield* Driver.Display;
            })
          ),
        });
        const Game = App.define({
          plugins: [Input.plugin, Sound.plugin, Assets.plugin, Look],
          systems: [
            System.tick("Hold", function* () {
              down.push((yield* Input.Keyboard).down("Space"));
            }),
            Sound.music("run/Score", function* () {
              return (yield* Sound.Clips(Songs)).theme;
            }),
          ],
        });
        display.hide();
        const app = yield* App.make(Game).pipe(
          Seed.withSeed(0),
          Effect.provide(Layer.merge(Input.layer(keys), Sound.layer(sound))),
          Effect.provideService(Driver.Display, display)
        );
        expect(display.watching).toBe(0);
        // Never hidden, its frames are those of the display provided.
        expect(read?.hidden()).toBe(false);
        read?.request(() => {});
        expect(display.pending).toBe(1);
        keys.press("Space");
        yield* app.input();
        yield* app.tick(1 / 60);
        yield* app.frame();
        expect(down).toEqual([true]);
        expect(Object.fromEntries(sound.playing)).toEqual({ music: "theme" });

        // Played by a loop, it follows the loop's display, which the tab
        // hides: its input stage reads nothing, and its music is silent.
        const loop = yield* Effect.forkScoped(
          Driver.frames(app, { hz: 60 }).pipe(
            Effect.provideService(Driver.Display, display)
          ),
          { startImmediately: true }
        );
        expect(display.watching).toBe(1);
        expect(read?.hidden()).toBe(true);
        expect(Object.fromEntries(sound.playing)).toEqual({});
        keys.release("Space");
        yield* app.input();
        yield* app.tick(1 / 60);
        expect(down).toEqual([true, true]);
        // Given up by the loop, it watches nothing again, and reads what its
        // devices hold, as after a tab shown again.
        yield* Fiber.interrupt(loop);
        expect(display.watching).toBe(0);
        yield* app.input();
        yield* app.tick(1 / 60);
        expect(down).toEqual([true, true, false]);
        expect(unseenOf(app)).toEqual([{ unseen: { up: ["Space"] } }]);
        yield* app.close;
      }).pipe(Effect.scoped)
  );
});
