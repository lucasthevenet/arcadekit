// THROWAWAY PROTOTYPE: see README.md.
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Field,
  Plugin,
  Seed,
  Singleton,
  System,
  View,
} from "arcadekit";
import { Data, Deferred, Effect, Exit, Fiber, Layer, Schema } from "effect";

import * as Protocol from "./protocol.ts";
import * as Scene from "./scene.ts";

// --- what the games share -----------------------------------------------------------

const Counter = Singleton.define(
  "proto/Counter",
  { ticks: Field.i32 },
  { ticks: 0 }
);
const Hud = View.define("proto/Hud", { ticks: 0 });
const Start = Action.define("proto/Start", {
  payload: Schema.Struct({ hero: Schema.String }),
});
const Ready = Action.define("proto/Ready");
class Over extends Data.TaggedError("Over")<{}> {}

const Play = Protocol.make("proto/Play", { Hud, Start });
const Party = Protocol.make("proto/Party", { Ready });

/** A display the test turns, and the games that draw on it. */
const setup = () => {
  const display = Driver.makeManualDisplay();
  const drew: string[] = [];
  const log: string[] = [];
  let now = 0;

  const until = (holds: () => boolean, what: string) =>
    Effect.gen(function* () {
      for (let waited = 0; !holds(); waited += 2) {
        if (waited > 1000) {
          return yield* Effect.die(
            new Error(
              `Waited a second for ${what}. ${JSON.stringify({ drew, log })}`
            )
          );
        }
        yield* Effect.sleep("2 millis");
      }
    });
  /** Turns frames one at a time, each once a run asked for it. */
  const frames = Effect.fnUntraced(function* (count: number) {
    for (let i = 0; i < count; i++) {
      yield* until(() => display.pending > 0, "a frame asked for");
      display.frame(now);
      now += 1000 / 60;
      yield* Effect.sleep("1 millis");
    }
  });
  const on = <A, E, R>(starting: Effect.Effect<A, E, R>) =>
    starting.pipe(
      Seed.withSeed(1),
      Effect.provideService(Driver.Display, display)
    );

  /** A game that draws `label`, counts its ticks, and is over at tick `overAt`. */
  const game = (label: string, overAt = Infinity) =>
    App.define({
      plugins: [
        View.plugin,
        Plugin.make(`proto/Open/${label}`, {
          layer: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => log.push(`${label} made`)),
              () => Effect.sync(() => log.push(`${label} closed`))
            )
          ),
        }),
      ],
      handlers: [Action.handler(Start, function* () {})],
      systems: [
        System.tick(`proto/Count/${label}`, function* () {
          const counter = yield* Singleton.Write(Counter);
          if (counter.ticks >= overAt) {
            return yield* new Over();
          }
          counter.ticks++;
        }),
        System.frame(`proto/Draw/${label}`, function* () {
          drew.push(label);
        }),
        View.publish(Hud, function* () {
          return { ticks: (yield* Singleton.Read(Counter)).ticks };
        }),
      ],
    });

  /** A match that is over at its fifth tick, and ends with how long it was. */
  const Match = Scene.make("Match", {
    args: { room: Schema.String },
    protocols: [Play],
    start: () => on(Driver.start(game("match", 5), { hz: 60 })),
    ended: (run, error, { room }) =>
      error._tag === "Over"
        ? Effect.map(run.app.read(Singleton.Read(Counter)), ({ ticks }) => ({
            room,
            ticks,
          }))
        : Effect.fail(error),
  });

  return { display, drew, log, until, frames, on, game, Match };
};

describe("Scene (prototype)", () => {
  it.live(
    "plays a scene to its end: `ended` maps what the run failed with to the scene's result, and reads the app the run closed",
    () =>
      Effect.gen(function* () {
        const { Match, frames, log, until } = setup();
        const playing = yield* Effect.forkChild(
          Scene.run(Match, { room: "m1" })
        );
        // The first frame runs no tick; the seventh fails the sixth tick.
        yield* frames(7);
        const result = yield* Fiber.join(playing);
        expect(result).toEqual({ room: "m1", ticks: 5 });
        yield* until(
          () => log.includes("match closed"),
          "the match's app closed"
        );
        expect(log).toEqual(["match made", "match closed"]);
      })
  );

  it.live(
    "ends with what `during` ends with, and stops its run; a run that ends first interrupts `during`, and fails the scene without `ended`",
    () =>
      Effect.gen(function* () {
        const { frames, game, log, on, until } = setup();
        const done = yield* Deferred.make<string>();
        const Cutscene = Scene.make("Cutscene", {
          start: () => on(Driver.start(game("cutscene"), { hz: 60 })),
          during: () => Deferred.await(done),
        });
        const first = yield* Effect.forkChild(Scene.run(Cutscene));
        yield* frames(3);
        yield* Deferred.succeed(done, "seen");
        expect(yield* Fiber.join(first)).toBe("seen");
        yield* until(() => log.includes("cutscene closed"), "its app closed");

        const Doomed = Scene.make("Doomed", {
          start: () => on(Driver.start(game("doomed", 2), { hz: 60 })),
          during: () =>
            Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => log.push("during interrupted"))
              )
            ),
        });
        const second = yield* Effect.forkChild(Scene.run(Doomed));
        yield* frames(4);
        const exit = yield* Fiber.await(second);
        expect(exit).toEqual(Exit.fail(new Over()));
        expect(log).toContain("during interrupted");
      })
  );

  it.live(
    "a scene run from inside another covers it: one of them draws each frame, the outer one sleeps, and the inner one's result comes back",
    () =>
      Effect.gen(function* () {
        const { Match, drew, frames, game, log, on, until } = setup();
        const go = yield* Deferred.make<void>();
        const played: unknown[] = [];
        const heard: string[] = [];
        const FreePlay = Scene.make("FreePlay", {
          start: () => on(Driver.start(game("own"), { hz: 60 })),
          during: () =>
            Effect.gen(function* () {
              yield* Deferred.await(go);
              played.push(yield* Scene.run(Match, { room: "m1" }));
              return yield* Effect.never;
            }),
        });
        const own = yield* Scene.start(FreePlay).pipe(
          Effect.provideService(Scene.Watching, {
            began: ({ scene }) =>
              Effect.sync(() => heard.push(`${scene.name} began`)),
            ended: ({ scene }) =>
              Effect.sync(() => heard.push(`${scene.name} ended`)),
          })
        );
        yield* frames(3);
        expect(own.run.app.time.tick).toBe(2);

        yield* Deferred.succeed(go, undefined);
        yield* until(
          () => log.includes("match made") && own.run.aside,
          "the match over it"
        );
        yield* frames(7);
        yield* until(() => played.length === 1, "the match's result");
        expect(played).toEqual([{ room: "m1", ticks: 5 }]);
        // It slept while covered, as a tab hidden.
        expect(own.run.app.time.tick).toBe(2);
        expect(own.run.aside).toBe(false);

        yield* frames(2);
        // Back where it stood: its first frame back runs no tick.
        expect(own.run.app.time.tick).toBe(3);
        expect(drew).toEqual([
          ...Array<string>(3).fill("own"),
          ...Array<string>(6).fill("match"),
          ...Array<string>(2).fill("own"),
        ]);
        expect(heard).toEqual(["FreePlay began", "Match began", "Match ended"]);
      }).pipe(Effect.scoped)
  );

  it("types a scene by its definition", () => {
    const { Match, game, on } = setup();
    const Solo = Scene.make("Solo", {
      args: { hero: Schema.String, seed: Schema.NullOr(Schema.Number) },
      protocols: [Play],
      start: ({ hero }) =>
        on(Driver.start(game("solo"), { hz: 60 })).pipe(
          Effect.tap((run) => run.ui.send(Start, { hero }))
        ),
    });
    const Title = Scene.make("Title", {
      start: () => on(Driver.start(App.define({ systems: [] }), { hz: 60 })),
    });

    expect(Solo.of({ hero: "templar", seed: null })).toEqual({
      _tag: "Solo",
      hero: "templar",
      seed: null,
    });
    expect(Title.of()).toEqual({ _tag: "Title" });
    expectTypeOf(Solo.of({ hero: "templar", seed: 3 })).toEqualTypeOf<
      {
        readonly _tag: "Solo";
      } & { readonly hero: string; readonly seed: number | null }
    >();
    expectTypeOf<Scene.ResultOf<typeof Match>>().toEqualTypeOf<{
      room: string;
      ticks: number;
    }>();
    // `ended` took the run's `Over`, and fails with it again.
    expectTypeOf<Scene.ErrorOf<typeof Match>>().toEqualTypeOf<Over>();
    // Without `ended`, a scene fails with what its run fails with.
    expectTypeOf<Scene.ErrorOf<typeof Solo>>().toEqualTypeOf<
      Over | Action.InvalidPayload
    >();
    expectTypeOf<Scene.ResultOf<typeof Solo>>().toEqualTypeOf<never>();

    // A game with no handler for an action of a protocol does not speak it.
    Scene.make("Unready", {
      protocols: [Play, Party],
      // @ts-expect-error The game has no handler for "proto/Ready".
      start: () => on(Driver.start(game("unready"), { hz: 60 })),
    });
    // A game with no View.plugin speaks none.
    Scene.make("Mute", {
      protocols: [Play],
      // @ts-expect-error The game lists no View.plugin.
      start: () => on(Driver.start(App.define({ systems: [] }), { hz: 60 })),
    });
  });
});
