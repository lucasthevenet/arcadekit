import { describe, expect, it } from "@effect/vitest";
import { App, Driver, Input, Seed, World } from "arcadekit";
import { Effect, Exit, Scope } from "effect";

import { CoinGame, DELTA, HZ } from "../../arcadekit/test/coinGame.ts";
import { Hub, Room, Session } from "../src/index.ts";
import { players } from "./peers.ts";

/**
 * A player's seat in a match of the coin game, on a channel of its own in a
 * room it stays in, connected for the scope.
 */
const seat = (
  room: Room.Room,
  others: readonly string[],
  channel: string,
  seed: number
) =>
  Effect.gen(function* () {
    const source = Input.makeManualSource();
    const session = yield* Session.make(CoinGame, {
      me: room.me,
      others,
      hz: HZ,
      hashEvery: 1,
      ahead: 4,
    }).pipe(Seed.withSeed(seed), Effect.provide(Input.layer(source)));
    const connected = yield* Effect.acquireRelease(
      Session.connect(session, room, { channel }),
      (made) => made.close
    );
    return {
      name: room.me,
      app: session.app,
      session,
      connected,
      world: yield* session.app.read(World),
      hashes: [] as number[],
      source,
    };
  });
type Seat = Effect.Success<ReturnType<typeof seat>>;

/** Steps two seats to the same tick, the one behind first, with every message in. */
const evened = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  one: Seat,
  two: Seat
) {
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
});

/**
 * One match, on a channel named after it, in rooms the peers stay in: play,
 * and go back to the menu.
 */
const match = (
  hub: Hub.Hub,
  rooms: readonly Room.Room[],
  name: string,
  seed: number,
  tail: number
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const names = rooms.map((room) => room.me);
      const seats = yield* Effect.forEach(rooms, (room) =>
        seat(
          room,
          names.filter((one) => one !== room.me),
          name,
          seed
        )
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
      yield* evened(hub, seats[0]!, seats[1]!);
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
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 3 });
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

        const first = yield* match(hub, rooms, "first", 1, 6);
        for (let i = 0; i < 30; i++) {
          yield* menu.tick(DELTA);
        }
        const second = yield* match(hub, rooms, "second", 2, 0);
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

  it.effect(
    "begins the next match on channels of its own while a peer still plays the last",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 3 });
        const [ada, grace, edsger] = [
          yield* hub.join("ada"),
          yield* hub.join("grace"),
          yield* hub.join("edsger"),
        ];
        // Ada and grace play "m1". Grace goes back to the menu when this
        // scope closes, and ada stays in the match, its session's channel
        // open.
        const graceInM1 = yield* Scope.make();
        const adaSeat = yield* seat(ada, ["grace"], "m1", 1);
        const graceSeat = yield* seat(grace, ["ada"], "m1", 1).pipe(
          Scope.provide(graceInM1)
        );
        const act = players(29);
        const adaStep = Driver.fixedStep(adaSeat.connected);
        const failures: unknown[] = [];
        const adaPlays = Effect.gen(function* () {
          yield* act(adaSeat);
          const exit = yield* Effect.exit(adaStep(DELTA));
          if (Exit.isFailure(exit)) {
            failures.push(exit.cause);
          }
        });
        const graceStep = Driver.fixedStep(graceSeat.connected);
        for (let i = 0; i < 40; i++) {
          hub.step();
          yield* adaPlays;
          yield* act(graceSeat);
          yield* graceStep(DELTA);
        }
        yield* Scope.close(graceInM1, Exit.void);

        // Grace and edsger play "m2", while ada plays on in "m1".
        const seats = [
          yield* seat(grace, ["edsger"], "m2", 2),
          yield* seat(edsger, ["grace"], "m2", 2),
        ];
        const steps = seats.map((seat) => Driver.fixedStep(seat.connected));
        for (let i = 0; i < 120; i++) {
          hub.step();
          yield* adaPlays;
          for (const [at, seat] of seats.entries()) {
            if (i < 80) {
              yield* act(seat);
            }
            const exit = yield* Effect.exit(steps[at]!(DELTA));
            if (Exit.isFailure(exit)) {
              failures.push(exit.cause);
            }
          }
        }
        const [graceNext, edsgerNext] = seats as [Seat, Seat];
        yield* evened(hub, graceNext, edsgerNext);
        expect(failures).toEqual([]);
        expect(seats.map((seat) => seat.session.drifted)).toEqual([
          undefined,
          undefined,
        ]);
        expect(graceNext.app.time.tick).toBeGreaterThan(100);
        expect(edsgerNext.app.time.tick).toBe(graceNext.app.time.tick);
        expect(edsgerNext.world.hash()).toBe(graceNext.world.hash());
        // Ada heard nothing of "m2": she waits for grace in "m1".
        expect(adaSeat.session.drifted).toBeUndefined();
        expect(adaSeat.connected.away).toEqual(["grace"]);
      })
  );
});
