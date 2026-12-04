import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Data, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect";

import { Action, App, Plugin, Seed, System, Timeline } from "../src/index.ts";

/** A plugin whose layer notes when it is acquired and released. */
const makeHeld = () => {
  const log: string[] = [];
  const Held = Plugin.make("app/Held", {
    layer: Layer.effectDiscard(
      Effect.acquireRelease(
        Effect.sync(() => log.push("acquired")),
        () => Effect.sync(() => log.push("released"))
      )
    ),
  });
  return { Held, log };
};

/** The names of what `T` holds that is a function and returns no Effect. */
type NotEffects<T> = {
  [K in keyof T]-?: T[K] extends (...args: never) => infer R
    ? R extends Effect.Effect<unknown, unknown, unknown>
      ? never
      : K
    : never;
}[keyof T];

/** Of those, the functions that take an app, as `Timeline`'s do. */
type TakingAnApp<T> = {
  [K in NotEffects<T>]: T[K] extends (app: infer G, ...rest: never) => unknown
    ? App.Any extends G
      ? K
      : never
    : never;
}[NotEffects<T>];

describe("an app", () => {
  it("has a method only where it returns an Effect, and each of Timeline's that takes it too", () => {
    // A method that returned anything else would be named here.
    expectTypeOf<NotEffects<App.Any>>().toEqualTypeOf<never>();
    expectTypeOf<
      NotEffects<App.App<Error, Plugin.AnyHandler>>
    >().toEqualTypeOf<never>();
    expectTypeOf<
      NotEffects<App.Steered<Error, Plugin.AnyHandler>>
    >().toEqualTypeOf<never>();
    expectTypeOf<TakingAnApp<typeof Timeline>>().toEqualTypeOf<never>();
    // The values an app holds stay values to read.
    expectTypeOf<App.Any["phase"]>().toEqualTypeOf<App.Phase>();
    expectTypeOf<App.Any["settled"]>().toEqualTypeOf<boolean>();
  });

  it.effect(
    "is an App.Any of what its systems fail with, whatever its handlers, so code that ticks any app passes that failure on",
    () =>
      Effect.gen(function* () {
        class Boom extends Data.TaggedError("app/Boom")<{}> {}
        const Fails = System.tick("app/Fails", function* () {
          return yield* new Boom();
        });
        const app = yield* App.make(App.define({ systems: [Fails] })).pipe(
          Seed.withSeed(0)
        );
        const ticked = <E>(each: App.Any<E>) => each.tick(1);
        expectTypeOf(ticked(app)).toEqualTypeOf<Effect.Effect<void, Boom>>();
        expect(yield* Effect.exit(ticked(app))).toEqual(Exit.fail(new Boom()));
        expectTypeOf(app).not.toExtend<App.Any<never>>();
        expectTypeOf<App.App<never, Plugin.AnyHandler>>().toExtend<
          App.Any<never>
        >();
        expectTypeOf(app).toExtend<App.Any>();
        expectTypeOf<ReturnType<App.Any["frame"]>>().toEqualTypeOf<
          Effect.Effect<void, unknown>
        >();
      })
  );

  it("with handlers is no App.App of none, whose dispatchByName would leave out their refusals", () => {
    class No extends Schema.TaggedError<No>()("app/No", {}) {}
    const Move = Action.define("app/Move", {
      payload: Schema.Struct({ dx: Schema.Number }),
      error: No,
    });
    const moving = Action.handler(Move, function* () {
      return yield* No.make({});
    });
    type Game = App.App<never, typeof moving>;
    expectTypeOf<Game>().not.toExtend<App.App>();
    expectTypeOf<Game>().toExtend<App.Any<never>>();
    expectTypeOf<ReturnType<Game["dispatchByName"]>>().toEqualTypeOf<
      Effect.Effect<unknown, No | Action.Unknown | Action.InvalidPayload>
    >();
  });

  it("requires no scope to be made: it has one of its own", () => {
    const { Held } = makeHeld();
    expectTypeOf(
      App.make(App.define({ plugins: [Held] })).pipe(Seed.withSeed(0))
    ).toEqualTypeOf<Effect.Effect<App.App<never, never>, never, never>>();
    // Nor hands one to a system, where what it opened on each frame would be
    // kept until the app closed.
    System.frame(
      "app/Opens",
      // @ts-expect-error a frame system has no scope
      function* () {
        yield* Effect.acquireRelease(Effect.void, () => Effect.void);
      }
    );
    System.input(
      "app/Opens",
      // @ts-expect-error an input system has no scope
      function* () {
        yield* Scope.Scope;
      }
    );
  });

  it.effect(
    "holds what it opened until it is closed, however soon the effect that made it ended",
    () =>
      Effect.gen(function* () {
        const { Held, log } = makeHeld();
        // Made in a scope that closes as soon as the line has run.
        const app = yield* Effect.scoped(
          App.make(App.define({ plugins: [Held] })).pipe(Seed.withSeed(0))
        );
        expect(log).toEqual(["acquired"]);
        yield* app.tick(0.1);
        yield* app.close;
        expect(log).toEqual(["acquired", "released"]);
        // Closing it again does nothing.
        yield* app.close;
        expect(log).toEqual(["acquired", "released"]);
      })
  );

  it.effect("lets go at once of what it opened when the making fails", () =>
    Effect.gen(function* () {
      class Broken extends Data.TaggedError("app/Broken")<{}> {}
      const { Held, log } = makeHeld();
      const Fails = Plugin.make("app/Fails", {
        plugins: [Held],
        setup: Effect.fail(new Broken()),
      });
      expect(
        yield* Effect.exit(
          App.make(App.define({ plugins: [Fails] })).pipe(Seed.withSeed(0))
        )
      ).toEqual(Exit.fail(new Broken()));
      expect(log).toEqual(["acquired", "released"]);
      // And when it is interrupted while it is being made.
      const Waits = Plugin.make("app/Waits", {
        plugins: [Held],
        layer: Layer.effectDiscard(Effect.never),
      });
      log.length = 0;
      const fiber = yield* Effect.forkChild(
        App.make(App.define({ plugins: [Waits] })).pipe(Seed.withSeed(0)),
        { startImmediately: true }
      );
      expect(log).toEqual(["acquired"]);
      yield* Fiber.interrupt(fiber);
      expect(log).toEqual(["acquired", "released"]);
    })
  );
});
