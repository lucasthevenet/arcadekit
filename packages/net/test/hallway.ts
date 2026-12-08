/**
 * A game for tests that counts who comes and goes through the kit's
 * `Session.Joined` and `Session.Left`, and its peers: its host, peers that
 * join it, and where each stands.
 */
import { expect } from "@effect/vitest";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Seed,
  Singleton,
  World,
} from "arcadekit";
import { Effect, Exit, Schema } from "effect";
import type { Scope } from "effect";

import { Session } from "../src/index.ts";
import { failure, until } from "./hosts.ts";
import type { Rooms } from "./hosts.ts";

/** Who is in the hall, as its handlers of the kit's actions count them. */
export const Hall = Singleton.define(
  "j/Hall",
  { in: Field.i32, came: Field.i32, went: Field.i32, vanished: Field.i32 },
  { in: 0, came: 0, went: 0, vanished: 0 }
);
/** A pebble on the floor: a game's data to make its save grow. */
export const Pebble = Component.define("j/Pebble", { value: Field.i32 });
/** Lays `count` pebbles on the floor. */
export const Pile = Action.define("j/Pile", {
  payload: Schema.Struct({ count: Schema.Int }),
});
/** Adds to the hall's count of taps, from whoever issued it. */
export const Tap = Action.define("j/Tap", {
  payload: Schema.Struct({ value: Schema.Int }),
});
export const Taps = Singleton.define("j/Taps", { sum: Field.i32 }, { sum: 0 });

export const came = Action.handler(Session.Joined, function* () {
  const hall = yield* Singleton.Write(Hall);
  hall.in += 1;
  hall.came += 1;
});
export const went = Action.handler(Session.Left, function* ({ vanished }) {
  const hall = yield* Singleton.Write(Hall);
  hall.in -= 1;
  hall.went += 1;
  hall.vanished += vanished ? 1 : 0;
});
export const pile = Action.handler(Pile, function* ({ count }) {
  const spawns = yield* Commands.spawns(Pebble);
  for (let at = 0; at < count; at++) {
    spawns.spawn(Pebble.of({ value: at }));
  }
});
export const tap = Action.handler(Tap, function* ({ value }) {
  (yield* Singleton.Write(Taps)).sum += value;
});

/** A game that counts who comes and goes. */
export const Hallway = App.define({
  handlers: [came, went, pile, tap] as const,
});

export const HZ = 30;

/** How peers of the hallway are seated. */
export interface Seating {
  readonly awayFor?: number;
  readonly plays?: boolean;
  readonly watch?: boolean;
  /**
   * How many ticks a peer that joins runs past the turns it has: 0, none, by
   * default, so that it runs the host's turns alone.
   */
  readonly ahead?: number;
}

/** The host of the hallway, named `name`, in a room `rooms` joins. */
export const hosting = (
  rooms: Pick<Rooms, "join">,
  name: string,
  options: Seating = {}
) =>
  Effect.gen(function* () {
    return yield* Session.host(Hallway, yield* rooms.join(name), {
      channel: "hall",
      hz: HZ,
      hashEvery: 1,
      ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
      ...(options.plays === undefined ? {} : { plays: options.plays }),
    }).pipe(Seed.withSeed(5));
  });

/** Joins the hallway `host` orders as `name`, in a room `rooms` joins. */
export const joining = (
  rooms: Pick<Rooms, "join">,
  name: string,
  host: string,
  options: Seating = {}
) =>
  Effect.gen(function* () {
    return yield* Session.join(Hallway, yield* rooms.join(name), {
      channel: "hall",
      host,
      hz: HZ,
      hashEvery: 1,
      ahead: options.ahead ?? 0,
      ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
      ...(options.watch === undefined ? {} : { watch: options.watch }),
    });
  });

/** A connection to the hallway, the host's or a peer's. */
export type Walker = Effect.Success<ReturnType<typeof joining>>;

/**
 * Joins the hallway as each of `names`, while `rooms` step and `ticking`
 * tick, and returns each connection, in their order: it dies on any that
 * fails.
 */
export const entered = (
  rooms: Rooms,
  ticking: readonly Walker[],
  host: string,
  names: readonly string[],
  options: Seating = {}
): Effect.Effect<Walker[], never, Scope.Scope> =>
  Effect.gen(function* () {
    const done = yield* until(
      rooms,
      ticking,
      names.map((name) => joining(rooms, name, host, options))
    );
    return yield* Effect.forEach(done, ({ exit }) =>
      Exit.isSuccess(exit)
        ? Effect.succeed(exit.value)
        : Effect.die(failure(exit))
    );
  });

/** Steps `rooms` and then ticks each of `walkers`, `steps` times. */
export const walk = Effect.fnUntraced(function* (
  rooms: Pick<Rooms, "step">,
  walkers: readonly Walker[],
  steps: number
) {
  for (let step = 0; step < steps; step++) {
    rooms.step();
    for (const walker of walkers) {
      yield* Effect.orDie(walker.tick());
    }
  }
});

/**
 * Steps `rooms` and every one of `walkers` but `host` until each is sure of
 * every tick before the host's: at its tick, for one that runs no tick past
 * the turns it has.
 */
export const level = Effect.fnUntraced(function* (
  rooms: Pick<Rooms, "step">,
  host: Walker,
  walkers: readonly Walker[]
) {
  const goal = host.app.time.tick;
  for (
    let step = 0;
    step < 200 && walkers.some((walker) => walker.confirmed < goal);
    step++
  ) {
    rooms.step();
    for (const walker of walkers) {
      if (walker !== host) {
        yield* Effect.orDie(walker.tick());
      }
    }
  }
});

/** Where a walker stands: its tick, its world's hash, its log and its drift. */
export const where = Effect.fnUntraced(function* (walker: Walker) {
  return {
    tick: walker.app.time.tick,
    hash: (yield* walker.app.read(World)).hash(),
    log: walker.app.actionLog,
    drifted: walker.drifted,
  };
});

/**
 * Where the host and `peer` stand, the host's log from the tick of the save
 * the peer was made from, `start`, for `expectAsHost`.
 */
export const beside = Effect.fnUntraced(function* (
  host: Walker,
  peer: Walker,
  start: number
) {
  const theirs = yield* where(host);
  return {
    host: {
      ...theirs,
      log: theirs.log.filter((entry) => entry.tick >= start),
    },
    peer: yield* where(peer),
  };
});

/** Checks that a peer is at the host's tick, with its world and its log. */
export const expectAsHost = ({
  host,
  peer,
}: Effect.Success<ReturnType<typeof beside>>): void => {
  expect(peer).toEqual({ ...host, drifted: undefined });
};

/**
 * What of a log a peer is sure of, sure of every tick before `confirmed`:
 * the actions of those ticks, and the hash checks up to it, each of the game
 * as it was after the tick before.
 */
export const sureOf = (
  log: readonly Action.LogEntry[],
  confirmed: number
): Action.LogEntry[] =>
  log.filter((entry) =>
    Action.isHashCheck(entry) ? entry.tick <= confirmed : entry.tick < confirmed
  );

/**
 * What the host and a peer that may run past it are sure of: the host of
 * every tick it ran, from the tick of the save the peer was made from,
 * `start`, and the peer as far as its `confirmed`, for `expectSureAsHost`.
 */
export const sureBeside = (host: Walker, peer: Walker, start: number) => ({
  host: {
    confirmed: host.app.time.tick,
    log: sureOf(
      host.app.actionLog.filter((entry) => entry.tick >= start),
      host.app.time.tick
    ),
    drifted: undefined,
  },
  peer: {
    confirmed: peer.confirmed,
    log: sureOf(peer.app.actionLog, peer.confirmed),
    drifted: peer.drifted,
  },
});

/**
 * Checks that a peer is sure of every tick up to the host's, and ran each as
 * the host did: its log is the host's up to there, with a hash check on each
 * tick that says its world was the host's.
 */
export const expectSureAsHost = ({
  host,
  peer,
}: ReturnType<typeof sureBeside>): void => {
  expect(peer).toEqual(host);
};

/** The names of the peers the kit's `name` came from, in the order of a log. */
export const kit = (log: readonly Action.LogEntry[], name: string) =>
  log.flatMap((entry) =>
    "name" in entry && entry.name === name ? [entry.from] : []
  );
