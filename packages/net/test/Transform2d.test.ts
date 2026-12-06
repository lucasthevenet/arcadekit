import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Field,
  Query,
  Replay,
  Seed,
  Singleton,
  System,
  Time,
  World,
} from "arcadekit";
import { Effect, Schema } from "effect";

import {
  Arrive,
  Hoppers,
  Walk,
  hop,
  readers,
} from "../../arcadekit/test/hopper.ts";
import { Session } from "../src/index.ts";

describe("Transform2d.smooth", () => {
  describe("of an entity that teleports", () => {
    it.effect(
      "is drawn where it is after a rewind takes back a teleport, or runs one heard of late",
      () =>
        Effect.gen(function* () {
          // On tick 3, the game sends the hopper back to 500, unless grace
          // held it on a tick before.
          const Held = Singleton.define(
            "t2/Held",
            { on: Field.i32 },
            { on: 0 }
          );
          // oxlint-disable-next-line arcadekit/no-empty-payload -- grace's message, written by hand, holds its payload as {}.
          const Hold = Action.define("t2/Hold", { payload: Schema.Struct({}) });
          const hold = Action.handler(Hold, function* () {
            (yield* Singleton.Write(Held)).on = 1;
          });
          const Back = System.tick("t2/Back", function* () {
            if (
              (yield* Time).tick !== 3 ||
              (yield* Singleton.Read(Held)).on === 1
            ) {
              return;
            }
            (yield* Query.View(Hoppers)).each((position, teleports) => {
              position.x = 500;
              teleports.count += 1;
            });
          });
          const { Draw, drawn, is } = readers();
          const Game = App.define({
            plugins: [Arrive],
            systems: [Walk, Back, Draw],
            handlers: [hop, hold],
          });
          const session = yield* Session.make(Game, {
            me: "ada",
            others: ["grace"],
            hz: 30,
            ahead: 10,
          }).pipe(Seed.withSeed(0));
          const { app } = session;
          const heard = (
            from: number,
            to: number,
            said: { readonly tick: number; readonly name: string; x?: number }
          ) => {
            for (let tick = from; tick < to; tick++) {
              session.receive({
                from: "grace",
                tick,
                actions:
                  tick === said.tick
                    ? [
                        {
                          name: said.name,
                          payload: said.x === undefined ? {} : { x: said.x },
                        },
                      ]
                    : [],
              });
            }
          };
          // Ahead of grace, who has said nothing: the game sent the hopper
          // back on tick 3, and ada drew it there.
          for (let tick = 0; tick < 5; tick++) {
            yield* session.tick();
            yield* app.frame(0.5);
          }
          expect(drawn.at(-1)).toBeGreaterThan(500);
          // Grace held it on tick 2: ada goes back, and it was never sent.
          heard(0, 5, { tick: 2, name: "t2/Hold" });
          yield* session.tick();
          yield* app.frame(0.5);
          expect(session.stats.rewinds).toBe(1);
          expect(is.at(-1)).toBeLessThan(100);
          expect(drawn.at(-1)).toBe(is.at(-1));
          // Grace sent it to 1000 on tick 7, which ada hears of on tick 10.
          for (let tick = 6; tick < 10; tick++) {
            yield* session.tick();
            yield* app.frame(0.5);
          }
          heard(5, 10, { tick: 7, name: "t2/Hop", x: 1000 });
          yield* session.tick();
          yield* app.frame(0.5);
          expect(session.stats.rewinds).toBe(2);
          expect(is.at(-1)).toBeGreaterThan(1000);
          expect(drawn.at(-1)).toBe(is.at(-1));
          // And between its two places as it walks on from there.
          yield* session.tick();
          yield* app.frame(0.5);
          expect(drawn.at(-1)).toBe(is.at(-1)! - 5);
          // The count went back and came again with the world: the game is
          // the one a single app plays given those actions on those ticks.
          const played = yield* Replay.record(app);
          const alone = yield* Replay.verify(played, Game, { hashEvery: 1 });
          expect((yield* alone.read(World)).hash()).toBe(
            (yield* app.read(World)).hash()
          );
        })
    );
  });
});
