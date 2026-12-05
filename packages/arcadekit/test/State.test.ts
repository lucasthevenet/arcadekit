import { assert, describe, expect, it } from "@effect/vitest";
import { Cause, Context, Data, Effect, Exit, Result, Schema } from "effect";

import { entityIndex } from "../src/Ecs/component.ts";
import { World as EcsWorld } from "../src/Ecs/index.ts";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Message,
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
  World,
} from "../src/index.ts";
import type { Entity } from "../src/index.ts";
import { triggered } from "../src/SystemBuild.ts";
import { thrown } from "./checks.ts";

const Phase = State.define("st/Phase", ["menu", "playing", "paused"]);
const Weather = State.define("st/Weather", ["dry", "wet"], "wet");

const Ball = Component.define("st/Ball", { x: Field.f32 });
const Balls = Query.all(Ball).pipe(Query.writes(Ball));

/** A system that notes its name every time it runs. */
const noting = <const N extends string>(name: N, into: string[]) =>
  System.tick(name, function* () {
    into.push(name);
  });
const drawing = (name: string, into: string[]) =>
  System.frame(name, function* () {
    into.push(name);
  });

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
const Go = Action.define("st/Go", {
  payload: Schema.Struct({
    to: Schema.Literals(["menu", "playing", "paused"]),
    refuse: Schema.Boolean,
  }),
  error: Refused,
});
const go = Action.handler(Go, function* ({ refuse, to }) {
  const phase = yield* State.Setter(Phase);
  const from = phase.value;
  phase.set(to);
  if (refuse) {
    return yield* Refused.make({});
  }
  return from;
});
describe("a state", () => {
  it.effect(
    "starts in its first value, or the one it is given, and is asked for by name",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(App.define({ handlers: [go] })).pipe(
          Seed.withSeed(0)
        );
        const read = yield* app.read(
          Effect.gen(function* () {
            const phase = yield* State.Reader(Phase);
            const weather = yield* State.Reader(Weather);
            return [phase.value, phase.next, weather.value, weather.is("wet")];
          })
        );
        expect(read).toEqual(["menu", undefined, "wet", true]);
        expect(Phase.values).toEqual(["menu", "playing", "paused"]);
        expect(Phase.name).toBe("st/Phase");
        expect(() => State.define("st/Bad", ["a", "b"], "c" as never)).toThrow(
          /cannot start in "c".*Its values are: a, b/
        );
        // @ts-expect-error not one of the state's values
        const _flying = State.is(Phase, "flying");
        // @ts-expect-error a hook for a value the state does not have
        State.onEnter(Phase, "flying");
        const named: string = "st/Named";
        // @ts-expect-error a name known only as string
        const _unnamed = State.define(named, ["a"]);
      })
  );

  it.effect("is entered at the start of the tick after it was asked for", () =>
    Effect.gen(function* () {
      const seen: string[] = [];
      const asked: unknown[] = [];
      const Watch = System.tick("Watch", function* () {
        const phase = yield* State.Setter(Phase);
        seen.push(`${phase.value}${phase.next ? `>${phase.next}` : ""}`);
        const { tick } = yield* Time;
        if (tick === 2) {
          phase.set("playing");
          asked.push([phase.value, phase.next]);
        }
        if (tick === 4) {
          const flying = Result.try(() =>
            // @ts-expect-error not one of the state's values
            phase.set("flying")
          );
          asked.push(Result.isFailure(flying) ? flying.failure : "set");
          phase.set("paused");
          asked.push(phase.next);
          phase.set("playing");
          asked.push(phase.next);
        }
      });
      const app = yield* App.make(
        App.define({ systems: [Watch], handlers: [go] })
      ).pipe(Seed.withSeed(0));
      for (let tick = 0; tick < 5; tick++) {
        yield* app.tick(1);
      }
      expect(asked).toEqual([
        // Asked for, and not entered yet.
        ["menu", "playing"],
        new Error(
          'The state "st/Phase" has no value "flying". Its values are: menu, playing, paused.'
        ),
        // Asking for where the game is takes an earlier ask back.
        "paused",
        undefined,
      ]);
      expect(seen).toEqual(["menu", "menu", "playing", "playing", "playing"]);
      // From outside, an action asks; the next tick enters.
      expect(
        yield* Effect.exit(app.dispatch(Go, { to: "paused", refuse: false }))
      ).toEqual(Exit.succeed("playing"));
      yield* app.tick(1);
      expect(seen.at(-1)).toBe("paused");
    })
  );

  it.effect("is as it was after a refused action", () =>
    Effect.gen(function* () {
      const ran: string[] = [];
      const app = yield* App.make(
        App.define({
          systems: [
            State.onEnter(Phase, "playing", "Entered", function* () {
              ran.push("Entered");
            }),
          ],
          handlers: [go],
        })
      ).pipe(Seed.withSeed(0));
      const world = yield* app.read(World);
      // Asking for the state a game is in already changes nothing at all.
      const untouched = world.hash();
      yield* app.dispatch(Go, { to: "menu", refuse: false });
      expect(world.hash()).toBe(untouched);
      yield* app.tick(1);
      const before = world.hash();
      expect(
        Exit.isFailure(
          yield* Effect.exit(app.dispatch(Go, { to: "playing", refuse: true }))
        )
      ).toBe(true);
      expect(world.hash()).toBe(before);
      yield* app.dispatch(Go, { to: "menu", refuse: false });
      expect(world.hash()).toBe(before);
      yield* app.tick(1);
      expect(ran).toEqual([]);
      yield* app.dispatch(Go, { to: "playing", refuse: false });
      expect(world.hash()).not.toBe(before);
      yield* app.tick(1);
      expect(ran).toEqual(["Entered"]);
    })
  );
});

describe("a run condition", () => {
  it.effect("runs a system only on the ticks when it holds", () =>
    Effect.gen(function* () {
      const ran: string[] = [];
      const app = yield* App.make(
        App.define({
          systems: [
            noting("Always", ran),
            noting("Playing", ran).pipe(
              System.runIf(State.is(Phase, "playing"))
            ),
            noting("NotMenu", ran).pipe(
              System.runIf(State.is(Phase, "playing", "paused"))
            ),
          ],
          handlers: [go],
        })
      ).pipe(Seed.withSeed(0));
      const tick = Effect.fnUntraced(function* () {
        ran.length = 0;
        yield* app.tick(1);
        return [...ran];
      });
      expect(yield* tick()).toEqual(["Always"]);
      yield* app.dispatch(Go, { to: "playing", refuse: false });
      expect(yield* tick()).toEqual(["Always", "Playing", "NotMenu"]);
      expect(yield* tick()).toEqual(["Always", "Playing", "NotMenu"]);
      yield* app.dispatch(Go, { to: "paused", refuse: false });
      expect(yield* tick()).toEqual(["Always", "NotMenu"]);
      yield* app.dispatch(Go, { to: "menu", refuse: false });
      expect(yield* tick()).toEqual(["Always"]);
      // The order systems run in is not the conditions' business.
      expect(app.systemOrder).toEqual(["Always", "Playing", "NotMenu"]);
    })
  );

  it.effect(
    "can be any Effect that gives a boolean, and several have all to hold",
    () =>
      Effect.gen(function* () {
        const Switch = Singleton.define(
          "st/Switch",
          { on: Field.u8 },
          { on: 1 }
        );
        const Flip = Action.define("st/Flip");
        const flip = Action.handler(Flip, function* () {
          const held = yield* Singleton.Write(Switch);
          held.on = held.on === 1 ? 0 : 1;
        });
        class Broken extends Data.TaggedError("Broken")<{}> {}
        const evenTick = Effect.map(Time, (time) => time.tick % 2 === 0);
        let asked = 0;
        const switchedOn = Effect.gen(function* () {
          asked++;
          if (asked > 100) {
            return yield* new Broken();
          }
          return (yield* Singleton.Read(Switch)).on === 1;
        });
        const ran: number[] = [];
        const Both = System.tick("Both", function* () {
          ran.push((yield* Time).tick);
        }).pipe(System.runIf(evenTick), System.runIf(switchedOn));
        const Either = System.runIf(
          System.tick("Other", function* () {}),
          switchedOn
        );
        const app = yield* App.make(
          App.define({ systems: [Both, Either], handlers: [flip] })
        ).pipe(Seed.withSeed(0));
        for (let tick = 0; tick < 6; tick++) {
          yield* app.tick(1);
        }
        expect(ran).toEqual([2, 4, 6]);
        // The second condition is asked only when the first held; the
        // other system asks every tick.
        expect(asked).toBe(3 + 6);
        yield* app.dispatch(Flip);
        yield* app.tick(1);
        yield* app.tick(1);
        expect(ran).toEqual([2, 4, 6]);
        // What a condition can fail with is what the tick can fail with.
        asked = 100;
        const exit = yield* Effect.exit(app.tick(1));
        expect(
          Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
        ).toBeInstanceOf(Broken);
        const failure: Exit.Exit<void, Broken> = exit;
        void failure;
        // What it needs is the system's: in the tick, a service of the game's
        // own does not compile, and in the frame it has to be provided.
        class Lever extends Context.Service<Lever, { readonly on: boolean }>()(
          "st/Lever"
        ) {}
        const pulled = Effect.map(Lever, (lever) => lever.on);
        System.tick("Pulled", function* () {}).pipe(
          // @ts-expect-error a tick's condition requires no service of the game's own
          System.runIf(pulled)
        );
        System.runIf(
          // @ts-expect-error nor given first
          System.tick("PulledFirst", function* () {}),
          pulled
        );
        const needs: Effect.Effect<unknown, never, Lever> = App.make(
          App.define({
            systems: [
              System.frame("Needy", function* () {}).pipe(System.runIf(pulled)),
            ],
          })
        ).pipe(Seed.withSeed(0));
        void needs;
      })
  );

  it.effect(
    "sees its own game's state as it is at its turn, after a system before it in the same tick asked for another",
    () =>
      Effect.gen(function* () {
        const Pause = System.tick("Pause", function* () {
          const phase = yield* State.Setter(Phase);
          if (phase.value === "playing") {
            phase.set("paused");
          }
        });
        const game = (ran: string[]) =>
          App.define({
            systems: [
              Pause,
              noting("Steady", ran).pipe(
                System.runIf(
                  Effect.map(
                    State.Reader(Phase),
                    (phase) => phase.next === undefined
                  )
                )
              ),
              noting("Playing", ran).pipe(
                System.runIf(State.is(Phase, "playing"))
              ),
            ],
            handlers: [go],
          });
        const played: string[] = [];
        const idled: string[] = [];
        const playing = yield* App.make(game(played)).pipe(Seed.withSeed(0));
        const idling = yield* App.make(game(idled)).pipe(Seed.withSeed(0));
        const tick = Effect.fnUntraced(function* () {
          played.length = 0;
          idled.length = 0;
          yield* playing.tick(1);
          yield* idling.tick(1);
          return [[...played], [...idled]];
        });
        expect(yield* tick()).toEqual([["Steady"], ["Steady"]]);
        yield* playing.dispatch(Go, { to: "playing", refuse: false });
        expect(yield* tick()).toEqual([["Playing"], ["Steady"]]);
        expect(yield* tick()).toEqual([["Steady"], ["Steady"]]);
      })
  );

  it.effect(
    "lets a system say what it does in place of running, each time it does not hold",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const say = (what: string) =>
          Effect.sync(() => {
            ran.push(what);
          });
        const app = yield* App.make(
          App.define({
            systems: [
              noting("Hud", ran).pipe(
                System.runIf(State.is(Phase, "playing")),
                System.otherwise(say("Hud hidden"))
              ),
              // Given twice, both, in the order given; and before its
              // condition or after it, the same.
              System.otherwise(noting("Music", ran), say("Music off")).pipe(
                System.runIf(State.is(Phase, "playing", "paused")),
                System.otherwise(say("Music gone"))
              ),
              // In a tick it is the system in every way: what it asks of
              // the commands is done when it is.
              noting("Spawner", ran).pipe(
                System.runIf(State.is(Phase, "playing")),
                System.otherwise(
                  Effect.map(Commands.spawns(Ball), (commands) => {
                    commands.spawn(Ball.of({ x: 1 }));
                  })
                )
              ),
              System.tick("Count", function* () {
                ran.push(`${(yield* Query.View(Balls)).count()} balls`);
              }),
              // With no condition there is no time it is not run, and
              // nothing is done in its place.
              noting("Always", ran).pipe(System.otherwise(say("Never"))),
              // In the frame it is held to what a frame system is: what
              // would change the game throws.
              drawing("Draw", ran).pipe(
                System.runIf(State.is(Phase, "playing")),
                System.otherwise(say("Draw nothing"))
              ),
            ],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        const tick = Effect.fnUntraced(function* () {
          ran.length = 0;
          yield* app.tick(1);
          yield* app.frame();
          return [...ran];
        });
        expect(yield* tick()).toEqual([
          "Hud hidden",
          "Music off",
          "Music gone",
          "1 balls",
          "Always",
          "Draw nothing",
        ]);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        expect(yield* tick()).toEqual([
          "Hud",
          "Music",
          "Spawner",
          "1 balls",
          "Always",
          "Draw",
        ]);
        yield* app.dispatch(Go, { to: "paused", refuse: false });
        expect(yield* tick()).toEqual([
          "Hud hidden",
          "Music",
          "2 balls",
          "Always",
          "Draw nothing",
        ]);
        // It is asked for every time, not once.
        expect(yield* tick()).toEqual([
          "Hud hidden",
          "Music",
          "3 balls",
          "Always",
          "Draw nothing",
        ]);
        // What a frame system does in place of running may not change the
        // game either.
        System.frame("Vandal", function* () {}).pipe(
          System.runIf(Effect.succeed(false)),
          // @ts-expect-error a frame system cannot set a state
          System.otherwise(
            Effect.map(State.Setter(Phase), (phase) => phase.set("paused"))
          )
        );
        // And what it needs and can fail with are the system's: a frame
        // system's, since a tick's may need no service of the game's own.
        class Lamp extends Context.Service<Lamp, { lit: boolean }>()(
          "st/Lamp"
        ) {}
        class Burnt extends Data.TaggedError("Burnt")<{}> {}
        const Lit = System.frame("Lit", function* () {}).pipe(
          System.runIf(Effect.succeed(false)),
          System.otherwise(
            Effect.flatMap(Lamp, (lamp) =>
              lamp.lit ? Effect.void : Effect.fail(new Burnt())
            )
          )
        );
        const typed: System.System<Burnt, Lamp> = Lit;
        // @ts-expect-error it can fail, and needs a lamp
        const untyped: System.System<never, never> = Lit;
        expect([typed.name, untyped.name]).toEqual(["Lit", "Lit"]);
        expect(Lit.idle).toBeDefined();
        expect(noting("Plain", []).idle).toBeUndefined();
        System.tick("Unlit", function* () {}).pipe(
          System.runIf(Effect.succeed(false)),
          // @ts-expect-error a tick's otherwise requires no service of the game's own
          System.otherwise(Effect.asVoid(Lamp))
        );
        State.onEnter(
          Phase,
          "playing",
          "st/LampHook",
          // @ts-expect-error a hook is a system of the tick
          function* () {
            void (yield* Lamp).lit;
          }
        );
      })
  );

  it.effect(
    "lets a hook say the same of the time it is set off and its condition does not hold",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const app = yield* App.make(
          App.define({
            systems: [
              State.onEnter(Phase, "playing", "Fanfare", function* () {
                ran.push("Fanfare");
              }).pipe(
                System.runIf(State.is(Weather, "dry")),
                System.otherwise(
                  Effect.sync(() => {
                    ran.push("Too wet for a fanfare");
                  })
                )
              ),
            ],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        expect(ran).toEqual([]);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        yield* app.tick(1);
        // Once, when it was set off, and not every tick after.
        expect(ran).toEqual(["Too wet for a fanfare"]);
      })
  );

  it.effect(
    "keeps a system that did not run out of what happened while it was off, events and changes alike",
    () =>
      Effect.gen(function* () {
        const Bounced = Message.define(
          "st/Bounced",
          Schema.Struct({ at: Schema.Int })
        );
        const heard: number[] = [];
        const moved: number[] = [];
        const Emit = System.tick("Emit", function* () {
          const { tick } = yield* Time;
          (yield* Message.Emitter(Bounced)).emit({ at: tick });
          (yield* Query.View(Balls)).each((ball, entity) => {
            if (entityIndex(entity) === tick % 3) {
              ball.x = tick;
            }
          });
        });
        const Listen = System.tick("Listen", function* () {
          for (const { at } of (yield* Message.Reader(Bounced)).read()) {
            heard.push(at);
          }
          moved.push(
            (yield* Query.View(Balls.pipe(Query.changed(Ball)))).entities()
              .length
          );
        }).pipe(System.runIf(State.is(Phase, "playing")));
        // The same, drawn between ticks.
        const drawn: number[] = [];
        const Look = System.frame("Look", function* () {
          drawn.push(
            (yield* Query.View(
              Query.all(Ball).pipe(Query.changed(Ball))
            )).entities().length
          );
        }).pipe(System.runIf(State.is(Phase, "playing")));
        const Three = Plugin.make("st/Three", {
          setup: Effect.gen(function* () {
            const commands = yield* Commands.spawns(Ball);
            for (let n = 0; n < 3; n++) {
              commands.spawn(Ball.of({ x: 0 }));
            }
          }),
        });
        const app = yield* App.make(
          App.define(
            // @ts-expect-error a watcher listed ahead of what it watches, on purpose
            {
              plugins: [Three],
              systems: [Listen, Emit, Look],
              handlers: [go],
            }
          )
        ).pipe(Seed.withSeed(0));
        const tick = Effect.fnUntraced(function* () {
          yield* app.tick(1);
          yield* app.frame();
        });
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* tick();
        yield* tick();
        yield* app.dispatch(Go, { to: "paused", refuse: false });
        for (let n = 0; n < 6; n++) {
          yield* tick();
        }
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* tick();
        // It hears the event of the tick before it came back, which came
        // after its turn, and none of the six it sat out before that.
        expect(heard).toEqual([1, 8]);
        // And of the balls, only the one that moved after its turn in that
        // tick: all three moved while it was away.
        expect(moved).toEqual([3, 1, 1]);
        // Drawn after each tick: the one ball the tick it came back moved.
        expect(drawn).toEqual([3, 1, 1]);
      })
  );
});

describe("hooks", () => {
  /** A hook of each phase, and a system of the tick, each noting it ran. */
  const hooks = (ran: string[]) =>
    [
      noting("Tick", ran),
      State.onEnter(Phase, "menu", "EnterMenu", function* () {
        ran.push("EnterMenu");
      }),
      State.onExit(Phase, "menu", "ExitMenu", function* () {
        ran.push("ExitMenu");
      }),
      State.onEnter(Phase, "playing", "EnterPlaying", function* () {
        ran.push("EnterPlaying");
      }),
      State.onExit(Phase, "playing", "ExitPlaying", function* () {
        ran.push("ExitPlaying");
      }),
      State.onEnter(Phase, "paused", "EnterPaused", function* () {
        ran.push("EnterPaused");
      }),
    ] as const;
  const start = (
    game: App.Game<readonly System.System<never, World>[], readonly [typeof go]>
  ) => App.make(game, { hashEvery: 1 }).pipe(Seed.withSeed(0));
  const game = (ran: string[]) =>
    start(App.define({ systems: hooks(ran), handlers: [go] }));

  it.effect(
    "run once when a state is left and entered, before the tick's systems",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const app = yield* game(ran);
        const tick = Effect.fnUntraced(function* () {
          ran.length = 0;
          yield* app.tick(1);
          return [...ran];
        });
        // The state a game starts in is entered on its first tick.
        expect(ran).toEqual([]);
        expect(yield* tick()).toEqual(["EnterMenu", "Tick"]);
        // A move asked for before the first tick follows it at once.
        const eager = yield* game([]);
        const early: string[] = [];
        const hasty = yield* game(early);
        yield* hasty.dispatch(Go, { to: "playing", refuse: false });
        yield* hasty.tick(1);
        expect(early).toEqual([
          "EnterMenu",
          "ExitMenu",
          "EnterPlaying",
          "Tick",
        ]);
        void eager;
        expect(yield* tick()).toEqual(["Tick"]);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        // Nothing runs until the tick.
        expect(ran).toEqual(["Tick"]);
        expect(yield* tick()).toEqual(["ExitMenu", "EnterPlaying", "Tick"]);
        expect(yield* tick()).toEqual(["Tick"]);
        // Asking for the state the game is in is not a move.
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        expect(yield* tick()).toEqual(["Tick"]);
        yield* app.dispatch(Go, { to: "paused", refuse: false });
        expect(yield* tick()).toEqual(["ExitPlaying", "EnterPaused", "Tick"]);
        // Only the last ask before a tick counts.
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.dispatch(Go, { to: "menu", refuse: false });
        expect(yield* tick()).toEqual(["EnterMenu", "Tick"]);
        // Hooks are not among the systems that run every tick.
        expect(app.systemOrder).toEqual(["Tick"]);
      })
  );

  it.effect(
    "see the state being left, then the state being entered, and can change the world",
    () =>
      Effect.gen(function* () {
        const seen: string[] = [];
        const Leaving = State.onExit(Phase, "menu", "Leaving", function* () {
          seen.push(`leaving ${(yield* State.Reader(Phase)).value}`);
          (yield* Commands.spawns(Ball)).spawn(Ball.of({ x: 1 }));
        });
        const Entering = State.onEnter(
          Phase,
          "playing",
          "Entering",
          function* () {
            // What the hook before it queued has been applied.
            seen.push(
              `entering ${(yield* State.Reader(Phase)).value} with ${(yield* Query.View(Balls)).count()}`
            );
            (yield* Commands.spawns(Ball)).spawn(Ball.of({ x: 2 }));
          }
        );
        const Count = System.tick("Count", function* () {
          seen.push(`tick with ${(yield* Query.View(Balls)).count()}`);
        });
        const app = yield* App.make(
          App.define({ systems: [Count, Entering, Leaving], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        expect(seen).toEqual([
          "tick with 0",
          "leaving menu",
          "entering playing with 1",
          "tick with 2",
        ]);
      })
  );

  it.effect(
    "run in the order they are listed, and only if their condition holds",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const First = State.onEnter(Phase, "playing", "First", function* () {
          ran.push("First");
        });
        const Last = State.onEnter(Phase, "playing", "Last", function* () {
          ran.push("Last");
        });
        const app = yield* App.make(
          App.define({
            systems: [
              State.onEnter(Phase, "playing", "Zeroth", function* () {
                ran.push("Zeroth");
              }),
              First,
              Last,
              State.onEnter(Phase, "playing", "Third", function* () {
                ran.push("Third");
              }),
              State.onEnter(Phase, "playing", "InTheRain", function* () {
                ran.push("InTheRain");
              }).pipe(System.runIf(State.is(Weather, "dry"))),
              State.onEnter(Phase, "playing", "InTheDry", function* () {
                ran.push("InTheDry");
              }).pipe(System.runIf(State.is(Weather, "dry"))),
            ],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        expect(ran).toEqual(["Zeroth", "First", "Last", "Third"]);
      })
  );

  it.effect(
    "let a hook ask for another state, which is entered a tick later",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const SkipIntro = State.onEnter(
          Phase,
          "menu",
          "SkipIntro",
          function* () {
            ran.push("SkipIntro");
            (yield* State.Setter(Phase)).set("playing");
          }
        );
        const Bail = State.onExit(Phase, "menu", "Bail", function* () {
          ran.push("Bail");
          (yield* State.Setter(Phase)).set("paused");
        });
        const app = yield* start(
          App.define({
            systems: [...hooks(ran), SkipIntro, Bail],
            handlers: [go],
          })
        );
        yield* app.tick(1);
        expect(ran).toEqual(["EnterMenu", "SkipIntro", "Tick"]);
        ran.length = 0;
        yield* app.tick(1);
        // The move that was under way is made; what the leaving hook asked
        // for waits its turn.
        expect(ran).toEqual(["ExitMenu", "Bail", "EnterPlaying", "Tick"]);
        ran.length = 0;
        yield* app.tick(1);
        expect(ran).toEqual(["ExitPlaying", "EnterPaused", "Tick"]);
      })
  );

  it.effect(
    "let a first hook overrule what was asked for before the first tick",
    () =>
      Effect.gen(function* () {
        const ran: string[] = [];
        const Overrule = State.onEnter(Phase, "menu", "Overrule", function* () {
          ran.push("Overrule");
          (yield* State.Setter(Phase)).set("paused");
        });
        const app = yield* start(
          App.define({ systems: [...hooks(ran), Overrule], handlers: [go] })
        );
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        // The hook asked last, and what a hook asks for waits a tick.
        expect(ran).toEqual(["EnterMenu", "Overrule", "Tick"]);
        ran.length = 0;
        yield* app.tick(1);
        expect(ran).toEqual(["ExitMenu", "EnterPaused", "Tick"]);
      })
  );

  it.effect(
    "leave a state alone that no hook waits for, wherever it is looked at from, until a value is asked for",
    () =>
      Effect.gen(function* () {
        const Late = System.tick("Late", function* () {
          const phase = yield* State.Setter(Phase);
          if ((yield* Time).tick === 3) {
            phase.set("playing");
          }
        });
        const Draw = System.frame("Draw", function* () {
          void (yield* State.Reader(Phase)).value;
        });
        const looked = yield* App.make(App.define({ systems: [Late] })).pipe(
          Seed.withSeed(0)
        );
        const drawn = yield* App.make(App.define({ systems: [Draw] })).pipe(
          Seed.withSeed(0)
        );
        const unseen = yield* App.make(App.define({ systems: [] })).pipe(
          Seed.withSeed(0)
        );
        const [lookedWorld, drawnWorld, unseenWorld] = [
          yield* looked.read(World),
          yield* drawn.read(World),
          yield* unseen.read(World),
        ];
        for (let tick = 1; tick <= 5; tick++) {
          yield* looked.tick(1);
          yield* drawn.tick(1);
          yield* drawn.frame();
          yield* unseen.tick(1);
          // A look changes nothing from the frame, which a replay doesn't
          // run.
          expect(drawnWorld.hash()).toBe(unseenWorld.hash());
          // And from the tick, until a value is asked for in tick 3.
          expect(lookedWorld.hash() === unseenWorld.hash()).toBe(tick < 3);
        }
        // Asked for in tick 3: entered, and moved, at the start of tick 4.
        expect({ ...lookedWorld.singleton(Phase) }).toEqual({
          value: "playing",
          next: null,
          entered: true,
        });
      })
  );

  it.effect(
    "enter two states in order of name, whatever order they were asked for in",
    () =>
      Effect.gen(function* () {
        for (const weatherFirst of [true, false]) {
          const ran: string[] = [];
          const Rain = State.onEnter(Weather, "wet", "Rain", function* () {
            ran.push("Rain");
          });
          const Sun = State.onEnter(Weather, "dry", "Sun", function* () {
            ran.push("Sun");
          });
          const Menu = State.onEnter(Phase, "menu", "Menu", function* () {
            ran.push("Menu");
          });
          const Play = State.onEnter(Phase, "playing", "Play", function* () {
            ran.push("Play");
          });
          const Change = System.tick("Change", function* () {
            if ((yield* Time).tick !== 1) {
              return;
            }
            if (weatherFirst) {
              (yield* State.Setter(Weather)).set("dry");
              (yield* State.Setter(Phase)).set("playing");
            } else {
              (yield* State.Setter(Phase)).set("playing");
              (yield* State.Setter(Weather)).set("dry");
            }
          });
          const app: App.Any<never> = yield* weatherFirst
            ? App.make(
                App.define({ systems: [Rain, Sun, Menu, Play, Change] })
              ).pipe(Seed.withSeed(0))
            : App.make(
                App.define({ systems: [Play, Menu, Sun, Rain, Change] })
              ).pipe(Seed.withSeed(0));
          yield* app.tick(1);
          yield* app.tick(1);
          // "st/Phase" before "st/Weather".
          expect(ran).toEqual(["Menu", "Rain", "Play", "Sun"]);
        }
      })
  );

  it.effect(
    "are refused for a value the state does not have, and for a name twice",
    () =>
      Effect.gen(function* () {
        const Flying = triggered(noting("Flying", []), {
          state: Phase,
          on: "enter",
          value: "flying",
        });
        expect(
          yield* thrown(
            App.make(App.define({ systems: [Flying] })).pipe(Seed.withSeed(0))
          )
        ).toThrow(
          /System "Flying" is a hook for "flying", which is not a value of the state "st\/Phase"/
        );
        App.define(
          // @ts-expect-error duplicate system name
          {
            systems: [
              noting("Twice", []),
              State.onEnter(Phase, "menu", "Twice", function* () {}),
            ],
          }
        );
      })
  );
});

describe("a state in a save", () => {
  const Level = State.define("st/Level", ["one", "two", "three"]);
  const Next = Action.define("st/Next");
  const next = Action.handler(Next, function* () {
    const level = yield* State.Setter(Level);
    level.set(level.value === "one" ? "two" : "three");
  });
  const Built = Component.define("st/Built", { level: Field.json<string>("") });
  const build = <const L extends "one" | "two" | "three">(level: L) =>
    State.onEnter(Level, level, `Build ${level}`, function* () {
      (yield* Commands.spawns(Built)).spawn(Built.of({ level }));
    });
  const Rules = Plugin.make("st/Rules", {
    systems: [
      build("one"),
      build("two"),
      build("three"),
      System.tick("Roll", function* () {
        (yield* Query.View(Balls)).each((ball) => {
          ball.x += 1;
        });
      }).pipe(System.runIf(State.is(Level, "two", "three"))),
    ],
    handlers: [next],
    setup: Effect.gen(function* () {
      (yield* Commands.spawns(Ball)).spawn(Ball.of({ x: 0 }));
    }),
  });
  const built = (app: App.Any) =>
    Effect.map(app.read(Query.View(Query.all(Built))), (view) => {
      const out: string[] = [];
      view.each((row) => {
        out.push(row.level);
      });
      return out;
    });

  it.effect(
    "is saved with what was asked for, and its first hooks do not run again",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(App.define({ plugins: [Rules] }), {
          hashEvery: 1,
        }).pipe(Seed.withSeed(0));
        // Before the first tick nothing has been entered or written.
        const fresh = yield* App.make(App.define({ plugins: [Rules] }), {
          hashEvery: 1,
        }).pipe(Seed.withSeed(0));
        const world = yield* app.read(World);
        expect((yield* fresh.read(World)).hash()).toBe(world.hash());
        yield* app.tick(1);
        expect(yield* built(app)).toEqual(["one"]);
        expect(world.hash()).not.toBe((yield* fresh.read(World)).hash());
        // Saved with a move asked for and not made yet.
        yield* app.dispatch(Next);
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("the save was refused");
        }
        const read = Save.decode(Save.encode(save.value));
        if (Exit.isFailure(read)) {
          throw new Error("the save did not decode");
        }
        const loaded = yield* App.make(App.define({ plugins: [Rules] }), {
          save: read.value,
          hashEvery: 1,
        }).pipe(Seed.withSeed(0));
        const loadedWorld = yield* loaded.read(World);
        expect(loadedWorld.hash()).toBe(world.hash());
        for (const each of [app, loaded]) {
          yield* each.tick(1);
          yield* each.tick(1);
          yield* each.dispatch(Next);
          yield* each.tick(1);
        }
        // Level one was not built again; two and three were built once.
        expect(yield* built(loaded)).toEqual(["one", "two", "three"]);
        expect(loadedWorld.hash()).toBe(world.hash());
        let x = 0;
        (yield* loaded.read(Query.View(Query.all(Ball)))).each((ball) => {
          x = ball.x;
        });
        expect(x).toBe(3);

        // And the whole game replays, hooks and conditions with it.
        const played = yield* Replay.record(app);
        const again = yield* Replay.verify(
          played,
          App.define({ plugins: [Rules] }),
          { hashEvery: 1 }
        );
        expect((yield* again.read(World)).hash()).toBe(world.hash());
      })
  );

  it.effect(
    "refuses to give a value it no longer has, which a save from before could hold",
    () =>
      Effect.gen(function* () {
        const Before = State.define("st/Door", ["open", "shut", "ajar"]);
        const After = State.define("st/Door", ["open", "shut"]);
        const Prop = Action.define("st/Prop");
        const prop = Action.handler(Prop, function* () {
          (yield* State.Setter(Before)).set("ajar");
        });
        const app = yield* App.make(App.define({ handlers: [prop] })).pipe(
          Seed.withSeed(0)
        );
        expect(yield* Effect.exit(app.dispatch(Prop))).toEqual(Exit.void);
        yield* app.tick(1);
        const save = yield* Effect.exit(Save.make(app));
        assert(Exit.isSuccess(save));
        const loaded = yield* App.make(App.define({}), {
          save: save.value,
        }).pipe(Seed.withSeed(0));
        const exit = yield* Effect.exit(
          loaded.read(Effect.map(State.Reader(After), (door) => door.value))
        );
        assert(Exit.isFailure(exit));
        expect(String(Cause.squash(exit.cause))).toContain(
          'The state "st/Door" holds "ajar", which is not one of its values: open, shut. A step of `Migrate.step` renames a value with `Migrate.rename` and `{ <its value now>: "ajar" }`.'
        );
      })
  );

  it.effect(
    "goes on after a load into a game that never looks at it, with what was asked for",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(App.define({ plugins: [Rules] })).pipe(
          Seed.withSeed(0)
        );
        yield* app.tick(1);
        expect(Exit.isSuccess(yield* Effect.exit(app.dispatch(Next)))).toBe(
          true
        );
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("the save was refused");
        }
        // Nothing in this game looks at the level, and no list names it.
        const loaded = yield* App.make(App.define({ handlers: [] }), {
          save: save.value,
        }).pipe(Seed.withSeed(0));
        yield* loaded.tick(1);
        expect({ ...(yield* loaded.read(World)).singleton(Level) }).toEqual({
          value: "two",
          next: null,
          entered: true,
        });
      })
  );

  it("loads a save from when it kept whether it was entered as a number, with the same bytes and hash", () => {
    // Its singleton as a state defined it before it held a Field.bool.
    const Before = Singleton.define(
      "st/Era",
      {
        value: Field.json<string>("one"),
        next: Field.json<string | null>(null),
        entered: Field.u8,
      },
      { value: "one", next: null, entered: 0 }
    );
    const Era = State.define("st/Era", ["one", "two", "three"]);
    for (const entered of [0, 1]) {
      const before = new EcsWorld();
      const held = before.singleton(Before);
      held.value = "two";
      held.next = "three";
      held.entered = entered;
      const save = before.snapshot();
      const loaded = new EcsWorld();
      loaded.load(save, [Era.component]);
      expect({ ...loaded.singleton(Era) }).toEqual({
        value: "two",
        next: "three",
        entered: entered === 1,
      });
      expect(loaded.hash()).toBe(before.hash());
      expect(loaded.snapshot()).toEqual(save);
    }
  });
});

describe("an entity scoped to a state", () => {
  const Dry = Action.define("st/Dry");
  const dry = Action.handler(Dry, function* () {
    (yield* State.Setter(Weather)).set("dry");
  });

  const Wall = Component.define("st/Wall", { n: Field.u8 });
  const Walls = Query.all(Wall);
  const ChildOf = Component.relation("st/ChildOf", {
    onTargetDespawn: "despawn",
  });
  const Aims = Component.relation("st/Aims", { onTargetDespawn: "remove" });

  const playing = State.scoped(Phase, "playing");
  const paused = State.scoped(Phase, "paused");

  /** Builds walls 1 to 3 scoped to playing, and 4 scoped to playing and paused. */
  const Build = State.onEnter(Phase, "playing", "Build", function* () {
    const commands = yield* Commands.spawns(Wall, playing, paused);
    if ((yield* Query.View(Query.all(Wall))).count() > 0) {
      return;
    }
    for (const n of [1, 2, 3]) {
      commands.spawn(Wall.of({ n }), playing);
    }
    commands.spawn(Wall.of({ n: 4 }), playing, paused);
  });

  const walls = (app: App.Any) =>
    Effect.map(app.read(Query.View(Walls)), (view) => {
      const out: number[] = [];
      view.each((wall) => {
        out.push(wall.n);
      });
      return out.toSorted((a, b) => a - b);
    });

  it.effect(
    "is despawned after the exit hooks, before the enter hooks, and its removal is read that tick",
    () =>
      Effect.gen(function* () {
        const log: string[] = [];
        const Leaving = State.onExit(Phase, "playing", "Leaving", function* () {
          log.push(`exit sees ${(yield* Query.View(Walls)).count()}`);
        });
        const Enter = State.onEnter(Phase, "menu", "Enter", function* () {
          log.push(`enter sees ${(yield* Query.View(Walls)).count()}`);
        });
        const Gone = System.tick("Gone", function* () {
          const gone = (yield* Query.Removed(Wall)).read().length;
          if (gone > 0) {
            log.push(`removed ${gone}`);
          }
        });
        const app = yield* App.make(
          App.define({
            systems: [Build, Leaving, Enter, Gone],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([1, 2, 3, 4]);
        yield* app.dispatch(Go, { to: "menu", refuse: false });
        yield* app.tick(1);
        expect(log).toEqual([
          "enter sees 0",
          "exit sees 4",
          "enter sees 0",
          "removed 4",
        ]);
        expect(yield* walls(app)).toEqual([]);
      })
  );

  it.effect(
    "is despawned on the first tick, when a move asked for before it leaves the state it starts in",
    () =>
      Effect.gen(function* () {
        const menu = State.scoped(Phase, "menu");
        const Title = State.onEnter(Phase, "menu", "Title", function* () {
          (yield* Commands.spawns(Wall, menu)).spawn(Wall.of({ n: 7 }), menu);
        });
        const app = yield* App.make(
          App.define({ systems: [Title, Build], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([1, 2, 3, 4]);
      })
  );

  it.effect("lives while the state is any of its values", () =>
    Effect.gen(function* () {
      const app = yield* App.make(
        App.define({ systems: [Build], handlers: [go] })
      ).pipe(Seed.withSeed(0));
      yield* app.dispatch(Go, { to: "playing", refuse: false });
      yield* app.tick(1);
      yield* app.dispatch(Go, { to: "paused", refuse: false });
      yield* app.tick(1);
      expect(yield* walls(app)).toEqual([4]);
      yield* app.dispatch(Go, { to: "playing", refuse: false });
      yield* app.tick(1);
      // Build skips: a wall stands.
      expect(yield* walls(app)).toEqual([4]);
      yield* app.dispatch(Go, { to: "menu", refuse: false });
      yield* app.tick(1);
      expect(yield* walls(app)).toEqual([]);
    })
  );

  it.effect(
    "is what the exit hooks leave: one they despawn, spawn, retag or rescope",
    () =>
      Effect.gen(function* () {
        const menu = State.scoped(Phase, "menu");
        const Meddle = State.onExit(Phase, "playing", "Meddle", function* () {
          const commands = yield* Commands.spawns(Wall, playing, menu);
          const byN = new Map<number, Entity>();
          (yield* Query.View(Walls)).each((wall, entity) => {
            byN.set(wall.n, entity);
          });
          commands.despawn(byN.get(1)!);
          // Retagged: no longer scoped at all.
          commands.remove(byN.get(2)!, playing);
          // Rescoped to the value entered.
          commands.add(byN.get(3)!, menu);
          // Spawned scoped to the value being left: it goes too.
          commands.spawn(Wall.of({ n: 5 }), playing);
          commands.spawn(Wall.of({ n: 6 }), menu);
        });
        const app = yield* App.make(
          App.define({ systems: [Build, Meddle], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        yield* app.dispatch(Go, { to: "menu", refuse: false });
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([2, 3, 6]);
      })
  );

  it.effect(
    "takes what points at it with a relation, as any despawn does",
    () =>
      Effect.gen(function* () {
        const Hang = State.onEnter(Phase, "playing", "Hang", function* () {
          const commands = yield* Commands.spawns(Wall, ChildOf, Aims, playing);
          const parent = commands.spawn(Wall.of({ n: 1 }), playing);
          commands.spawn(Wall.of({ n: 2 }), ChildOf.of({ target: parent }));
          commands.spawn(Wall.of({ n: 3 }), Aims.of({ target: parent }));
        });
        const app = yield* App.make(
          App.define({ systems: [Hang], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        yield* app.dispatch(Go, { to: "menu", refuse: false });
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([3]);
        expect((yield* app.read(Query.View(Query.all(Aims)))).count()).toBe(0);
      })
  );

  it.effect(
    "leaves the world as an exit hook that despawns the same entities in order of index does",
    () =>
      Effect.gen(function* () {
        const ByHand = State.onExit(Phase, "playing", "ByHand", function* () {
          const commands = yield* Commands;
          const view = yield* Query.View(Query.all(Wall));
          for (const entity of view
            .entities()
            .toSorted((a, b) => entityIndex(a) - entityIndex(b))) {
            commands.despawn(entity);
          }
        });
        // Spawned so that the table's order is not the order of index.
        const Shuffle = State.onEnter(
          Phase,
          "playing",
          "Shuffle",
          function* () {
            const commands = yield* Commands;
            const [first] = (yield* Query.View(Query.all(Wall))).entities();
            commands.despawn(first!);
          }
        );
        const Again = State.onEnter(Phase, "playing", "Again", function* () {
          const commands = yield* Commands.spawns(Wall, playing);
          commands.spawn(Wall.of({ n: 9 }), playing);
        });
        const auto = yield* App.make(
          App.define({ systems: [Build, Shuffle, Again], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        const hand = yield* App.make(
          App.define({
            systems: [Build, Shuffle, Again, ByHand],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        for (const app of [auto, hand]) {
          yield* app.dispatch(Go, { to: "playing", refuse: false });
          yield* app.tick(1);
        }
        const autoWorld = yield* auto.read(World);
        const handWorld = yield* hand.read(World);
        expect(autoWorld.hash()).toBe(handWorld.hash());
        for (const app of [auto, hand]) {
          yield* app.dispatch(Go, { to: "menu", refuse: false });
          yield* app.tick(1);
        }
        expect(yield* walls(auto)).toEqual([]);
        expect(autoWorld.hash()).toBe(handWorld.hash());
      })
  );

  it.effect(
    "is saved and loaded as a tag, and leaves with its state after a load",
    () =>
      Effect.gen(function* () {
        const game = App.define({ systems: [Build], handlers: [go] });
        const app = yield* App.make(game).pipe(Seed.withSeed(0));
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        const save = yield* Effect.exit(Save.make(app));
        if (Exit.isFailure(save)) {
          throw new Error("the save was refused");
        }
        const read = Save.decode(Save.encode(save.value));
        if (Exit.isFailure(read)) {
          throw new Error("the save did not decode");
        }
        const loaded = yield* App.make(game, { save: read.value }).pipe(
          Seed.withSeed(0)
        );
        const world = yield* app.read(World);
        const loadedWorld = yield* loaded.read(World);
        expect(loadedWorld.hash()).toBe(world.hash());
        for (const each of [app, loaded]) {
          yield* each.dispatch(Go, { to: "menu", refuse: false });
          yield* each.tick(1);
        }
        expect(yield* walls(loaded)).toEqual([]);
        expect(loadedWorld.hash()).toBe(world.hash());
      })
  );

  it.effect(
    "is back after a rewind across the transition, and leaves again",
    () =>
      Effect.gen(function* () {
        const app = yield* App.make(
          App.define({ systems: [Build], handlers: [go] })
        ).pipe(Seed.withSeed(0));
        const world = yield* app.read(World);
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        yield* app.enqueue(Go, { to: "menu", refuse: false });
        const moment = yield* Effect.exit(Timeline.capture(app));
        if (Exit.isFailure(moment)) {
          throw new Error("the game could not be captured");
        }
        const before = world.hash();
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([]);
        const after = world.hash();
        yield* Timeline.rewind(app, moment.value);
        expect(world.hash()).toBe(before);
        expect(yield* walls(app)).toEqual([1, 2, 3, 4]);
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([]);
        expect(world.hash()).toBe(after);
      })
  );

  it.effect(
    "is refused in a save that holds the tag of a value its state no longer has",
    () =>
      Effect.gen(function* () {
        const Before = State.define("st/Lever", ["up", "down", "gone"]);
        const gone = State.scoped(Before, "gone");
        const Pull = Action.define("st/Pull");
        const pull = Action.handler(Pull, function* () {
          (yield* Commands.spawns(gone)).spawn(gone);
        });
        const app = yield* App.make(App.define({ handlers: [pull] })).pipe(
          Seed.withSeed(0)
        );
        expect(yield* Effect.exit(app.dispatch(Pull))).toEqual(Exit.void);
        const save = yield* Effect.exit(Save.make(app));
        assert(Exit.isSuccess(save));
        const After = State.define("st/Lever", ["up", "down"]);
        const loaded = yield* Effect.exit(
          App.make(App.define({}), { save: save.value }).pipe(Seed.withSeed(0))
        );
        expect(loaded).toEqual(
          Exit.fail(
            new Save.LoadRefused({
              problem: "unknown component",
              message: `The save holds "st/Lever.Scoped.gone", the tag of a value the state "st/Lever" no longer has. Its values are: ${After.values.join(", ")}. A step of \`Migrate.step\` renames the value, and its tag with it, with \`Migrate.rename\` and \`{ <its value now>: "gone" }\`.`,
            })
          )
        );
      })
  );

  it.effect(
    "belongs to each of its states, and the first to leave takes it",
    () =>
      Effect.gen(function* () {
        const wet = State.scoped(Weather, "wet");
        const Both = State.onEnter(Phase, "playing", "Both", function* () {
          const commands = yield* Commands.spawns(Wall, playing, wet);
          commands.spawn(Wall.of({ n: 1 }), playing, wet);
          commands.spawn(Wall.of({ n: 2 }), playing);
        });
        const app = yield* App.make(
          App.define({ systems: [Both], handlers: [go, dry] })
        ).pipe(Seed.withSeed(0));
        yield* app.dispatch(Go, { to: "playing", refuse: false });
        yield* app.tick(1);
        yield* app.dispatch(Dry);
        yield* app.tick(1);
        expect(yield* walls(app)).toEqual([2]);
      })
  );

  it("is named where its commands are asked for", () => {
    System.tick("Unnamed", function* () {
      const commands = yield* Commands.spawns(Wall);
      // @ts-expect-error the scope is not named in Commands.spawns
      commands.spawn(Wall.of({ n: 1 }), playing);
    });
    expect(() =>
      // @ts-expect-error not one of the state's values
      State.scoped(Phase, "flying")
    ).toThrow(/has no value "flying"/);
  });

  it("is named after its state, so the scope of another state's same value is not named with it", () => {
    const Level = State.define("st/Scene", ["menu", "playing"]);
    System.tick("OnlyPhase", function* () {
      const commands = yield* Commands.spawns(Wall, playing);
      commands.spawn(Wall.of({ n: 1 }), playing);
      commands.spawn(
        Wall.of({ n: 2 }),
        // @ts-expect-error the scope of another state's "playing" is not named
        State.scoped(Level, "playing")
      );
      commands.spawn(
        Wall.of({ n: 3 }),
        // @ts-expect-error nor that of the state's other values
        State.scoped(Phase, "menu")
      );
    });
    const Spawn = System.tick("Spawn", function* () {
      (yield* Commands.spawns(Wall, playing)).spawn(Wall.of({ n: 1 }), playing);
    });
    const NewInLevel = Query.all().pipe(
      Query.added(State.scoped(Level, "playing"))
    );
    const Count = System.tick("Count", function* () {
      (yield* Query.View(NewInLevel)).count();
    });
    const said: [
      System.Misordered<readonly [typeof Count, typeof Spawn]>,
    ] extends [never]
      ? "nothing"
      : "misordered" = "nothing";
    const NewInPhase = Query.all().pipe(Query.added(playing));
    const Late = System.tick("Late", function* () {
      (yield* Query.View(NewInPhase)).count();
    });
    const late: System.Misordered<readonly [typeof Late, typeof Spawn]> =
      '"Late" watches "st/Phase.Scoped.playing" with Query.added, and "Spawn" spawns or adds it later in the tick, so "Late" would react a tick late. List "Late" after "Spawn", or place it in a later stage.';
    expect([said, late]).toHaveLength(2);
  });
});

describe("a run, started, paused, resumed and restarted", () => {
  const Hero = Component.tag("st/Hero");
  const Rock = Component.define("st/Rock", { n: Field.u8 });
  const Crate = Component.define("st/Crate", { n: Field.u8 });
  const Everything = Query.all(Crate);
  const playing = State.scoped(Phase, "playing");
  const paused = State.scoped(Phase, "paused");

  /** Starts a run from the menu: a hero, rocks and walls, kept through a pause. */
  const startRun = (started: string[]) =>
    State.onTransition(
      Phase,
      { from: "menu", to: "playing" },
      "StartRun",
      function* () {
        started.push("StartRun");
        const commands = yield* Commands.spawns(Hero, Rock, Crate).pipe(
          State.scoping(Phase, "playing", "paused")
        );
        commands.spawn(Hero);
        for (const n of [1, 2, 3]) {
          commands.spawn(Rock.of({ n }));
        }
        // A spawn may name a scope by hand as well.
        commands.spawn(Crate.of({ n: 1 }), playing);
      }
    );
  const count = (app: App.Any) =>
    Effect.gen(function* () {
      const world = yield* app.read(World);
      return world.entityCount;
    });

  it.effect(
    "starts once from the menu, spawns nothing on a resume, and starts again after a restart",
    () =>
      Effect.gen(function* () {
        const started: string[] = [];
        const Resumed = State.onTransition(
          Phase,
          { from: ["paused"], to: "playing" },
          "Resumed",
          function* () {
            started.push("Resumed");
          }
        );
        const app = yield* App.make(
          App.define({
            systems: [startRun(started), Resumed],
            handlers: [go],
          })
        ).pipe(Seed.withSeed(0));
        const to = Effect.fnUntraced(function* (
          phase: "menu" | "playing" | "paused"
        ) {
          yield* app.dispatch(Go, { to: phase, refuse: false });
          yield* app.tick(1);
          return yield* count(app);
        });
        yield* app.tick(1);
        expect(started).toEqual([]);
        expect(yield* to("playing")).toBe(5);
        expect(yield* to("paused")).toBe(5);
        // A resume spawns nothing.
        expect(yield* to("playing")).toBe(5);
        expect(started).toEqual(["StartRun", "Resumed"]);
        // The run ends with "playing", and a restart starts another.
        expect(yield* to("menu")).toBe(0);
        expect(yield* to("playing")).toBe(5);
        expect(started).toEqual(["StartRun", "Resumed", "StartRun"]);
        expect(
          (yield* app.read(
            Query.View(Query.all().pipe(Query.with(playing, paused)))
          )).count()
        ).toBe(5);
      })
  );

  it.effect(
    "doesn't run on a game's first tick, which comes from no value",
    () =>
      Effect.gen(function* () {
        const started: string[] = [];
        const app = yield* App.make(
          App.define({
            systems: [
              State.onTransition(
                Weather,
                { from: "dry", to: "wet" },
                "Rain",
                function* () {
                  started.push("Rain");
                }
              ),
            ],
          })
        ).pipe(Seed.withSeed(0));
        yield* app.tick(1);
        expect(started).toEqual([]);
      })
  );

  it.effect(
    "is refused for a value the state does not have, in its types and when it runs",
    () =>
      Effect.gen(function* () {
        State.onTransition(
          Phase,
          // @ts-expect-error not one of the state's values
          { from: "flying", to: "playing" },
          "Flying",
          function* () {}
        );
        const Flying = triggered(noting("Flying", []), {
          state: Phase,
          on: "enter",
          value: "playing",
          from: ["flying"],
        });
        expect(
          yield* thrown(
            App.make(App.define({ systems: [Flying] })).pipe(Seed.withSeed(0))
          )
        ).toThrow(
          /System "Flying" is a hook for "flying", which is not a value of the state "st\/Phase"/
        );
      })
  );

  it("names its scope in the requirements of the system, which a watcher of it is listed after", () => {
    const Spawn = System.tick("Spawn", function* () {
      (yield* Commands.spawns(Crate).pipe(
        State.scoping(Phase, "playing")
      )).spawn(Crate.of({ n: 1 }));
    });
    const Late = System.tick("Late", function* () {
      (yield* Query.View(Query.all().pipe(Query.added(playing)))).count();
    });
    App.define(
      // @ts-expect-error the watcher would see the scoped wall a tick late
      { systems: [Late, Spawn] }
    );
    expect(App.define({ systems: [Spawn, Late] }).systems).toHaveLength(2);
    // A scope of the value the state is in, known when the system runs.
    System.tick("Now", function* () {
      const phase = yield* State.Reader(Phase);
      (yield* Commands.spawns(Crate).pipe(
        State.scoping(Phase, phase.value)
      )).spawn(Crate.of({ n: 2 }));
    });
    expect(() =>
      State.scoping(
        Phase,
        // @ts-expect-error not one of the state's values
        "flying"
      )
    ).toThrow(/has no value "flying"/);
  });

  it.effect("gives the tags of both, piped twice", () =>
    Effect.gen(function* () {
      const Level = State.define("st/Stage", ["one", "two"]);
      const one = State.scoped(Level, "one");
      const Build = Plugin.make("st/Build", {
        setup: Effect.gen(function* () {
          (yield* Commands.spawns(Crate).pipe(
            State.scoping(Phase, "menu"),
            State.scoping(Level, "one")
          )).spawn(Crate.of({ n: 3 }));
        }),
      });
      const app = yield* App.make(App.define({ plugins: [Build] })).pipe(
        Seed.withSeed(0)
      );
      const world = yield* app.read(World);
      const [wall] = (yield* app.read(Query.View(Everything))).entities();
      expect([
        world.has(wall!, State.scoped(Phase, "menu")),
        world.has(wall!, one),
      ]).toEqual([true, true]);
    })
  );
});
