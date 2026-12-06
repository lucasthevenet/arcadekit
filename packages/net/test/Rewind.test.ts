import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Commands,
  Component,
  Event,
  Field,
  Query,
  Replay,
  Save,
  Seed,
  System,
  Time,
  World,
} from "arcadekit";
import type { JsonValue } from "arcadekit";
import { World as EcsWorld } from "arcadekit/Ecs";
import { Effect, Exit, Schema } from "effect";

import { thrown } from "../../arcadekit/test/checks.ts";
import {
  CoinGame,
  DELTA,
  Drop,
  game,
  withApp,
} from "../../arcadekit/test/coinGame.ts";
import type { SteeredGame } from "../../arcadekit/test/coinGame.ts";
import { Session } from "../src/index.ts";

describe("Session.syncTest", () => {
  const Mark = Component.define("vr/Mark", { n: Field.i32 });
  const Marks = Query.all(Mark);
  const Steady = System.tick("vr/Steady", function* () {
    (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: (yield* Time).tick }));
  });
  it.effect("names the system that keeps what it reads outside the world", () =>
    Effect.gen(function* () {
      let outside = 0;
      const Leaky = System.tick("vr/Leaky", function* () {
        outside++;
        (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: outside }));
      });
      const After = System.tick("vr/After", function* () {
        (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: 0 }));
      });
      const test = yield* Session.syncTest(
        App.define({ systems: [Steady, Leaky, After] })
      ).pipe(Seed.withSeed(0));
      const error = yield* Effect.flip(test.tick(DELTA));
      expect(error).toBeInstanceOf(Session.RewindDiverged);
      expect(error).toMatchObject({ tick: 1, system: "vr/Leaky" });
      expect(String((error as Error).message)).toContain(
        'after system "vr/Leaky" ran'
      );
    })
  );

  it.effect("finds it before the first system, in a handler", () =>
    Effect.gen(function* () {
      let outside = 0;
      const Bump = Action.define("vr/Bump");
      const bump = Action.handler(Bump, function* () {
        outside++;
        (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: outside }));
      });
      const test = yield* Session.syncTest(
        App.define({ systems: [Steady], handlers: [bump] })
      ).pipe(Seed.withSeed(0));
      yield* test.tick(DELTA);
      yield* test.app.enqueue(Bump);
      const error = yield* Effect.flip(test.tick(DELTA));
      expect(error).toMatchObject({ tick: 2, system: undefined });
    })
  );

  it.effect("names the system that fails on one run and not the other", () =>
    Effect.gen(function* () {
      let runs = 0;
      const Once = System.tick("vr/Once", function* () {
        runs++;
        if (runs === 2) {
          return yield* Effect.fail("the second time");
        }
      });
      const test = yield* Session.syncTest(
        App.define({ systems: [Steady, Once] })
      ).pipe(Seed.withSeed(0));
      const error = yield* Effect.flip(test.tick(DELTA));
      expect(error).toMatchObject({ tick: 1, system: "vr/Once" });
    })
  );

  it.effect(
    "leaves a game that keeps everything in the world as it would be",
    () =>
      Effect.gen(function* () {
        const stepped = Effect.fnUntraced(function* (test: {
          readonly app: SteeredGame;
          readonly tick: (
            delta: number
          ) => Effect.Effect<void, Session.RewindDiverged | Save.Refused>;
          readonly checked: number;
        }) {
          const { app } = test;
          const world = yield* app.read(World);
          const dice = new EcsWorld({ seed: 11 }).random;
          const hashes: number[] = [];
          for (let i = 0; i < 40; i++) {
            if (dice.int(1, 3) === 1) {
              yield* app.enqueue(Drop, { by: "ada", value: dice.int(1, 9) });
            }
            yield* test.tick(DELTA);
            hashes.push(world.hash());
          }
          return {
            hashes,
            recording: yield* Replay.encode(yield* Replay.record(app)),
            checked: test.checked,
          };
        });
        const played = Effect.fnUntraced(function* (checked: boolean) {
          return checked
            ? yield* stepped(
                yield* Session.syncTest(CoinGame, { hashEvery: 1 }).pipe(
                  Seed.withSeed(5)
                )
              )
            : yield* withApp(game(5, 1), (app) =>
                stepped({
                  app,
                  tick: (delta) => app.tick(delta),
                  checked: 0,
                })
              );
        });
        const checked = yield* played(true);
        const plain = yield* played(false);
        expect(checked.checked).toBe(40);
        expect({ ...checked, checked: 0 }).toEqual(plain);
      })
  );

  it.effect("has the stages between ticks see each tick once", () =>
    Effect.gen(function* () {
      const Rang = Event.define("vr/Rang", Schema.Struct({ n: Schema.Int }));
      const New = Query.all(Mark).pipe(Query.added(Mark));
      const seen = { heard: [] as number[], added: [] as number[] };
      const keys: number[] = [];
      const Ring = System.tick("vr/Ring", function* () {
        (yield* Event.Emitter(Rang)).emit({ n: (yield* Time).tick });
      });
      const Draw = System.frame("vr/Draw", function* () {
        seen.heard.push(
          ...(yield* Event.Reader(Rang)).read().map((rang) => rang.n)
        );
        seen.added.push((yield* Query.View(New)).entities().length);
      });
      const Keys = System.input("vr/Keys", function* () {
        keys.push(...(yield* Event.Reader(Rang)).read().map((rang) => rang.n));
      });
      const test = yield* Session.syncTest(
        App.define({ systems: [Steady, Ring, Draw, Keys] })
      ).pipe(Seed.withSeed(0));
      for (let i = 0; i < 3; i++) {
        yield* test.tick(DELTA);
        yield* test.frame();
      }
      expect(seen).toEqual({ heard: [1, 2, 3], added: [1, 1, 1] });
      // The input stage runs before each tick: it has heard the first two.
      expect(keys).toEqual([1, 2]);
      expect((yield* test.app.read(Query.View(Marks))).count()).toBe(3);
    })
  );

  it.effect(
    "fails with the refusal of a game it can't capture, and takes the app over",
    () =>
      Effect.gen(function* () {
        const Held = Component.define("vr/Held", {
          thing: Field.json<JsonValue>(null),
        });
        const Hold = System.tick("vr/Hold", function* () {
          (yield* Commands.spawns(Held)).spawn(
            // @ts-expect-error A function is not JSON.
            Held.of({ thing: () => 1 })
          );
        });
        const test = yield* Session.syncTest(
          App.define({ systems: [Hold] })
        ).pipe(Seed.withSeed(0));
        expect(
          yield* thrown<unknown, unknown, never>(
            // @ts-expect-error the app of a sync test has no tick: the test steps it
            test.app.tick(DELTA)
          )
        ).toThrow(/steered with App\.steer/u);
        yield* test.tick(DELTA);
        const exit = yield* Effect.exit(test.tick(DELTA));
        expect(Exit.isFailure(exit)).toBe(true);
        expect(String(Exit.isFailure(exit) ? exit.cause : "")).toMatch(
          /vr\/Held/u
        );
        expect(test.app.time.tick).toBe(1);
      })
  );
});
