import { Session } from "@arcadekit/net";
// THROWAWAY PROTOTYPE: see README.md. The spike for issue 756.
import { describe, expect, it } from "@effect/vitest";
import { App, Driver, Field, Seed, Singleton, System } from "arcadekit";
import { Effect, Fiber } from "effect";

import * as Scene from "./scene.ts";

const Counter = Singleton.define(
  "covered/Counter",
  { ticks: Field.i32 },
  { ticks: 0 }
);

describe("A scene covered (prototype, issue 756)", () => {
  it.live(
    "goes on with its ticks and draws nothing when its run is a session, and stands still when its run is the page's own",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const drew: string[] = [];
        const hidden: Record<string, boolean> = {};
        let now = 0;
        const frames = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            for (let waited = 0; display.pending === 0; waited += 2) {
              if (waited > 1000) {
                return yield* Effect.die(new Error("No frame asked for"));
              }
              yield* Effect.sleep("2 millis");
            }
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
        const game = (label: string) =>
          App.define({
            systems: [
              System.tick(`covered/Count/${label}`, function* () {
                (yield* Singleton.Write(Counter)).ticks++;
                hidden[label] = (yield* Driver.Display).hidden();
              }),
              System.frame(`covered/Draw/${label}`, function* () {
                drew.push(label);
              }),
            ],
          });
        const ticksOf = (app: {
          readonly read: App.App["read"];
        }): Effect.Effect<number> =>
          Effect.map(app.read(Singleton.Read(Counter)), ({ ticks }) => ticks);

        const Match = Scene.make("Match", {
          start: () => on(Driver.start(game("match"), { hz: 60 })),
        });
        // A party the page hosts: a session, whose peers wait for its ticks.
        const Hosted = Scene.make("Hosted", {
          start: () =>
            on(
              Driver.start(Session.alone(game("party"), { me: "ada", hz: 60 }))
            ),
        });
        // The page's own game, which nobody else waits for.
        const Own = Scene.make("Own", {
          start: () => on(Driver.start(game("own"), { hz: 60 })),
        });

        for (const [Outer, label, ticksWhileCovered] of [
          [Hosted, "party", 6],
          [Own, "own", 0],
        ] as const) {
          drew.length = 0;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const outer = yield* Scene.start(Outer);
              const app =
                "app" in outer.run.app ? outer.run.app.app : outer.run.app;
              yield* frames(3);
              const before = yield* ticksOf(app);
              expect(before).toBe(2);
              expect(drew).toEqual([label, label, label]);

              // A match covers it for six frames.
              const match = yield* Scene.start(Match).pipe(
                Effect.provideService(Scene.Around, outer.seat),
                Effect.forkScoped
              );
              const covering = yield* Fiber.join(match);
              drew.length = 0;
              yield* frames(6);
              expect(outer.run.aside).toBe(true);
              expect(drew).toEqual(Array.from({ length: 6 }, () => "match"));
              expect((yield* ticksOf(app)) - before).toBe(ticksWhileCovered);
              if (ticksWhileCovered > 0) {
                // Its plugins read a hidden display: no input, no sound.
                expect(hidden[label]).toBe(true);
              }
              yield* covering.run.stop;
            })
          );
        }
      })
  );
});
