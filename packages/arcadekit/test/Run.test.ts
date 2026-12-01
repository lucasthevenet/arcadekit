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
  Commands,
  Component,
  Driver,
  Field,
  Frame,
  Input,
  Plugin,
  Query,
  Save,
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

describe("Driver.run", () => {
  it.effect(
    "makes the app, follows the display, and leaves nothing running when it is interrupted",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        let made: App.Any | undefined;
        const fiber = yield* Effect.forkChild(
          Driver.run(App.define({ plugins: [Game] }), {
            hz: 60,
            ready: (app) =>
              Effect.sync(() => {
                log.push(`ready, ${display.pending} frames asked for`);
                made = app;
              }),
          }).pipe(Effect.provideService(Driver.Display, display)),
          { startImmediately: true }
        );
        // Made, with its setup run, and told to its caller before any frame
        // is asked for.
        expect(log).toEqual([
          "sound opened",
          "setup",
          "ready, 0 frames asked for",
        ]);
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

  it.effect(
    "lets a step before the first frame have the app with its handlers, and lets go of what it acquired",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        class Menu extends Context.Service<
          Menu,
          {
            readonly onStart: (press: Effect.Effect<unknown>) => void;
          }
        >()("run/Menu") {}
        let press: Effect.Effect<unknown> = Effect.void;
        const fiber = yield* Effect.forkChild(
          Driver.run(App.define({ plugins: [Game] }), {
            hz: 60,
            ready: (app) =>
              Effect.gen(function* () {
                const menu = yield* Menu;
                // Typed from the game's handlers.
                menu.onStart(Effect.orDie(app.dispatch(Add, { by: 5 })));
                // @ts-expect-error not a payload of the action
                void app.dispatch(Add, { by: "five" });
                yield* Effect.addFinalizer(() =>
                  Effect.sync(() => log.push("menu unwired"))
                );
                log.push(
                  `score ${(yield* app.read(Singleton.Read(Score))).points}`
                );
              }),
          }).pipe(
            Effect.provideService(Driver.Display, display),
            // What that step needs is needed of whoever runs the game.
            Effect.provideService(Menu, {
              onStart: (given) => {
                press = given;
              },
            })
          ),
          { startImmediately: true }
        );
        expect(log.at(-1)).toBe("score 0");
        yield* press;
        turn(display, 2);
        yield* Fiber.interrupt(fiber);
        expect(log.includes("menu unwired")).toBe(true);
        // Not providing it does not compile.
        const unprovided = Driver.run(App.define({ plugins: [Game] }), {
          hz: 60,
          ready: () => Effect.asVoid(Effect.service(Menu)),
        });
        expectTypeOf<
          Effect.Services<typeof unprovided>
        >().toEqualTypeOf<Menu>();
        // A game that needs nothing from outside runs as it is.
        const provided = Driver.run(App.define({ plugins: [Game] }), {
          hz: 60,
        });
        expectTypeOf<Effect.Services<typeof provided>>().toEqualTypeOf<never>();
      })
  );

  it("fails with and needs what its ready does, and not what the place it is put in allows", () => {
    const { Game } = makeGame();
    class Menu extends Context.Service<Menu, {}>()("run/Placed") {}
    class Lost extends Data.TaggedError("Lost")<{}> {}
    // Put where an effect that may fail and need more is expected, a game
    // with no ready still fails with nothing and needs nothing.
    const game = Driver.run(App.define({ plugins: [Game] }), {
      hz: 60,
    }) satisfies Effect.Effect<never, Lost, Menu>;
    expectTypeOf(game).toEqualTypeOf<Effect.Effect<never>>();
    // Nor does a session.
    const session: Driver.Paced & Driver.Closes = {
      hz: 60,
      tick: () => Effect.void,
      frame: () => Effect.void,
      close: Effect.void,
    };
    const online = Driver.run(Effect.succeed(session)) satisfies Effect.Effect<
      never,
      Lost,
      Menu
    >;
    expectTypeOf(online).toEqualTypeOf<Effect.Effect<never>>();
    // Given a ready, it has the ready's, and only those.
    const asking = Driver.run(App.define({ plugins: [Game] }), {
      hz: 60,
      ready: () => Effect.asVoid(Effect.service(Menu)),
    }) satisfies Effect.Effect<never, Lost, Menu>;
    expectTypeOf(asking).toEqualTypeOf<Effect.Effect<never, never, Menu>>();
  });

  it.effect(
    "fails with what making the app fails with, a step before the first frame included, holding on to nothing",
    () =>
      Effect.gen(function* () {
        class NoCanvas extends Data.TaggedError("NoCanvas")<{}> {}
        class NoSound extends Data.TaggedError("NoSound")<{}> {}
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        const fiber = yield* Effect.forkChild(
          Driver.run(App.define({ plugins: [Game] }), {
            hz: 60,
            ready: () => Effect.fail(new NoCanvas()),
          }).pipe(Effect.provideService(Driver.Display, display)),
          { startImmediately: true }
        );
        const failed: Exit.Exit<never, NoCanvas> | undefined =
          fiber.pollUnsafe();
        assert(failed !== undefined && Exit.isFailure(failed));
        expect(Cause.squash(failed.cause)).toEqual(new NoCanvas());
        expect(log.slice(0, 2)).toEqual(["sound opened", "setup"]);
        expect(log.slice(2)).toEqual(["sound closed"]);
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);

        const Silent = Plugin.make("Silent", {
          layer: Layer.effectDiscard(Effect.fail(new NoSound())),
        });
        let reached = false;
        const exit = yield* Effect.exit(
          Driver.run(App.define({ plugins: [Silent] }), {
            hz: 60,
            ready: () =>
              Effect.sync(() => {
                reached = true;
              }),
          })
        ).pipe(Effect.provideService(Driver.Display, display));
        // Typed: what making the app can fail with, and nothing else.
        const typed: Exit.Exit<never, NoSound> = exit;
        expect(
          Cause.squash((typed as Exit.Failure<never, NoSound>).cause)
        ).toEqual(new NoSound());
        expect(reached).toBe(false);
        expect(display.pending).toBe(0);

        // A step tapped onto the making, which would leave the app open when it
        // fails, has nowhere to go.
        void Driver.run(
          // @ts-expect-error it takes the game, and makes the app itself
          App.make(App.define({ plugins: [Game] })).pipe(
            Effect.tap(() => Effect.fail(new NoCanvas()))
          ),
          { hz: 60 }
        );
      })
  );

  it.effect(
    "goes on from a save when given one, and says why when the save cannot be loaded",
    () =>
      Effect.gen(function* () {
        const { Game, log } = makeGame();
        const display = Driver.makeManualDisplay();
        let made: App.Any | undefined;
        const keep = (app: App.Any) =>
          Effect.sync(() => {
            made = app;
          });
        const first = yield* Effect.forkChild(
          Driver.run(App.define({ plugins: [Game] }), {
            hz: 60,
            ready: keep,
          }).pipe(Effect.provideService(Driver.Display, display)),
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
          Driver.run(App.define({ plugins: [Game] }), {
            save,
            hz: 60,
            ready: keep,
          }).pipe(Effect.provideService(Driver.Display, display)),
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
          })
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
        );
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
          Driver.run(App.define({ handlers: [add], systems: [Count] }), {
            hz: 60,
            ticks: "whenNeeded",
            ready: (app) =>
              Effect.sync(() => {
                made = app;
                ask = (by) => Effect.orDie(app.enqueue(Add, { by }));
              }),
          }).pipe(Effect.provideService(Driver.Display, display)),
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
        Driver.run(App.define({ plugins: [Game] }), {
          hz: 60,
          maxStepsPerCall: 2,
          ready: (app) =>
            Effect.sync(() => {
              made = app;
            }),
        }).pipe(Effect.provideService(Driver.Display, display)),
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
        Driver.run(App.define({ plugins: [Game] }), {
          hz: 200,
          ready: (app) =>
            Effect.sync(() => {
              made = app;
            }),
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
        }).pipe(Effect.provideService(Driver.Display, display));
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
        ).pipe(Effect.provideService(Driver.Display, display));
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
            Driver.start(App.define({ plugins: [Silent] }), { hz: 60 })
          )
        ).pipe(Effect.provideService(Driver.Display, display));
        assert(Exit.isFailure(exit));
        const typed: Cause.Cause<NoSound> = exit.cause;
        expect(Cause.squash(typed)).toEqual(new NoSound());
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
        // @ts-expect-error it takes no ready: what it hands back holds the app
        void Driver.start(App.define({ plugins: [Silent] }), {
          hz: 60,
          ready: () => Effect.void,
        });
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
            Driver.start(App.define({ plugins: [game.Game] }), { hz: 60 }),
            Driver.start(App.define({ plugins: [demo.Game] }), { hz: 30 }),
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
            Driver.start(watching(game), { hz: 60 }).pipe(turned),
            Driver.start(watching(demo), { hz: 60 }).pipe(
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
