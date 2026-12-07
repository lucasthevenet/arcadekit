import { describe, expect, it } from "@effect/vitest";
import { App, Driver, Input, Seed, World } from "arcadekit";
import { Effect, Exit, Schema } from "effect";
import { TestClock } from "effect/testing";

import { CoinGame, DELTA, HZ } from "../../arcadekit/test/coinGame.ts";
import { Lobby, Room, Session } from "../src/index.ts";
import { players } from "./peers.ts";

const Settings = Schema.Struct({ map: Schema.String });

/** Steps the hub, and lets each lobby read what arrived. */
const wait = Effect.fnUntraced(function* (hub: Room.Hub, steps = 10) {
  for (let i = 0; i < steps; i++) {
    hub.step();
    yield* TestClock.adjust("20 millis");
  }
});

/**
 * One match, on channels named after it, in rooms the peers stay in: agree
 * in a lobby, play, and go back to the menu.
 */
const match = (
  hub: Room.Hub,
  rooms: readonly Room.Room[],
  name: string,
  tail: number
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const lobbies = yield* Effect.forEach(rooms, (room) =>
        Lobby.join(room, {
          channel: name,
          players: rooms.length,
          settings: Settings,
        })
      );
      yield* lobbies[0]!.set({ map: "dunes" });
      yield* wait(hub);
      for (const lobby of lobbies) {
        yield* lobby.ready();
      }
      yield* wait(hub);
      const seats = yield* Effect.forEach(lobbies, (lobby) =>
        Effect.gen(function* () {
          const start = yield* lobby.start;
          const source = Input.makeManualSource();
          const session = yield* Session.make(CoinGame, {
            me: start.me,
            others: start.others,
            hz: HZ,
            hashEvery: 1,
            ahead: 4,
          }).pipe(
            Seed.withSeed(start.seed),
            Effect.provide(Input.layer(source))
          );
          const connected = yield* Effect.acquireRelease(
            lobby.connect(session),
            (made) => made.close
          );
          return {
            name: lobby.me,
            app: session.app,
            session,
            connected,
            world: yield* session.app.read(World),
            hashes: [] as number[],
            source,
          };
        })
      );
      const act = players(29);
      const steps = seats.map((seat) => Driver.fixedStep(seat.connected));
      const failures: unknown[] = [];
      for (let i = 0; i < 120; i++) {
        hub.step();
        for (const [at, seat] of seats.entries()) {
          if (i < 80) {
            yield* act(seat);
          }
          // The last peer plays `tail` ticks more than the first: it is still
          // in its match when the first goes back to the menu.
          if (at === 0 && i >= 120 - tail) {
            continue;
          }
          const exit = yield* Effect.exit(steps[at]!(DELTA));
          if (Exit.isFailure(exit)) {
            failures.push(exit.cause);
          }
        }
      }
      // To the same tick, the one behind first, with every message in.
      const [one, two] = seats as [(typeof seats)[0], (typeof seats)[0]];
      for (
        let i = 0;
        i < 100 &&
        (one.app.time.tick !== two.app.time.tick ||
          one.session.confirmed < one.app.time.tick);
        i++
      ) {
        hub.step();
        yield* (
          one.app.time.tick <= two.app.time.tick ? one : two
        ).connected.tick();
      }
      return {
        failures,
        drifted: seats.map((seat) => seat.session.drifted?._tag),
        hashes: seats.map((seat) => seat.world.hash()),
        ticks: seats.map((seat) => seat.app.time.tick),
      };
    })
  );

describe("a room a program joins while its game runs", () => {
  it.effect(
    "holds two matches, each on channels of its own, with a local game before, between and after them",
    () =>
      Effect.gen(function* () {
        const hub = Room.makeHub({ delay: { min: 0, max: 3 }, seed: 3 });
        // The game the program runs from its first frame: the menu, free play.
        const menu = yield* Effect.acquireRelease(
          App.make(CoinGame, {}).pipe(
            Seed.withSeed(1),
            Effect.provide(Input.layer(Input.makeManualSource()))
          ),
          (made) => made.close
        );
        for (let i = 0; i < 30; i++) {
          yield* menu.tick(DELTA);
        }
        // The players go online from the menu, and stay in the room.
        const rooms = [yield* hub.join("ada"), yield* hub.join("grace")];

        const first = yield* match(hub, rooms, "first", 6);
        for (let i = 0; i < 30; i++) {
          yield* menu.tick(DELTA);
        }
        const second = yield* match(hub, rooms, "second", 0);
        for (let i = 0; i < 30; i++) {
          yield* menu.tick(DELTA);
        }

        for (const played of [first, second]) {
          expect(played.failures).toEqual([]);
          expect(played.drifted).toEqual([undefined, undefined]);
          expect(played.ticks[0]).toBeGreaterThan(100);
          expect(played.ticks[1]).toBe(played.ticks[0]);
          expect(played.hashes[1]).toBe(played.hashes[0]);
        }
        // The second match is a game of its own, from a seed of its own.
        expect(second.hashes[0]).not.toBe(first.hashes[0]);
        expect(menu.time.tick).toBe(90);
        expect(rooms.map((room) => room.members)).toEqual([
          ["ada", "grace"],
          ["ada", "grace"],
        ]);
      })
  );
});
