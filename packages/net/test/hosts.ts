/**
 * Peers of a game of coins a host orders, for tests: the host, peers that
 * join it over rooms changed on their way, and where each stands.
 */
import { expect } from "@effect/vitest";
import { Input, Seed, World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Cause, Effect, Exit } from "effect";
import type { Scope } from "effect";
import { TestClock } from "effect/testing";

import {
  CoinGame,
  Drop,
  Fire,
  HZ,
  Tip,
} from "../../arcadekit/test/coinGame.ts";
import type { Parts } from "../../arcadekit/test/coinGame.ts";
import { Hub, Message, Relay, Room, Session } from "../src/index.ts";
import { FRAME } from "../src/Session/frame.ts";

/** A connection to a game of coins a host orders, the host's or a peer's. */
export type Coins = Session.Connected<Parts["e"], Parts["hu"], Session.Dropped>;

/**
 * A peer of a game a host orders, connected to the channel "arena" of its
 * room: the host, or a peer that joined it at the tick `start`, the tick of
 * the save it was made from.
 */
export interface Seat {
  readonly name: string;
  readonly start: number;
  readonly connected: Coins;
}

/** What arrives for a peer, changed on its way. */
export type Arrived = (said: Room.Said) => Effect.Effect<Room.Said>;

/** A room whose channels pass `arrived` each frame of what a peer said that arrives, to change it. */
export const changing = (room: Room.Room, arrived: Arrived): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: channel.send,
      receive: () =>
        Effect.flatMap(channel.receive(), (all) =>
          Effect.forEach(
            all,
            (one): Effect.Effect<Room.Said | Message.Notice> =>
              "bytes" in one ? arrived(one) : Effect.succeed(one)
          )
        ),
    })),
});

/**
 * A room whose channels hand `Relay.forward`, with a relay's default options,
 * each frame they send in the envelope the room sends it in, and add to
 * `refused` what the relay would refuse.
 */
export const relayed = (room: Room.Room, refused: string[]): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) =>
        Effect.gen(function* () {
          const envelope = yield* Effect.orDie(
            Message.encodeEnvelope({
              from: room.me,
              ...(options?.to === undefined ? {} : { to: options.to }),
              channel: name,
              toggles: 1,
              bytes,
            })
          );
          const me = { room: "blue", peer: room.me };
          if (Exit.isFailure(Relay.forward(me, envelope, [me]))) {
            refused.push(`${room.me}: ${envelope.length} bytes`);
          }
          return yield* channel.send(bytes, options);
        }),
    })),
});

/** A room whose channels add the bytes of each frame they send to `sent`, by its peer. */
export const counting = (
  room: Room.Room,
  sent: Map<string, number>
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) =>
        Effect.suspend(() => {
          sent.set(room.me, (sent.get(room.me) ?? 0) + bytes.length);
          return channel.send(bytes, options);
        }),
    })),
});

/** A room whose channels add to `over` each frame they send that takes more than `FRAME` bytes. */
export const framed = (room: Room.Room, over: string[]): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) =>
        Effect.suspend(() => {
          if (bytes.length > FRAME) {
            over.push(`${room.me}: ${bytes.length} bytes`);
          }
          return channel.send(bytes, options);
        }),
    })),
});

/**
 * A room whose channels bring one frame in four that arrives twice, and hold
 * one in three back for one to four receives, as `dice` say: or one in two
 * for one to `hold` receives.
 */
export const unsteady = (
  room: Room.Room,
  dice: Rng,
  hold?: number
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => {
      let receives = 0;
      let held: { readonly at: number; readonly said: Room.Said }[] = [];
      return {
        send: channel.send,
        receive: () =>
          Effect.map(channel.receive(), (all) => {
            receives++;
            const now: (Room.Said | Message.Notice)[] = [];
            for (const one of all) {
              if (!("bytes" in one)) {
                now.push(one);
                continue;
              }
              for (
                let copies = dice.int(0, 3) === 0 ? 2 : 1;
                copies > 0;
                copies--
              ) {
                if (
                  hold === undefined
                    ? dice.int(0, 2) === 0
                    : dice.int(0, 1) === 0
                ) {
                  held.push({
                    at: receives + dice.int(1, hold ?? 4),
                    said: one,
                  });
                } else {
                  now.push(one);
                }
              }
            }
            const due = held.filter(({ at }) => at <= receives);
            held = held.filter(({ at }) => at > receives);
            return [...now, ...due.map(({ said }) => said)];
          }),
      };
    }),
});

/** A room whose channels lose each frame that arrives that `lose` says to. */
export const losing = (
  room: Room.Room,
  lose: (said: Room.Said) => boolean
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: channel.send,
      receive: () =>
        Effect.map(channel.receive(), (all) =>
          all.filter((one) => !("bytes" in one) || !lose(one))
        ),
    })),
});

/**
 * A room whose channels hand what arrives on each receive with its frames
 * the other way round, last first, after what the room says of who comes and
 * goes.
 */
export const reversing = (room: Room.Room): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: channel.send,
      receive: () =>
        Effect.map(channel.receive(), (all) => [
          ...all.filter((one) => !("bytes" in one)),
          ...all.filter((one) => "bytes" in one).toReversed(),
        ]),
    })),
});

/** A room whose channels add each frame they send to `said`, as they send it. */
export const saying = (room: Room.Room, said: Uint8Array[]): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) =>
        Effect.suspend(() => {
          said.push(bytes);
          return channel.send(bytes, options);
        }),
    })),
});

/** A room whose channels add each frame they send one peer alone to `said`, with its name. */
export const aside = (
  room: Room.Room,
  said: { readonly to: string; readonly bytes: Uint8Array }[]
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) =>
        Effect.suspend(() => {
          if (options?.to !== undefined) {
            said.push({ to: options.to, bytes });
          }
          return channel.send(bytes, options);
        }),
    })),
});

/** Rooms peers join, and a step of what is on its way between them. */
export type Rooms = Pick<Hub.Hub, "join" | "step">;

/** How `seated` seats its peers. */
export interface Seating {
  readonly awayFor?: number;
  /** What arrives for one peer, changed: by name. */
  readonly arrived?: Readonly<Record<string, Arrived>>;
  /** Where to add each frame a relay would refuse, if anywhere. */
  readonly refused?: string[];
  /** The channel they play on: "arena" by default. */
  readonly channel?: string;
  /** The peers to seat, the host among them: every one by default. */
  readonly seats?: readonly string[];
  /** Where to add the bytes each peer sends, by name, if anywhere. */
  readonly sent?: Map<string, number>;
  /** What each peer's room is changed into, if anything. */
  readonly around?: (room: Room.Room) => Room.Room;
  /**
   * How many ticks each peer that joins runs past the turns it has: 0, none,
   * by default, so that each runs the host's turns alone.
   */
  readonly ahead?: number;
}

/** The room `name` joins, changed as `options` say. */
export const roomOf = Effect.fnUntraced(function* (
  rooms: Pick<Rooms, "join">,
  name: string,
  options: Seating
) {
  const joined = yield* rooms.join(name);
  const counted =
    options.sent === undefined ? joined : counting(joined, options.sent);
  const relaying =
    options.refused === undefined ? counted : relayed(counted, options.refused);
  const arrived = options.arrived?.[name];
  const changed =
    arrived === undefined ? relaying : changing(relaying, arrived);
  return options.around?.(changed) ?? changed;
});

/** The host of the coin game, named `name`, in a room `rooms` joins. */
export const hosting = (
  rooms: Pick<Rooms, "join">,
  name: string,
  options: Seating = {}
): Effect.Effect<Coins, never, Scope.Scope> =>
  Effect.gen(function* () {
    return yield* Session.host(CoinGame, yield* roomOf(rooms, name, options), {
      channel: options.channel ?? "arena",
      hz: HZ,
      hashEvery: 1,
      ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
    }).pipe(
      Seed.withSeed(5),
      Effect.provide(Input.layer(Input.makeManualSource()))
    );
  });

/** Joins the coin game `host` orders as `name`, in a room `rooms` joins. */
export const joining = (
  rooms: Pick<Rooms, "join">,
  name: string,
  host: string,
  options: Seating & { readonly watch?: boolean } = {}
) =>
  Effect.gen(function* () {
    return yield* Session.join(CoinGame, yield* roomOf(rooms, name, options), {
      channel: options.channel ?? "arena",
      host,
      hz: HZ,
      hashEvery: 1,
      ahead: options.ahead ?? 0,
      ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
      ...(options.watch === undefined ? {} : { watch: options.watch }),
    }).pipe(Effect.provide(Input.layer(Input.makeManualSource())));
  });

/** A connection to some game, which a test ticks, dying on what it fails with. */
export interface Ticking {
  readonly tick: () => Effect.Effect<boolean, { readonly _tag: string }>;
}

/** What `exit` failed with, or undefined when it succeeded. */
export const failure = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

/** A join that is done: what it was done with, and the step it was done at. */
export interface Done<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly step: number;
}

/**
 * Steps `rooms`, then ticks `ticking` and moves the clock a tick's time,
 * until each of `joins` is done, and returns how each was, in their order.
 * `before` runs before each step. It dies when some aren't done within
 * `steps`.
 */
export const until = Effect.fnUntraced(function* <A, E>(
  rooms: Pick<Rooms, "step">,
  ticking: readonly Ticking[],
  joins: readonly Effect.Effect<A, E, Scope.Scope>[],
  options: {
    readonly steps?: number;
    readonly before?: (step: number) => void;
  } = {}
) {
  const steps = options.steps ?? 1_000;
  let now = 0;
  const done = new Map<number, Done<A, E>>();
  for (const [at, join] of joins.entries()) {
    yield* Effect.forkChild(
      Effect.flatMap(Effect.exit(join), (exit) =>
        Effect.sync(() => done.set(at, { exit, step: now }))
      )
    );
  }
  yield* Effect.yieldNow;
  for (; done.size < joins.length; now++) {
    if (now === steps) {
      return yield* Effect.die(
        new Error(`${joins.length - done.size} not done in ${steps} steps`)
      );
    }
    options.before?.(now);
    rooms.step();
    for (const connected of ticking) {
      yield* Effect.orDie(connected.tick());
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
  return joins.map((_, at) => done.get(at)!);
});

/**
 * Peers of the coin game: `host`, which begins it, and each other of `names`
 * that joins it, in a room `rooms` joins. Each is at the host's tick when it
 * returns, which ticked as they joined while the clock moved.
 */
export const seated = (
  rooms: Rooms,
  names: readonly string[],
  host: string,
  options: Seating = {}
): Effect.Effect<Seat[], never, Scope.Scope> =>
  Effect.gen(function* () {
    const ordering = yield* hosting(rooms, host, options);
    const others = (options.seats ?? names).filter((name) => name !== host);
    const done = yield* until(
      rooms,
      [ordering],
      others.map((name) => joining(rooms, name, host, options))
    ).pipe(Effect.orDie);
    const joined = yield* Effect.forEach(done, ({ exit }) =>
      Exit.isSuccess(exit)
        ? Effect.succeed(exit.value)
        : Effect.die(Cause.squash(exit.cause))
    );
    const seats = new Map<string, Seat>([
      [host, { name: host, start: 0, connected: ordering }],
    ]);
    for (const [at, name] of others.entries()) {
      const connected = joined[at]!;
      seats.set(name, { name, start: connected.app.time.tick, connected });
    }
    const all = (options.seats ?? names).map((name) => seats.get(name)!);
    yield* Effect.orDie(caughtUp(rooms, seats.get(host)!, all));
    return all;
  });

/** Steps the hub and then each of `seats`, `steps` times. */
export const play = Effect.fnUntraced(function* (
  hub: Pick<Rooms, "step">,
  seats: readonly Seat[],
  steps: number
) {
  for (let step = 0; step < steps; step++) {
    hub.step();
    for (const seat of seats) {
      yield* seat.connected.tick();
    }
  }
});

/** A room whose channels `opened` is handed as they open. */
export const opening = (
  room: Room.Room,
  opened: (channel: Room.Channel) => void
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.tap(room.channel(name), (channel) =>
      Effect.sync(() => opened(channel))
    ),
});

/** Each seat's player does something at random, now and then. */
export const players = (seed: number) => {
  const dice = new Rng(seed);
  return Effect.fnUntraced(function* (seat: Seat) {
    const roll = dice.int(1, 20);
    if (roll === 1) {
      yield* seat.connected.app.enqueue(Fire, {});
    } else if (roll === 2) {
      yield* seat.connected.app.enqueue(Drop, {
        by: "ada",
        value: dice.int(1, 9),
      });
    } else if (roll === 3) {
      yield* seat.connected.app.enqueue(Tip, { amount: 1 });
    }
    return roll <= 3;
  });
};

/** Steps the hub and every peer but the host until each is at the host's tick. */
export const caughtUp = Effect.fnUntraced(function* (
  hub: Pick<Rooms, "step">,
  host: Seat,
  seats: readonly Seat[]
) {
  const goal = host.connected.app.time.tick;
  for (
    let i = 0;
    i < 100 && seats.some((seat) => seat.connected.app.time.tick < goal);
    i++
  ) {
    hub.step();
    for (const seat of seats) {
      if (seat !== host) {
        yield* seat.connected.tick();
      }
    }
  }
});

export const hashOf = (seat: Seat) =>
  Effect.map(seat.connected.app.read(World), (world) => world.hash());

/** Where a peer stands: its tick, its world's hash, its log, and its drift. */
export interface Standing {
  readonly name: string;
  readonly start: number;
  readonly tick: number;
  readonly hash: number;
  readonly log: readonly Action.LogEntry[];
  readonly drifted: unknown;
}

export const standing = Effect.fnUntraced(function* (seat: Seat) {
  return {
    name: seat.name,
    start: seat.start,
    tick: seat.connected.app.time.tick,
    hash: yield* hashOf(seat),
    log: seat.connected.app.actionLog,
    drifted: seat.connected.drifted,
  } satisfies Standing;
});

/** Where the host and each of `seats` stand. */
export const stand = Effect.fnUntraced(function* (
  host: Seat,
  seats: readonly Seat[]
) {
  return [
    yield* standing(host),
    yield* Effect.forEach(seats, standing),
  ] as const;
});

/**
 * Checks that every peer is at the host's tick, with its world, and with its
 * log from the tick it came in at.
 */
export const expectSameAsHost = ([host, peers]: readonly [
  Standing,
  readonly Standing[],
]): void => {
  for (const peer of peers) {
    expect(peer).toEqual({
      ...host,
      name: peer.name,
      start: peer.start,
      log: host.log.filter((entry) => entry.tick >= peer.start),
      drifted: undefined,
    });
  }
};
