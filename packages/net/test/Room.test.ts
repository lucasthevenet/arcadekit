import { describe, expect, it } from "@effect/vitest";
import { App, Driver, Input, Seed, World } from "arcadekit";
import { Effect, Exit, Schema } from "effect";
import { TestClock } from "effect/testing";

import { CoinGame, DELTA, HZ } from "../../arcadekit/test/coinGame.ts";
import { Lobby, Session, Transport } from "../src/index.ts";
import { players } from "./peers.ts";

const Settings = Schema.Struct({ map: Schema.String });

const wait = Effect.fnUntraced(function* (hub: Transport.Hub, steps = 10) {
  for (let i = 0; i < steps; i++) {
    hub.step();
    yield* TestClock.adjust("20 millis");
  }
});

/** One match: join the room at runtime, agree, play, and leave the room. */
const match = (hub: Transport.Hub, names: readonly string[], tail: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const lobbies = [];
      for (const me of names) {
        lobbies.push(
          yield* Lobby.join({
            me,
            players: names.length,
            settings: Settings,
          }).pipe(Effect.provide(Transport.layer(hub.port(me))))
        );
      }
      yield* lobbies[0]!.set({ map: "dunes" });
      yield* wait(hub);
      for (const lobby of lobbies) yield* lobby.ready();
      yield* wait(hub);
      const seats = [];
      for (const lobby of lobbies) {
        const start = yield* lobby.start;
        const source = Input.makeManualSource();
        const session = yield* Session.make(CoinGame, {
          me: start.me,
          others: start.others,
          hz: HZ,
          hashEvery: 1,
          ahead: 4,
        }).pipe(Seed.withSeed(start.seed), Effect.provide(Input.layer(source)));
        const connected = yield* Effect.acquireRelease(
          lobby.connect(session),
          (made) => made.close
        );
        seats.push({
          name: lobby.me,
          app: session.app,
          session,
          connected,
          world: yield* session.app.read(World),
          hashes: [] as number[],
          source,
        });
      }
      const act = players(29);
      const steps = seats.map((seat) => Driver.fixedStep(seat.connected));
      const failures: unknown[] = [];
      for (let i = 0; i < 120; i++) {
        hub.step();
        for (const [at, seat] of seats.entries()) {
          if (i < 80) yield* act(seat);
          // The last peer plays `tail` ticks more than the first: it is still
          // in its match when the first goes back to the menu.
          if (at === 0 && i >= 120 - tail) continue;
          const exit = yield* Effect.exit(steps[at]!(DELTA));
          if (Exit.isFailure(exit)) failures.push(exit.cause);
        }
      }
      return {
        failures,
        drifted: seats.map((seat) => seat.session.drifted?._tag),
        hashes: seats.map((seat) => seat.world.hash()),
        ticks: seats.map((seat) => seat.app.time.tick),
      };
    })
  );

describe("menu first", () => {
  it.effect(
    "a local game runs, then the player goes online and back, twice",
    () =>
      Effect.gen(function* () {
        const hub = Transport.makeHub({ delay: { min: 0, max: 3 }, seed: 3 });
        // The game the program runs from its first frame: the menu, free play.
        const menu = yield* Effect.acquireRelease(
          App.make(CoinGame, {}).pipe(
            Seed.withSeed(1),
            Effect.provide(Input.layer(Input.makeManualSource()))
          ),
          (made) => made.close
        );
        for (let i = 0; i < 30; i++) yield* menu.tick(DELTA);

        const first = yield* match(hub, ["ada", "grace"], 6);
        console.log("FIRST", JSON.stringify(first), "in flight", hub.inFlight);
        for (let i = 0; i < 30; i++) yield* menu.tick(DELTA);
        const second = yield* match(hub, ["ada", "grace"], 0);

        console.log(
          JSON.stringify({ first, second, menu: menu.time.tick }, null, 1)
        );
        expect(first.drifted).toEqual([undefined, undefined]);
        expect(second.drifted).toEqual([undefined, undefined]);
        expect(second.failures).toEqual([]);
      })
  );
});
