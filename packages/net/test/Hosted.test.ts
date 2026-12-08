/**
 * Sessions ordered by a host: each peer sends its host alone what its player
 * issued, and the host runs each tick and sends every peer what it held.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Input, Replay, Seed, Singleton, World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Cause, Effect, Exit } from "effect";
import type { Scope } from "effect";

import { thrown } from "../../arcadekit/test/checks.ts";
import {
  CoinGame,
  Drop,
  Fire,
  HZ,
  Purse,
  Tip,
  Whisper,
  moves,
} from "../../arcadekit/test/coinGame.ts";
import type { Parts } from "../../arcadekit/test/coinGame.ts";
import {
  Drift,
  Hub,
  Lobby,
  Message,
  Relay,
  Room,
  Session,
} from "../src/index.ts";
import { FRAME, playedLength, turnLength } from "../src/Session/frame.ts";
import { PLAYED_HEAD, headOf, sizeOf } from "../src/Session/host.ts";

/** A peer of a game a host orders, connected to the channel "arena" of its room. */
interface Seat {
  readonly name: string;
  readonly session: Session.Hosted<Parts["e"], Parts["hu"]>;
  readonly connected: Session.Connected<Parts["e"], Parts["hu"]>;
}

/** What arrives for a peer, changed on its way. */
type Arrived = (said: Room.Said) => Effect.Effect<Room.Said>;

/** A room whose channels pass `arrived` each frame of what a peer said that arrives, to change it. */
const changing = (room: Room.Room, arrived: Arrived): Room.Room => ({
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
const relayed = (room: Room.Room, refused: string[]): Room.Room => ({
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

/**
 * A wire for each peer that brings every frame to each other peer twice,
 * each after 0 to 5 steps drawn from `seed`.
 */
const twice = (seed: number) => {
  const dice = new Rng(seed);
  let now = 0;
  let flights: { at: number; to: string; data: Uint8Array }[] = [];
  const ears = new Map<string, (data: string | Uint8Array) => void>();
  return {
    wire: (me: string): Room.Wire => ({
      send(data) {
        for (const to of ears.keys()) {
          if (to !== me) {
            flights.push({ at: now + dice.int(0, 5), to, data });
            flights.push({ at: now + dice.int(0, 5), to, data });
          }
        }
      },
      listen(onData) {
        ears.set(me, onData);
        return () => {
          ears.delete(me);
        };
      },
    }),
    /** Advances a step: what is due arrives, and what it answers too. */
    step() {
      now++;
      for (
        let due = flights.filter((flight) => flight.at <= now);
        due.length > 0;
        due = flights.filter((flight) => flight.at <= now)
      ) {
        flights = flights.filter((flight) => flight.at > now);
        for (const { to, data } of due) {
          ears.get(to)?.(data);
        }
      }
    },
  };
};

/**
 * A room whose channels bring one frame in four that arrives twice, and hold
 * one in three back for one to four receives, as `dice` say.
 */
const unsteady = (room: Room.Room, dice: Rng): Room.Room => ({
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
                if (dice.int(0, 2) === 0) {
                  held.push({ at: receives + dice.int(1, 4), said: one });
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

/** A room whose channels add the bytes of each frame they send to `sent`, by its peer. */
const counting = (room: Room.Room, sent: Map<string, number>): Room.Room => ({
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

/** Peers of the coin game, which `host` orders, each in a room `rooms` joins. */
const seated = (
  rooms: Pick<Hub.Hub, "join">,
  names: readonly string[],
  host: string,
  options: {
    readonly awayFor?: number;
    /** What arrives for one peer, changed: by name. */
    readonly arrived?: Readonly<Record<string, Arrived>>;
    /** Where to add each frame a relay would refuse, if anywhere. */
    readonly refused?: string[];
    /** The channel they play on: "arena" by default. */
    readonly channel?: string;
    /** The peers to seat: every one by default. */
    readonly seats?: readonly string[];
    /** Where to add the bytes each peer sends, by name, if anywhere. */
    readonly sent?: Map<string, number>;
    /** What each peer's room is changed into, if anything. */
    readonly around?: (room: Room.Room) => Room.Room;
  } = {}
): Effect.Effect<Seat[], never, Scope.Scope> =>
  Effect.gen(function* () {
    const seats: Seat[] = [];
    for (const name of options.seats ?? names) {
      const session = yield* Session.make(CoinGame, {
        hashEvery: 1,
        me: name,
        others: names.filter((other) => other !== name),
        host,
        hz: HZ,
      }).pipe(
        Seed.withSeed(5),
        Effect.provide(Input.layer(Input.makeManualSource()))
      );
      const joined = yield* rooms.join(name);
      const counted =
        options.sent === undefined ? joined : counting(joined, options.sent);
      const relaying =
        options.refused === undefined
          ? counted
          : relayed(counted, options.refused);
      const arrived = options.arrived?.[name];
      const changed =
        arrived === undefined ? relaying : changing(relaying, arrived);
      const room = options.around?.(changed) ?? changed;
      const connected = yield* Session.connect(session, room, {
        channel: options.channel ?? "arena",
        ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
      });
      seats.push({ name, session, connected });
    }
    return seats;
  });

/** A peer of the coin game made with a host of its own choosing, or none. */
interface Misled {
  readonly name: string;
  readonly session:
    | Session.Session<Parts["e"], Parts["hu"]>
    | Session.Hosted<Parts["e"], Parts["hu"]>;
  readonly connected: Session.Connected<Parts["e"], Parts["hu"]>;
}

/**
 * Peers of the coin game, each made with the host `hosts` names for it, or
 * none: those of `seats`, every one by default.
 */
const misled = (
  hub: Hub.Hub,
  hosts: Readonly<Record<string, string | undefined>>,
  seats: readonly string[] = Object.keys(hosts)
): Effect.Effect<Misled[], never, Scope.Scope> =>
  Effect.gen(function* () {
    const names = Object.keys(hosts);
    const peers: Misled[] = [];
    for (const name of seats) {
      const host = hosts[name];
      const session = yield* Session.make(CoinGame, {
        hashEvery: 1,
        me: name,
        others: names.filter((other) => other !== name),
        ...(host === undefined ? {} : { host }),
        hz: HZ,
      }).pipe(
        Seed.withSeed(5),
        Effect.provide(Input.layer(Input.makeManualSource()))
      );
      const connected = yield* Session.connect(session, yield* hub.join(name), {
        channel: "arena",
      });
      peers.push({ name, session, connected });
    }
    return peers;
  });

/**
 * Steps the hub and then each of `peers` that hasn't failed, `steps` times,
 * and returns what each that failed failed with, by name.
 */
const playing = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  peers: readonly Misled[],
  steps: number
) {
  const failed: Record<string, unknown> = {};
  for (let step = 0; step < steps; step++) {
    hub.step();
    for (const peer of peers) {
      if (!(peer.name in failed)) {
        const exit = yield* Effect.exit(peer.connected.tick());
        if (Exit.isFailure(exit)) {
          failed[peer.name] = Cause.squash(exit.cause);
        }
      }
    }
  }
  return failed;
});

/** Where a peer of either kind stands: its tick, its world's hash, and its log. */
const where = Effect.fnUntraced(function* (peer: Misled) {
  return {
    tick: peer.session.app.time.tick,
    hash: (yield* peer.session.app.read(World)).hash(),
    log: peer.session.app.actionLog,
  };
});

/** Steps the hub and then each of `seats`, `steps` times. */
const play = Effect.fnUntraced(function* (
  hub: Hub.Hub,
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

/** The values of the drops a peer issued, as a log has them, in its order. */
const dropsBy = (log: readonly Action.LogEntry[], name: string) =>
  moves(log)
    .filter((entry) => entry.from === name && entry.name === Drop.name)
    .map((entry) => (entry.payload as typeof Drop.codec.Type).value);

/** A whisper `length` characters long that starts with its number. */
const whisper = (at: number, length: number): typeof Whisper.codec.Type => ({
  to: String(at).padEnd(length, "."),
});

/** The numbers of the whispers a peer issued, as a log has them, in its order. */
const whispersBy = (log: readonly Action.LogEntry[], name: string) =>
  moves(log)
    .filter((entry) => entry.from === name && entry.name === Whisper.name)
    .map((entry) =>
      Number.parseInt((entry.payload as typeof Whisper.codec.Type).to)
    );

/** A name as long as a relay lets a peer's be, 64 characters, most of 3 bytes. */
const long = (name: string) => name.padEnd(64, "€");

/** The name of a channel 1,024 bytes long, the longest a host's peers play on. */
const LONG_CHANNEL = `${"€".repeat(341)}a`;

/** The numbers from 0 up to `count`, but not it. */
const upTo = (count: number) => Array.from({ length: count }, (_, at) => at);

/**
 * The host and ada, peers of a game "mallory" plays, a peer that writes what
 * it sends itself; `send`, which sends the host whispers numbered from
 * `first`, of `lengths` characters, each in a frame of its own; and `step`,
 * which steps the hub and then the host and ada.
 */
const malloryOf = Effect.fnUntraced(function* () {
  const hub = Hub.make();
  const [host, ada] = (yield* seated(
    hub,
    ["arena", "ada", "mallory"],
    "arena",
    {
      seats: ["arena", "ada"],
    }
  )) as [Seat, Seat];
  const mallory = yield* (yield* hub.join("mallory")).channel("arena");
  return {
    host,
    ada,
    send: (first: number, lengths: readonly number[]) =>
      Effect.forEach(
        lengths,
        (length, at) =>
          Effect.flatMap(
            Effect.orDie(
              Message.encodePlayed({
                first: first + at,
                actions: [
                  { name: Whisper.name, payload: whisper(first + at, length) },
                ],
                heard: 0,
              })
            ),
            (bytes) => mallory.send(bytes, { to: "arena" })
          ),
        { discard: true }
      ),
    step: (steps: number) => play(hub, [host, ada], steps),
  };
});

/** Each seat's player does something at random, now and then. */
const players = (seed: number) => {
  const dice = new Rng(seed);
  return Effect.fnUntraced(function* (seat: Seat) {
    const roll = dice.int(1, 20);
    if (roll === 1) {
      yield* seat.session.app.enqueue(Fire, {});
    } else if (roll === 2) {
      yield* seat.session.app.enqueue(Drop, {
        by: "ada",
        value: dice.int(1, 9),
      });
    } else if (roll === 3) {
      yield* seat.session.app.enqueue(Tip, { amount: 1 });
    }
    return roll <= 3;
  });
};

/** Steps the hub and every peer but the host until each is at the host's tick. */
const caughtUp = Effect.fnUntraced(function* (
  hub: Pick<Hub.Hub, "step">,
  host: Seat,
  seats: readonly Seat[]
) {
  const goal = host.session.app.time.tick;
  for (
    let i = 0;
    i < 100 && seats.some((seat) => seat.session.app.time.tick < goal);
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

const hashOf = (seat: Seat) =>
  Effect.map(seat.session.app.read(World), (world) => world.hash());

/** Where a peer stands: its tick, its world's hash, its log, and its drift. */
interface Standing {
  readonly name: string;
  readonly tick: number;
  readonly hash: number;
  readonly log: readonly Action.LogEntry[];
  readonly drifted: unknown;
}

const standing = Effect.fnUntraced(function* (seat: Seat) {
  return {
    name: seat.name,
    tick: seat.session.app.time.tick,
    hash: yield* hashOf(seat),
    log: seat.session.app.actionLog,
    drifted: seat.session.drifted,
  } satisfies Standing;
});

/** Where the host and each of `seats` stand. */
const stand = Effect.fnUntraced(function* (host: Seat, seats: readonly Seat[]) {
  return [
    yield* standing(host),
    yield* Effect.forEach(seats, standing),
  ] as const;
});

/** Checks that every peer is at the host's tick, with its world and its log. */
const expectSameAsHost = ([host, peers]: readonly [
  Standing,
  readonly Standing[],
]): void => {
  for (const peer of peers) {
    expect(peer).toEqual({ ...host, name: peer.name, drifted: undefined });
  }
};

describe("a session ordered by a host", () => {
  it.effect(
    "plays one game among 48 peers over a hub that delays and reorders, each ending on the host's tick and hash, with about one delivery a peer a tick",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 1, max: 4 }, seed: 3 });
        const names = Array.from(
          { length: 48 },
          (_, at) => `p${String(at).padStart(2, "0")}`
        );
        const seats = yield* seated(hub, names, "p00");
        const host = seats[0]!;
        const act = players(11);
        let issued = 0;
        // The frames the hub carried, one for each peer it carried one to:
        // what a peer's tick says is still on its way when the tick ends.
        let carried = 0;
        for (let step = 0; step < 300; step++) {
          hub.step();
          for (const seat of seats) {
            if (yield* act(seat)) {
              issued++;
            }
            const before = hub.inFlight;
            yield* seat.connected.tick();
            carried += hub.inFlight - before;
          }
        }
        // The host never waits: one tick for each time it is stepped.
        expect(host.session.app.time.tick).toBe(300);
        yield* caughtUp(hub, host, seats);
        expectSameAsHost(yield* stand(host, seats));
        const applied = moves(host.session.app.actionLog).length;
        expect(applied).toBeGreaterThan(issued * 0.95);
        // Every peer issued, the host too.
        const issuers = new Set(
          moves(host.session.app.actionLog).map((entry) => entry.from)
        );
        expect(issuers.size).toBe(48);
        // Each other peer is carried the host's turn for each tick, and the
        // host what each player issued and, once a second, how far each peer
        // has the turns: about one frame a peer a tick, where a session
        // every peer orders carries one from each peer to each other.
        const turns = 47 * 300;
        expect(carried).toBeGreaterThanOrEqual(turns);
        expect(carried).toBeLessThan(turns + issued + 2 * 47 * (300 / HZ));

        // Every peer's log is an ordinary log, which plays back alone.
        const last = seats.at(-1)!;
        const alone = yield* Replay.verify(
          yield* Replay.record(last.session.app),
          CoinGame,
          { hashEvery: 1 }
        );
        expect((yield* alone.read(World)).hash()).toBe(yield* hashOf(last));
      }).pipe(Effect.scoped),
    120_000
  );

  it.effect(
    "goes on without a peer that is cut off, which catches up once it is back, with nothing it issued lost or applied twice",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 5 });
        const seats = yield* seated(
          hub,
          ["arena", "ada", "grace", "edsger", "linus"],
          "arena"
        );
        const [host, , grace] = seats as [Seat, Seat, Seat];
        const act = players(7);
        let fromGrace = 0;
        for (let step = 0; step < 300; step++) {
          if (step === 50) {
            hub.disconnect("grace");
          }
          if (step === 150) {
            // A hundred ticks on, the host has run a tick each step, and
            // every other peer is as near it as ever.
            expect(host.session.app.time.tick).toBe(150);
            for (const seat of seats) {
              if (seat !== grace) {
                expect(seat.session.app.time.tick, seat.name).toBeGreaterThan(
                  host.session.app.time.tick - 5
                );
              }
            }
            expect(grace.session.app.time.tick).toBeLessThan(55);
            expect(grace.connected.waitingFor).toEqual(["arena"]);
            hub.reconnect("grace");
          }
          hub.step();
          for (const seat of seats) {
            // What grace's player does while she is cut off is sent again.
            if (step < 280 && (yield* act(seat)) && seat === grace) {
              fromGrace++;
            }
            yield* seat.connected.tick();
          }
        }
        yield* caughtUp(hub, host, seats);
        expectSameAsHost(yield* stand(host, seats));
        expect(fromGrace).toBeGreaterThan(20);
        expect(
          moves(host.session.app.actionLog).filter(
            (entry) => entry.from === "grace"
          )
        ).toHaveLength(fromGrace);
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "puts each action on a tick once and in the order its peer issued it, over a wire that brings every frame twice and out of order",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3, 4, 5]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const wire = twice(seed);
              const seats = yield* seated(
                { join: (me) => Room.fromWire(wire.wire(me), { me }) },
                ["arena", "ada", "grace", "edsger"],
                "arena"
              );
              const host = seats[0]!;
              const dice = new Rng(seed);
              // How many drops each peer issued, each with the next number.
              const issued = new Map(seats.map((seat) => [seat, 0]));
              for (let step = 0; step < 200; step++) {
                wire.step();
                for (const seat of seats) {
                  if (step < 180 && dice.int(1, 20) <= 6) {
                    const value = issued.get(seat)!;
                    issued.set(seat, value + 1);
                    yield* seat.session.app.enqueue(Drop, { by: "ada", value });
                  }
                  yield* seat.connected.tick();
                }
              }
              yield* caughtUp(wire, host, seats);
              expectSameAsHost(yield* stand(host, seats.slice(1)));
              for (const [seat, count] of issued) {
                expect(
                  dropsBy(host.session.app.actionLog, seat.name),
                  `seed ${seed}, ${seat.name}`
                ).toEqual(upTo(count));
              }
            })
          );
        }
      }),
    60_000
  );

  it.effect("runs no turn of a peer that isn't its host", () =>
    Effect.gen(function* () {
      const hub = Hub.make({ delay: 1 });
      // Linus is a peer of the game that writes what it sends itself.
      const seats = yield* seated(
        hub,
        ["arena", "ada", "grace", "linus"],
        "arena",
        { seats: ["arena", "ada", "grace"] }
      );
      const [host, ada, grace] = seats as [Seat, Seat, Seat];
      const linus = yield* (yield* hub.join("linus")).channel("arena");
      yield* play(hub, seats, 5);
      // Turns for ticks no peer has run, each with a drop of linus's own,
      // which reach grace before the host's.
      const now = host.session.app.time.tick;
      for (let tick = now + 1; tick < now + 20; tick++) {
        const turn = yield* Effect.orDie(
          Message.encodeTurn({
            tick,
            actions: [
              {
                from: "linus",
                name: Drop.name,
                payload: { by: "ada", value: 9 },
              },
            ],
          })
        );
        yield* linus.send(turn, { to: "grace" });
      }
      yield* play(hub, seats, 40);
      yield* caughtUp(hub, host, seats);
      expectSameAsHost(yield* stand(host, [ada, grace]));
      expect(dropsBy(grace.session.app.actionLog, "linus")).toEqual([]);
    }).pipe(Effect.scoped)
  );

  it.effect(
    "lands what the host's own player does at once, with no peer to wait for, as it does what the others do",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 2 });
        const [ada, grace] = (yield* seated(hub, ["ada", "grace"], "ada")) as [
          Seat,
          Seat,
        ];
        // Grace is cut off from the start, and the host plays all the same.
        hub.disconnect("grace");
        for (let step = 0; step < 40; step++) {
          if (step === 15) {
            expect(ada.session.app.time.tick).toBe(15);
            expect(grace.session.app.time.tick).toBe(0);
            hub.reconnect("grace");
          }
          hub.step();
          if (step < 3) {
            yield* ada.session.app.enqueue(Tip, { amount: 1 });
          }
          if (step === 10 || step === 20) {
            yield* grace.session.app.enqueue(Tip, { amount: 1 });
          }
          yield* ada.connected.tick();
          yield* grace.connected.tick();
        }
        yield* caughtUp(hub, ada, [ada, grace]);
        expectSameAsHost(yield* stand(ada, [grace]));
        const purse = yield* grace.session.app.read(Singleton.Read(Purse));
        expect([purse.ada, purse.grace]).toEqual([3, 2]);
        // The host's own move applies on its next tick: it waits for nobody.
        const first = moves(ada.session.app.actionLog).find(
          (entry) => entry.from === "ada"
        );
        expect(first?.tick).toBe(0);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "is ordered by a host with no player, a server, that the game gives nothing to do",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 1 });
        const seats = yield* seated(hub, ["server", "ada", "grace"], "server");
        const [server, ada, grace] = seats as [Seat, Seat, Seat];
        // A player cut off holds up neither the server nor the other player.
        hub.disconnect("grace");
        for (let step = 0; step < 40; step++) {
          if (step === 15) {
            expect(server.session.app.time.tick).toBe(15);
            expect(ada.session.app.time.tick).toBeGreaterThan(11);
            expect(grace.session.app.time.tick).toBe(0);
            hub.reconnect("grace");
          }
          hub.step();
          if (step < 2) {
            yield* ada.session.app.enqueue(Tip, { amount: 1 });
          }
          if (step === 20) {
            yield* grace.session.app.enqueue(Tip, { amount: 1 });
            // The coin game gives a tip only to its players: whatever the
            // server issues, it is refused on every peer.
            yield* server.session.app.enqueue(Tip, { amount: 1 });
          }
          for (const seat of seats) {
            yield* seat.connected.tick();
          }
        }
        yield* caughtUp(hub, server, seats);
        expectSameAsHost(yield* stand(server, seats));
        for (const seat of seats) {
          const purse = yield* seat.session.app.read(Singleton.Read(Purse));
          expect([purse.ada, purse.grace], seat.name).toEqual([2, 1]);
        }
        expect(
          moves(grace.session.app.actionLog)
            .filter((entry) => entry.from === "server")
            .map((entry) => entry.refused !== undefined)
        ).toEqual([true]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops a peer whose game was made to differ with Drift.Drifted, and nobody else",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 9 });
        // The first turn with an action in it reaches grace without it.
        let forged: number | undefined;
        const dropped: Arrived = (said) => {
          const turn = Message.decodeTurn(said.bytes);
          if (
            forged !== undefined ||
            Exit.isFailure(turn) ||
            turn.value.actions.length === 0
          ) {
            return Effect.succeed(said);
          }
          forged = turn.value.tick;
          return Message.encodeTurn({ ...turn.value, actions: [] }).pipe(
            Effect.map((bytes) => ({ from: said.from, bytes })),
            Effect.orDie
          );
        };
        const seats = yield* seated(
          hub,
          ["arena", "ada", "grace", "edsger"],
          "arena",
          { arrived: { grace: dropped } }
        );
        const [host, ada, grace, edsger] = seats as [Seat, Seat, Seat, Seat];
        let stopped: unknown;
        for (let step = 0; step < 60; step++) {
          hub.step();
          if (step === 3) {
            yield* ada.session.app.enqueue(Drop, { by: "ada", value: 4 });
          }
          for (const seat of seats) {
            const exit = yield* Effect.exit(seat.connected.tick());
            if (Exit.isFailure(exit)) {
              expect(seat).toBe(grace);
              stopped ??= Cause.squash(exit.cause);
            }
          }
        }
        expect(forged).toBeDefined();
        expect(stopped).toBeInstanceOf(Drift.Drifted);
        const drifted = stopped as Drift.Drifted;
        expect(drifted.tick).toBe(forged! + 1);
        expect(Object.keys(drifted.hashes).toSorted()).toEqual([
          "arena",
          "grace",
        ]);
        expect(grace.connected.drifted).toBe(drifted);
        yield* caughtUp(hub, host, [host, ada, edsger]);
        expectSameAsHost(yield* stand(host, [ada, edsger]));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails a peer with Session.AwayTooLong when its host is away too long, and never the host",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        // Three ticks of the connection.
        const awayFor = (3 / HZ) * 1000;
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          awayFor,
        });
        const [host, ada] = seats as [Seat, Seat];
        hub.disconnect("grace");
        for (let step = 0; step < 20; step++) {
          hub.step();
          yield* host.connected.tick();
          yield* ada.connected.tick();
        }
        expect(host.connected.away).toEqual(["grace"]);
        expect(ada.session.app.time.tick).toBe(host.session.app.time.tick);
        hub.reconnect("grace");
        hub.disconnect("arena");
        const exits = [];
        for (let step = 0; step < 6; step++) {
          hub.step();
          exits.push(yield* Effect.exit(ada.connected.tick()));
        }
        const failed = exits.findLast(Exit.isFailure);
        expect(failed && Cause.squash(failed.cause)).toEqual(
          new Session.AwayTooLong({ peers: ["arena"], awayFor })
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps each frame within what a relay takes when its host stalls while its players play on, and puts what came on the turns after, each player's in the order it was issued",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const names = ["server", "ada", "grace", "linus", "edsger"].map(long);
        const refused: string[] = [];
        const seats = yield* seated(hub, names, names[0]!, {
          refused,
          channel: LONG_CHANNEL,
        });
        const [server, ...players] = seats as [Seat, ...Seat[]];
        // Fifty seconds in which the server runs no tick (a hitch, a hidden
        // tab, a laptop's lid), while each player moves once a tick.
        for (let step = 0; step < 1500; step++) {
          hub.step();
          for (const player of players) {
            yield* player.session.app.enqueue(Drop, { by: "ada", value: step });
            yield* player.connected.tick();
          }
        }
        hub.step();
        yield* server.connected.tick();
        // Its first turn carries what fits of 6,000 moves, some of each player's.
        const first = moves(server.session.app.actionLog);
        expect(first.length).toBeLessThan(6000);
        expect(new Set(first.map((entry) => entry.from))).toEqual(
          new Set(names.slice(1))
        );
        yield* play(hub, seats, 60);
        yield* caughtUp(hub, server, seats);
        expect(refused).toEqual([]);
        for (const player of players) {
          expect(dropsBy(server.session.app.actionLog, player.name)).toEqual(
            upTo(1500)
          );
        }
        expectSameAsHost(yield* stand(server, players));
      }).pipe(Effect.scoped),
    120_000
  );

  it.effect(
    "keeps each frame within what a relay takes when a peer comes back after two minutes cut off, and sends again what its player did in several",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const names = ["arena", "ada", "grace"].map(long);
        const refused: string[] = [];
        const seats = yield* seated(hub, names, names[0]!, {
          refused,
          channel: LONG_CHANNEL,
          awayFor: 240_000,
        });
        const [host, , grace] = seats as [Seat, Seat, Seat];
        hub.disconnect(grace.name);
        // Two minutes in which grace's player moves once a tick.
        for (let step = 0; step < 3600; step++) {
          hub.step();
          yield* grace.session.app.enqueue(Drop, { by: "ada", value: step });
          for (const seat of seats) {
            yield* seat.connected.tick();
          }
        }
        hub.reconnect(grace.name);
        // Its host has what it sends again at once, and puts it on its turns.
        yield* play(hub, seats, 2);
        expect(
          dropsBy(host.session.app.actionLog, grace.name).length
        ).toBeGreaterThan(0);
        yield* play(hub, seats, 16);
        expect(refused).toEqual([]);
        expect(dropsBy(host.session.app.actionLog, grace.name)).toEqual(
          upTo(3600)
        );
      }).pipe(Effect.scoped),
    120_000
  );

  it.effect(
    "sends again only what is on no turn it has, so that a peer back from two minutes cut off has every action on a turn within a second",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const sent = new Map<string, number>();
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          awayFor: 240_000,
          sent,
        });
        const [host, , grace] = seats as [Seat, Seat, Seat];
        hub.disconnect("grace");
        // Two minutes in which grace's player whispers 300 bytes a tick, more
        // than her host holds of a peer at once.
        for (let step = 0; step < 3600; step++) {
          hub.step();
          yield* grace.session.app.enqueue(Whisper, whisper(step, 300));
          for (const seat of seats) {
            yield* seat.connected.tick();
          }
        }
        // Cut off, she sent what her host holds of her once, and nothing
        // again each second, since she heard nothing from it: a room keeps
        // what is sent while its socket is down, and sends it all once back.
        const before = sent.get("grace")!;
        expect(before).toBeLessThan(2 * 16 * FRAME);
        hub.reconnect("grace");
        let steps = 0;
        for (
          ;
          steps < 600 &&
          whispersBy(host.session.app.actionLog, "grace").length < 3600;
          steps++
        ) {
          yield* play(hub, seats, 1);
        }
        expect(whispersBy(host.session.app.actionLog, "grace")).toEqual(
          upTo(3600)
        );
        expect(steps).toBeLessThanOrEqual(HZ);
        // About what her player issued, once.
        expect(sent.get("grace")! - before).toBeLessThan(2 * 3600 * 300);
      }).pipe(Effect.scoped),
    120_000
  );

  it.effect(
    "carries an action as large as a turn carries, 61,374 bytes, from the host's player and another's, each on a turn within what a relay takes",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const refused: string[] = [];
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          refused,
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 3);
        // A whisper of 61,336 characters from "arena", and of 61,338 from
        // "ada", takes 61,374 bytes on a turn, name and payload.
        yield* host.session.app.enqueue(Whisper, whisper(0, 61_336));
        yield* ada.session.app.enqueue(Whisper, whisper(0, 61_338));
        yield* play(hub, seats, 4);
        const log = moves(host.session.app.actionLog).filter(
          (entry) => entry.name === Whisper.name
        );
        expect(log).toHaveLength(2);
        expect(new Set(log.map((entry) => entry.from))).toEqual(
          new Set(["ada", "arena"])
        );
        expect(log[0]!.tick).not.toBe(log[1]!.tick);
        yield* caughtUp(hub, host, seats);
        expect(ada.session.app.actionLog).toEqual(host.session.app.actionLog);
        expect(refused).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails a peer that issues an action a byte larger than a turn carries, naming it and its size, and sends nothing of it",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena");
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        yield* play(hub, seats, 3);
        yield* grace.session.app.enqueue(Whisper, whisper(0, 61_337));
        expect(yield* thrown(grace.connected.tick())).toThrow(
          'An action of "ls/Whisper" that "grace" issued takes 61375 bytes on a turn, and a turn of a session a host orders carries 61374 bytes of actions at most'
        );
        yield* play(hub, [host, ada], 3);
        expect(host.session.stats.held).toBe(0);
        expect(whispersBy(host.session.app.actionLog, "grace")).toEqual([]);
        // The host's own fails it the same, before its tick runs.
        const tick = host.session.app.time.tick;
        yield* host.session.app.enqueue(Whisper, whisper(1, 61_337));
        expect(yield* thrown(host.connected.tick())).toThrow(
          'An action of "ls/Whisper" that "arena" issued takes 61375 bytes on a turn'
        );
        expect(host.session.app.time.tick).toBe(tick);
        yield* play(hub, [ada], 3);
        expect(ada.session.app.time.tick).toBe(tick);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "shares each turn among the peers with something waiting, so that one that issues a great deal holds up no other",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena");
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        yield* play(hub, seats, 2);
        // Forty whispers at once, which a turn carries three of.
        for (let at = 0; at < 40; at++) {
          yield* ada.session.app.enqueue(Whisper, whisper(at, 20_000));
        }
        // The tick each of grace's tips goes on: the next the host runs.
        const next: number[] = [];
        for (let step = 0; step < 30; step++) {
          hub.step();
          for (const seat of seats) {
            if (seat === grace && step < 12) {
              next.push(host.session.app.time.tick);
              yield* grace.session.app.enqueue(Tip, { amount: 1 });
            }
            yield* seat.connected.tick();
          }
        }
        const log = moves(host.session.app.actionLog);
        expect(
          log.filter((entry) => entry.from === "grace").map(({ tick }) => tick)
        ).toEqual(next);
        const whispered = log.filter((entry) => entry.name === Whisper.name);
        expect(whispered.at(-1)!.tick).toBeGreaterThan(next.at(-1)!);
        expect(whispersBy(host.session.app.actionLog, "ada")).toEqual(upTo(40));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes round the peers from one further along each turn, so that each of several that issue a great deal has a share",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(
          hub,
          ["arena", "ada", "edsger", "grace"],
          "arena"
        );
        const [host, ...players] = seats as [Seat, ...Seat[]];
        yield* play(hub, seats, 2);
        // Ten whispers each, which a turn carries two of.
        for (const player of players) {
          for (let at = 0; at < 10; at++) {
            yield* player.session.app.enqueue(Whisper, whisper(at, 25_000));
          }
        }
        yield* play(hub, seats, 30);
        const whispered = moves(host.session.app.actionLog).filter(
          (entry) => entry.name === Whisper.name
        );
        const first = whispered[0]!.tick;
        expect(
          new Set(
            whispered
              .filter(({ tick }) => tick < first + 3)
              .map((entry) => entry.from)
          )
        ).toEqual(new Set(["ada", "edsger", "grace"]));
        for (const player of players) {
          expect(whispersBy(host.session.app.actionLog, player.name)).toEqual(
            upTo(10)
          );
        }
      }).pipe(Effect.scoped)
  );

  it.effect(
    "sends its host no more than sixteen frames of what it issued and hasn't found on a turn, and sends more as it finds them, so that each turn is full",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // How many frames reach the host in a step.
        let arriving = 0;
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          arrived: {
            arena: (said) => {
              arriving++;
              return Effect.succeed(said);
            },
          },
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2);
        // 3.2 megabytes at once, which ada sends three whispers a frame.
        for (let at = 0; at < 160; at++) {
          yield* ada.session.app.enqueue(Whisper, whisper(at, 20_000));
        }
        let most = 0;
        let steps = 0;
        const frames: number[] = [];
        while (whispersBy(host.session.app.actionLog, "ada").length < 160) {
          arriving = 0;
          yield* play(hub, seats, 1);
          most = Math.max(most, host.session.stats.held);
          frames.push(arriving);
          steps++;
        }
        expect(most * 20_000).toBeLessThanOrEqual(16 * FRAME);
        expect(whispersBy(host.session.app.actionLog, "ada")).toEqual(
          upTo(160)
        );
        // 49 whispers at once, in 17 frames, as much as the host holds; then
        // a frame of three as each turn comes back with three on it. It
        // sends each once, and the host puts three on each turn from the
        // second step to the last: every turn is full.
        expect(frames[1]).toBe(17);
        expect(Math.max(...frames.slice(2))).toBe(1);
        expect(frames.reduce((sum, count) => sum + count, 0)).toBe(54);
        expect(steps).toBe(1 + 54);
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "sends its host as much as it holds of a peer, 983,040 bytes exactly, and the rest as it finds them",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // The actions of ada's that reach the host in a step.
        let arriving = 0;
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          arrived: {
            arena: (said) => {
              const played = Message.decodePlayed(said.bytes);
              arriving += Exit.isSuccess(played)
                ? played.value.actions.length
                : 0;
              return Effect.succeed(said);
            },
          },
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2);
        // Whispers that take 30,720 bytes on a turn each, with "ada" as who
        // issued them: 32 of them take 983,040 bytes.
        const size = (length: number) =>
          Effect.map(
            Effect.orDie(
              sizeOf({
                from: "ada",
                name: Whisper.name,
                payload: whisper(0, length),
              })
            ),
            (sized) => sized.size
          );
        const length = 30_720 - ((yield* size(30_000)) - 30_000);
        expect(32 * (yield* size(length))).toBe(16 * FRAME);
        for (let at = 0; at < 33; at++) {
          yield* ada.session.app.enqueue(Whisper, whisper(at, length));
        }
        const arrived: number[] = [];
        for (let step = 0; step < 40; step++) {
          arriving = 0;
          yield* play(hub, seats, 1);
          arrived.push(arriving);
        }
        // All but the last at once, then that one once she has the turn the
        // first is on.
        expect(arrived.slice(0, 4)).toEqual([0, 32, 0, 1]);
        expect(whispersBy(host.session.app.actionLog, "ada")).toEqual(upTo(33));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "sends its host again what was lost on its way a second after, though nobody left the channel",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // The first frame of ada's with an action in it reaches the host as
        // bytes it can't read.
        let lost = false;
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          arrived: {
            arena: (said) => {
              const played = Message.decodePlayed(said.bytes);
              if (
                lost ||
                Exit.isFailure(played) ||
                played.value.actions.length === 0
              ) {
                return Effect.succeed(said);
              }
              lost = true;
              return Effect.succeed({
                from: said.from,
                bytes: new Uint8Array(),
              });
            },
          },
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 3);
        yield* ada.session.app.enqueue(Drop, { by: "ada", value: 7 });
        let steps = 0;
        for (
          ;
          steps < 3 * HZ &&
          dropsBy(host.session.app.actionLog, "ada").length === 0;
          steps++
        ) {
          yield* play(hub, seats, 1);
        }
        expect(lost).toBe(true);
        expect(dropsBy(host.session.app.actionLog, "ada")).toEqual([7]);
        expect(steps).toBeLessThanOrEqual(HZ + 2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "sends its host again what isn't on a turn once a second of its driver's ticks, though it runs four ticks a call to catch up",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // Every frame of grace's with an action in it reaches the host as
        // bytes it can't read.
        let said = 0;
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          arrived: {
            arena: (frame) => {
              const played = Message.decodePlayed(frame.bytes);
              if (
                frame.from !== "grace" ||
                Exit.isFailure(played) ||
                played.value.actions.length === 0
              ) {
                return Effect.succeed(frame);
              }
              said++;
              return Effect.succeed({
                from: frame.from,
                bytes: new Uint8Array(),
              });
            },
          },
        });
        const [host, , grace] = seats as [Seat, Seat, Seat];
        hub.disconnect("grace");
        yield* play(hub, seats, 600);
        hub.reconnect("grace");
        yield* grace.session.app.enqueue(Drop, { by: "grace", value: 7 });
        yield* play(hub, seats, 2 * HZ + 5);
        expect(grace.session.app.time.tick).toBeLessThan(
          host.session.app.time.tick - 300
        );
        // Once when she issues it, and once a second after.
        expect(said).toBe(3);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "says how far it has the turns to its host once a second, no more, while its player issues nothing",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let said = 0;
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          arrived: {
            arena: (frame) => {
              if (
                frame.from === "grace" &&
                Exit.isSuccess(Message.decodePlayed(frame.bytes))
              ) {
                said++;
              }
              return Effect.succeed(frame);
            },
          },
        });
        const [host] = seats as [Seat, Seat, Seat];
        // Once when her channel hears the host is on it, and once a second
        // after.
        yield* play(hub, seats, 10 * HZ + 5);
        expect(said).toBe(11);
        // And the host lets go of the turns she says she has.
        expect(host.session.stats.unheard).toBeLessThanOrEqual(HZ + 5);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets go of the turns a peer far behind has, though it hasn't run them yet",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena");
        const [host, , grace] = seats as [Seat, Seat, Seat];
        hub.disconnect("grace");
        yield* play(hub, seats, 600);
        expect(host.session.stats.unheard).toBeGreaterThan(590);
        hub.reconnect("grace");
        // A second on, she has every turn, and has run a fifth of them.
        yield* play(hub, seats, HZ + 5);
        expect(grace.session.app.time.tick).toBeLessThan(
          host.session.app.time.tick - 400
        );
        expect(host.session.stats.unheard).toBeLessThan(10);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds sixteen frames of what one peer sent, 983,040 bytes, and takes nothing past it until it puts some on a turn and the peer sends it again",
    () =>
      Effect.gen(function* () {
        // Whispers of 30,680 characters from "mallory", 30,720 bytes on a
        // turn: 32 of them take 983,040 bytes.
        const exactly = Array.from({ length: 32 }, () => 30_680);
        const most = yield* malloryOf();
        yield* most.send(0, [...exactly, 30_680]);
        yield* most.step(1);
        // It put one on a turn, and holds the rest; not the 33rd.
        expect(most.host.session.stats.held).toBe(31);
        yield* most.step(40);
        expect(whispersBy(most.host.session.app.actionLog, "mallory")).toEqual(
          upTo(32)
        );
        yield* most.send(32, [30_680]);
        yield* most.step(2);
        expect(whispersBy(most.host.session.app.actionLog, "mallory")).toEqual(
          upTo(33)
        );
        // A byte more than 983,040, and it holds one fewer.
        const over = yield* malloryOf();
        yield* over.send(0, [...exactly.slice(1), 30_681]);
        yield* over.step(1);
        expect(over.host.session.stats.held).toBe(30);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds what a peer sent ahead of one it is missing within the same sixteen frames, so that the one it is missing has room when it comes",
    () =>
      Effect.gen(function* () {
        // Thirty-one whispers of 30,720 bytes on a turn, numbered from 1,
        // ahead of the one numbered 0: with it, 983,040 bytes.
        const exactly = Array.from({ length: 31 }, () => 30_680);
        const most = yield* malloryOf();
        yield* most.send(1, exactly);
        yield* most.step(1);
        expect(most.host.session.stats.held).toBe(31);
        yield* most.send(0, [30_680]);
        yield* most.step(40);
        expect(whispersBy(most.host.session.app.actionLog, "mallory")).toEqual(
          upTo(32)
        );
        // A byte more than 983,040, and the one it is missing has no room.
        const over = yield* malloryOf();
        yield* over.send(1, [...exactly.slice(1), 30_681]);
        yield* over.send(0, [30_680]);
        yield* over.step(40);
        expect(over.host.session.stats.held).toBe(31);
        expect(whispersBy(over.host.session.app.actionLog, "mallory")).toEqual(
          []
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds up the actions of a peer alone when it fills what the host holds of it with actions ahead of one it never sends",
    () =>
      Effect.gen(function* () {
        const { host, ada, send, step } = yield* malloryOf();
        // Thirty-two whispers numbered from 1, 983,040 bytes, and never the
        // one numbered 0.
        yield* send(
          1,
          Array.from({ length: 32 }, () => 30_680)
        );
        for (let at = 0; at < 30; at++) {
          yield* send(33 + at, [10]);
          yield* host.session.app.enqueue(Drop, { by: "ada", value: at });
          yield* ada.session.app.enqueue(Drop, { by: "ada", value: at });
          yield* step(1);
        }
        yield* step(5);
        expect(host.session.stats.held).toBe(32);
        expect(whispersBy(host.session.app.actionLog, "mallory")).toEqual([]);
        expect(dropsBy(host.session.app.actionLog, "arena")).toEqual(upTo(30));
        expect(dropsBy(host.session.app.actionLog, "ada")).toEqual(upTo(30));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds what a peer sent ahead of what it is missing, and takes it all once the rest comes",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        // Mallory is a peer of the game that writes what it sends itself.
        const [host] = (yield* seated(
          hub,
          ["arena", "ada", "mallory"],
          "arena",
          {
            seats: ["arena", "ada"],
          }
        )) as [Seat];
        const mallory = yield* (yield* hub.join("mallory")).channel("arena");
        const played = (first: number) =>
          Effect.flatMap(
            Effect.orDie(
              Message.encodePlayed({
                first,
                actions: upTo(5).map((at) => ({
                  name: Whisper.name,
                  payload: whisper(first + at, 10_000),
                })),
                heard: 0,
              })
            ),
            (bytes) => mallory.send(bytes, { to: "arena" })
          );
        // Thirty whispers numbered from 100, ahead of the hundred before them.
        for (let first = 100; first < 130; first += 5) {
          yield* played(first);
        }
        hub.step();
        yield* host.connected.tick();
        expect(host.session.stats.held).toBe(30);
        // Then every one, in order.
        for (let first = 0; first < 130; first += 5) {
          yield* played(first);
          hub.step();
          yield* host.connected.tick();
        }
        for (let step = 0; step < 10; step++) {
          hub.step();
          yield* host.connected.tick();
        }
        expect(whispersBy(host.session.app.actionLog, "mallory")).toEqual(
          upTo(130)
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fills each turn with what a peer that issues more than a turn carries sent, over a wire that brings some frames twice and holds some back",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: { min: 0, max: 4 }, seed });
              const dice = new Rng(seed);
              const seats = yield* seated(
                hub,
                ["arena", "ada", "grace"],
                "arena",
                { around: (room) => unsteady(room, dice) }
              );
              const [host, , grace] = seats as [Seat, Seat, Seat];
              // Thirty whispers a tick, where a turn carries twenty, so that
              // she has more than her host holds of her from the first second.
              let issued = 0;
              let before = 0;
              for (let step = 0; step < 400; step++) {
                for (let at = 0; at < 30; at++) {
                  yield* grace.session.app.enqueue(
                    Whisper,
                    whisper(issued++, 3000)
                  );
                }
                yield* play(hub, seats, 1);
                if (step === 99) {
                  before = whispersBy(
                    host.session.app.actionLog,
                    "grace"
                  ).length;
                }
              }
              // Each of the 300 turns after the first hundred is full.
              const landed = whispersBy(host.session.app.actionLog, "grace");
              expect(
                (landed.length - before) / (300 * 20),
                `seed ${seed}`
              ).toBeGreaterThan(0.95);
              expect(landed).toEqual(upTo(landed.length));
            })
          );
        }
      }),
    60_000
  );

  it.effect(
    "catches up a peer far behind four turns a call, so that it still draws as it does",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena");
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        hub.disconnect("grace");
        yield* play(hub, seats, 600);
        hub.reconnect("grace");
        // How many turns each of grace's calls ran.
        const ran: number[] = [];
        for (
          let step = 0;
          step < 300 &&
          grace.session.app.time.tick < host.session.app.time.tick;
          step++
        ) {
          hub.step();
          for (const seat of seats) {
            const before = seat.session.app.time.tick;
            yield* seat.connected.tick();
            if (seat === grace) {
              ran.push(seat.session.app.time.tick - before);
            }
          }
        }
        expect(Math.max(...ran)).toBe(4);
        expect(ran.length).toBeGreaterThan(150);
        yield* caughtUp(hub, host, seats);
        expectSameAsHost(yield* stand(host, [ada, grace]));
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "stops a peer whose host answers that it follows another with Drift.Unlike, saying who orders for each, within a second, and nobody else",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3, 4, 5]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: { min: 0, max: 3 }, seed });
              const peers = yield* misled(hub, {
                arena: "arena",
                ada: "arena",
                grace: "ada",
                edsger: "arena",
              });
              const [arena, ada, grace, edsger] = peers as [
                Misled,
                Misled,
                Misled,
                Misled,
              ];
              yield* ada.session.app.enqueue(Tip, { amount: 1 });
              const failed = yield* playing(hub, peers, HZ);
              expect(Object.keys(failed), `seed ${seed}`).toEqual(["grace"]);
              const unlike = failed["grace"] as Drift.Unlike;
              expect(unlike).toBeInstanceOf(Drift.Unlike);
              expect([unlike.other, unlike.differ]).toEqual(["ada", ["host"]]);
              expect(unlike.message).toContain(
                '"grace" was made with "ada" as its host and "ada" with "arena" as its host'
              );
              expect(grace.session.app.time.tick).toBe(0);
              expect(yield* playing(hub, [arena, ada, edsger], 300)).toEqual(
                {}
              );
              yield* playing(hub, [ada, edsger], 5);
              expect(yield* where(ada)).toEqual(yield* where(arena));
              expect(yield* where(edsger)).toEqual(yield* where(arena));
            })
          );
        }
      }),
    60_000
  );

  /**
   * Grace, who names ada her host while ada follows arena, is cut off for one
   * to six steps about when ada first answers her. Her player issues every
   * `every` steps, or nothing for 0. Says who stopped, and how many steps
   * after she was back grace did.
   */
  const lostAnswer = (seed: number, every: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dice = new Rng(seed);
        const most = dice.int(1, 4);
        const hub = Hub.make({ delay: { min: 0, max: most }, seed });
        const peers = yield* misled(hub, {
          arena: "arena",
          ada: "arena",
          grace: "ada",
          edsger: "arena",
        });
        const grace = peers[2]!;
        const cut = dice.int(0, 8);
        const back = cut + dice.int(1, 6);
        const failed: Record<string, unknown> = {};
        let stopped = Infinity;
        for (let step = 0; step < back + 3 * HZ; step++) {
          if (step === cut) {
            hub.disconnect("grace");
          }
          if (step === back) {
            hub.reconnect("grace");
          }
          if (every > 0 && step % every === 0 && !("grace" in failed)) {
            yield* grace.session.app.enqueue(Tip, { amount: 1 });
          }
          Object.assign(
            failed,
            yield* playing(
              hub,
              peers.filter((peer) => !(peer.name in failed)),
              1
            )
          );
          if ("grace" in failed) {
            stopped = Math.min(stopped, step);
          }
        }
        return { failed, most, after: stopped - back };
      })
    );

  it.effect(
    "stops a peer whose host's answer was lost while it was cut off within a second of its coming back, though no turn comes to it, and nobody else",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 50; seed++) {
          const { after, failed, most } = yield* lostAnswer(seed, 0);
          expect(Object.keys(failed), `seed ${seed}`).toEqual(["grace"]);
          expect(failed["grace"]).toBeInstanceOf(Drift.Unlike);
          // She asks again once her channel hears that ada is on it, and a
          // second after, and ada answers once a second at most, so one
          // of the two is answered: a second and three frames' way at most.
          expect(after, `seed ${seed}`).toBeLessThanOrEqual(HZ + 3 * most);
        }
      }),
    120_000
  );

  it.effect(
    "stops it as soon when its player issues all the while, a little more or less often than once a second",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 50; seed++) {
          // What her player issues goes to ada too, and ada answers none of
          // it within a second of her last answer. She still says how far
          // she has the turns a second after she was back.
          const every = [10, 20, 25, HZ - 1, HZ + 1][seed % 5]!;
          const { after, failed, most } = yield* lostAnswer(seed, every);
          expect(Object.keys(failed), `seed ${seed}`).toEqual(["grace"]);
          expect(failed["grace"]).toBeInstanceOf(Drift.Unlike);
          expect(after, `seed ${seed}, every ${every}`).toBeLessThanOrEqual(
            HZ + 3 * most
          );
        }
      }),
    120_000
  );

  it.effect(
    "answers a peer of the game that sends it what a peer sends its host with what it was made with, to that peer alone, once a second however much comes, and a stranger never",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(
          hub,
          ["arena", "ada", "grace", "linus"],
          "arena",
          { seats: ["arena", "ada"] }
        );
        const [arena, ada] = seats as [Seat, Seat];
        // Grace and linus are peers of the game that write what they send
        // themselves: grace as a peer that names ada its host. Mallory is in
        // the room, and no peer of the game.
        const grace = yield* (yield* hub.join("grace")).channel("arena");
        const linus = yield* (yield* hub.join("linus")).channel("arena");
        const mallory = yield* (yield* hub.join("mallory")).channel("arena");
        const played = yield* Effect.orDie(
          Message.encodePlayed({ first: 0, actions: [], heard: 0 })
        );
        /** What arrived for a peer that ada was made with, as she says it. */
        const answers = Effect.fnUntraced(function* (channel: Room.Channel) {
          const made: Message.Made[] = [];
          for (const arrived of yield* channel.receive()) {
            const answer =
              "bytes" in arrived
                ? Message.decodeMade(arrived.bytes)
                : undefined;
            if (answer !== undefined && Exit.isSuccess(answer)) {
              expect(arrived).toMatchObject({ from: "ada" });
              made.push(answer.value);
            }
          }
          return made;
        });
        const toGrace: Message.Made[] = [];
        // The step each answer to grace came at.
        const came: number[] = [];
        const toLinus: Message.Made[] = [];
        const toMallory: Message.Made[] = [];
        // Three seconds of ten a step, from grace and from mallory.
        for (let step = 0; step < 3 * HZ; step++) {
          for (let at = 0; at < 10; at++) {
            yield* grace.send(played, { to: "ada" });
            yield* mallory.send(played, { to: "ada" });
          }
          yield* play(hub, seats, 1);
          const answered = yield* answers(grace);
          toGrace.push(...answered);
          came.push(...answered.map(() => step));
          toLinus.push(...(yield* answers(linus)));
          toMallory.push(...(yield* answers(mallory)));
        }
        expect(toGrace).toHaveLength(3);
        expect(toGrace[0]).toMatchObject({
          host: "arena",
          peers: ["ada", "arena", "grace", "linus"],
        });
        // Once every second of ada's ticks, to the tick.
        expect([came[1]! - came[0]!, came[2]! - came[1]!]).toEqual([HZ, HZ]);
        expect(toLinus).toEqual([]);
        expect(toMallory).toEqual([]);
        // Ada plays on all the while.
        expect(ada.session.drifted).toBeUndefined();
        expect(ada.session.app.time.tick).toBeGreaterThan(
          arena.session.app.time.tick - 3
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes on for the peers of a host that is cut off from the start, or comes five seconds late, while another peer names itself the host",
    () =>
      Effect.gen(function* () {
        const hosts = {
          arena: "arena",
          ada: "arena",
          edsger: "arena",
          grace: "grace",
        };
        for (const seed of [1, 2, 3, 4, 5]) {
          for (const late of [false, true]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: { min: 0, max: 4 }, seed });
                const others = yield* misled(hub, hosts, [
                  "ada",
                  "edsger",
                  "grace",
                ]);
                // Arena joins and is cut off at once, or joins five seconds on.
                const cut = late ? [] : yield* misled(hub, hosts, ["arena"]);
                if (!late) {
                  hub.disconnect("arena");
                }
                const failed = yield* playing(hub, [...cut, ...others], 5 * HZ);
                const [arena] = late
                  ? yield* misled(hub, hosts, ["arena"])
                  : cut;
                hub.reconnect("arena");
                const [ada, edsger] = others as [Misled, Misled];
                yield* ada.session.app.enqueue(Tip, { amount: 1 });
                yield* edsger.session.app.enqueue(Drop, {
                  by: "ada",
                  value: 3,
                });
                Object.assign(
                  failed,
                  yield* playing(hub, [arena!, ...others], 5 * HZ)
                );
                expect(failed, `seed ${seed}, late ${late}`).toEqual({});
                for (
                  let step = 0;
                  step < 100 &&
                  [ada, edsger].some(
                    (peer) =>
                      peer.session.app.time.tick < arena!.session.app.time.tick
                  );
                  step++
                ) {
                  yield* playing(hub, [ada, edsger], 1);
                }
                const host = yield* where(arena!);
                expect(moves(host.log).length).toBe(2);
                expect(yield* where(ada)).toEqual(host);
                expect(yield* where(edsger)).toEqual(host);
              })
            );
          }
        }
      }),
    60_000
  );

  it.effect(
    "fails a peer whose host never comes with Session.AwayTooLong, which names the host, as one whose host went",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        // Three ticks of the connection.
        const awayFor = (3 / HZ) * 1000;
        const [ada] = (yield* seated(hub, ["arena", "ada"], "arena", {
          awayFor,
          seats: ["ada"],
        })) as [Seat];
        expect(ada.connected.away).toEqual(["arena"]);
        const exits = [];
        for (let step = 0; step < 6; step++) {
          hub.step();
          exits.push(yield* Effect.exit(ada.connected.tick()));
        }
        const failed = exits.findLast(Exit.isFailure);
        expect(failed && Cause.squash(failed.cause)).toEqual(
          new Session.AwayTooLong({ peers: ["arena"], awayFor })
        );
        // It says nothing of the host's going, which it never saw.
        expect(String(failed && Cause.squash(failed.cause))).toContain(
          "arena stayed away longer than 100 ms, so the game cannot go on."
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops a peer made otherwise than its host with Drift.Unlike before it runs a tick, and goes on for the host and the others",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          seats: ["arena", "ada"],
        });
        const [arena, ada] = seats as [Seat, Seat];
        // Grace is made with another build of the game's data.
        const session = yield* Session.make(CoinGame, {
          hashEvery: 1,
          me: "grace",
          others: ["arena", "ada"],
          host: "arena",
          hz: HZ,
          alike: "build 2",
        }).pipe(
          Seed.withSeed(5),
          Effect.provide(Input.layer(Input.makeManualSource()))
        );
        const grace: Misled = {
          name: "grace",
          session,
          connected: yield* Session.connect(session, yield* hub.join("grace"), {
            channel: "arena",
          }),
        };
        yield* ada.session.app.enqueue(Tip, { amount: 1 });
        const failed = yield* playing(hub, [...seats, grace], 30);
        expect(Object.keys(failed)).toEqual(["grace"]);
        const unlike = failed["grace"] as Drift.Unlike;
        expect(unlike).toBeInstanceOf(Drift.Unlike);
        expect([unlike.other, unlike.differ]).toEqual(["arena", ["alike"]]);
        expect(session.app.time.tick).toBe(0);
        yield* caughtUp(hub, arena, seats);
        expectSameAsHost(yield* stand(arena, [ada]));
        expect(moves(ada.session.app.actionLog)).toHaveLength(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops a peer made with no host among peers a host orders, which hears the host's turns, with Drift.Unlike, and goes on for the others",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const peers = yield* misled(hub, {
          arena: "arena",
          ada: "arena",
          grace: undefined,
        });
        const [arena, ada] = peers as [Misled, Misled];
        const failed = yield* playing(hub, peers, 60);
        expect(Object.keys(failed)).toEqual(["grace"]);
        const unlike = failed["grace"] as Drift.Unlike;
        expect(unlike).toBeInstanceOf(Drift.Unlike);
        expect([unlike.other, unlike.differ]).toEqual(["arena", ["host"]]);
        expect(unlike.message).toContain(
          '"grace" was made with no host and "arena" with "arena" as its host'
        );
        yield* playing(hub, [ada], 3);
        expect(yield* where(ada)).toEqual(yield* where(arena));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes on for peers made with no host that hear a host's turn from a peer that isn't one of theirs",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const peers = yield* misled(hub, { ada: undefined, grace: undefined });
        const [ada, grace] = peers as [Misled, Misled];
        // Linus orders a game of his own on the channel they play on.
        const linus = yield* (yield* hub.join("linus")).channel("arena");
        const turn = yield* Effect.orDie(
          Message.encodeTurn({
            tick: 0,
            actions: [],
            made: {
              game: 1,
              hz: HZ,
              peers: ["ada", "grace", "linus"],
              start: 0,
              host: "linus",
            },
          })
        );
        for (let step = 0; step < 30; step++) {
          yield* linus.send(turn);
          expect(yield* playing(hub, peers, 1)).toEqual({});
        }
        yield* ada.session.app.enqueue(Tip, { amount: 1 });
        expect(yield* playing(hub, peers, 30)).toEqual({});
        expect(yield* where(grace)).toMatchObject({
          log: (yield* where(ada)).log,
        });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops the peers of a host made with no host, which says a Message.Message, with Drift.Unlike",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const peers = yield* misled(hub, {
          arena: undefined,
          ada: "arena",
          grace: "arena",
        });
        const failed = yield* playing(hub, peers, 60);
        expect(Object.keys(failed).toSorted()).toEqual(["ada", "grace"]);
        const unlike = failed["ada"] as Drift.Unlike;
        expect(unlike).toBeInstanceOf(Drift.Unlike);
        expect([unlike.other, unlike.differ]).toEqual(["arena", ["host"]]);
        expect(unlike.message).toContain(
          '"ada" was made with "arena" as its host and "arena" with no host'
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes on for the peers a host orders when another names itself the host and began a second before them",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 4 });
        const peers = yield* misled(hub, {
          grace: "grace",
          arena: "arena",
          ada: "arena",
          edsger: "arena",
        });
        const [grace, arena, ada, edsger] = peers as [
          Misled,
          Misled,
          Misled,
          Misled,
        ];
        // Grace's turns reach the others a second before arena's first.
        expect(yield* playing(hub, [grace], HZ)).toEqual({});
        yield* ada.session.app.enqueue(Tip, { amount: 1 });
        expect(yield* playing(hub, peers, 300)).toEqual({});
        yield* playing(hub, [ada, edsger], 3);
        expect(yield* where(ada)).toEqual(yield* where(arena));
        expect(yield* where(edsger)).toEqual(yield* where(arena));
        const purse = yield* ada.session.app.read(Singleton.Read(Purse));
        expect(purse.ada).toBe(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "is made with a host among its peers, with no delay and no ahead",
    () =>
      Effect.gen(function* () {
        const making = (options: object) =>
          Session.make(CoinGame, {
            me: "ada",
            others: ["grace"],
            hz: HZ,
            ...options,
          }).pipe(Seed.withSeed(5));
        const made = (options: object) => thrown(making(options));
        expect(yield* made({ host: "linus" })).toThrow(
          /"linus" is not one of the peers/u
        );
        // It dies, a defect of the Effect it returns, and throws nothing.
        const unknown = yield* Effect.exit(making({ host: "linus" }));
        expect(Exit.isFailure(unknown) && Cause.hasDies(unknown.cause)).toBe(
          true
        );
        expect(yield* made({ host: "grace", ahead: 0 })).toThrow(
          /no delay and no ahead/u
        );
        expect(yield* made({ host: "grace", delay: 2 })).toThrow(
          /no delay and no ahead/u
        );
        // Its first turn says what it was made with, its peers among it.
        expect(
          yield* made({
            host: "grace",
            others: ["grace", ...upTo(330).map((at) => long(String(at)))],
          })
        ).toThrow(/its first turn takes \d+ bytes/u);
        const session = yield* Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          host: "grace",
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        expect([session.delay, session.ahead, session.lead]).toEqual([0, 0, 0]);
        expect(session.waitingFor).toEqual(["grace"]);
        // Its connection carries what it says: it says no Message itself.
        expect(session).not.toHaveProperty("receive");
        // @ts-expect-error a session a host orders receives no Message
        void session.receive;
        // @ts-expect-error nor has one to send
        void session.outgoing;
        // A host that may be none makes either kind, as options that may
        // hold one do.
        const maybe = (["grace", undefined] as const)[session.ahead];
        expectTypeOf(
          Session.make(CoinGame, {
            me: "ada",
            others: ["grace"],
            host: maybe,
            hz: HZ,
          }).pipe(Seed.withSeed(5))
        ).toEqualTypeOf<
          Effect.Effect<
            | Session.Session<Parts["e"], Parts["hu"]>
            | Session.Hosted<Parts["e"], Parts["hu"]>
          >
        >();
        const either = yield* Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          ...(maybe === undefined ? {} : { host: maybe }),
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        expectTypeOf(either).toEqualTypeOf<
          | Session.Session<Parts["e"], Parts["hu"]>
          | Session.Hosted<Parts["e"], Parts["hu"]>
        >();
        expect(either).not.toHaveProperty("receive");
        expect(
          yield* Session.make(CoinGame, {
            me: "ada",
            others: ["grace"],
            host: undefined,
            hz: HZ,
          }).pipe(Seed.withSeed(5))
        ).toHaveProperty("receive");
        // A host the compiler knows is none of the peers doesn't compile.
        void Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          // @ts-expect-error "linus" is not a peer of the game
          host: "linus",
          hz: HZ,
        });
        // A channel whose name is too long for a relay to take a whole turn.
        const room = yield* Hub.make().join("ada");
        expect(
          yield* thrown(
            Session.connect(session, room, { channel: `${LONG_CHANNEL}a` })
          )
        ).toThrow(/1025 bytes/u);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "bounds the name of its channel alone, and of a lobby's that connects it, by the session's, and a session every peer orders plays on any",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        // A session every peer orders plays on a name of 2,000 bytes.
        const every = yield* Session.make(CoinGame, {
          me: "ada",
          others: [],
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        const played = yield* Session.connect(every, yield* hub.join("ada"), {
          channel: `${"€".repeat(666)}ab`,
        });
        expect(yield* played.tick()).toBe(true);
        // A session a host orders that a lobby connects plays on the lobby's
        // channel with "/session" after it.
        const hosted = Effect.fnUntraced(function* (
          me: string,
          length: number
        ) {
          const lobby = yield* Lobby.join(yield* hub.join(me), {
            channel: `${"€".repeat(338)}${"a".repeat(length - 1014)}`,
            players: 1,
          });
          yield* lobby.ready();
          const start = yield* lobby.start;
          const session = yield* Session.make(CoinGame, {
            me: start.me,
            others: start.others,
            host: start.me,
            hz: HZ,
          }).pipe(Seed.withSeed(start.seed));
          return yield* lobby.connect(session);
        });
        expect(yield* (yield* hosted("grace", 1016)).tick()).toBe(true);
        expect(yield* thrown(hosted("edsger", 1017))).toThrow(
          /A lobby's channel, "€€€€€€€€€€€€€€€€…", takes 1017 bytes/u
        );
      }).pipe(Effect.scoped)
  );
});

describe("the bytes a session a host orders reckons a frame takes", () => {
  it.effect(
    "reckons no turn, and nothing a peer sends its host, smaller than it is, and each action on the host as on its peer, whatever its actions",
    () =>
      Effect.gen(function* () {
        const dice = new Rng(725);
        const characters = ["a", "é", "€", "𝄞", " ", "0", '"'];
        const text = (length: number) =>
          Array.from(
            { length },
            () => characters[dice.int(0, characters.length - 1)]
          ).join("");
        const payload = (depth: number): unknown => {
          const roll = dice.int(0, 9);
          if (depth > 2 || roll < 2) {
            return dice.int(-1e9, 1e9) / (roll === 0 ? 7 : 1);
          } else if (roll === 2) {
            return dice.int(0, 1) === 0;
          } else if (roll === 3) {
            return null;
          } else if (roll < 6) {
            return text(dice.int(0, roll === 5 ? 3000 : 20));
          } else if (roll < 8) {
            return Array.from({ length: dice.int(0, 4) }, () =>
              payload(depth + 1)
            );
          }
          return Object.fromEntries(
            Array.from({ length: dice.int(0, 4) }, () => [
              text(dice.int(0, 6)),
              payload(depth + 1),
            ])
          );
        };
        /** A whole number up to the greatest a frame says. */
        const large = () =>
          dice.int(0, 2_097_151) * 4_294_967_296 + dice.int(0, 4_294_967_295);
        /** What `exit` holds, or a failure of the test. */
        const sure = <A>(exit: Exit.Exit<A, unknown>): A => {
          if (Exit.isFailure(exit)) {
            throw new Error("A length the test asked for failed.");
          }
          return exit.value;
        };
        // The size of each action, by what it is: many are alike.
        const sizes = new Map<string, number>();
        const measured = (action: Message.Turn["actions"][number]) => {
          const key = JSON.stringify(action);
          const size = sizes.get(key) ?? sure(sizeOf(action)).size;
          sizes.set(key, size);
          return size;
        };
        for (let round = 0; round < 60; round++) {
          const mode = round % 3;
          // Up to 64 peers, with names up to 64 characters; or one, "a".
          const peers =
            mode === 0
              ? Array.from(
                  { length: dice.int(1, 64) },
                  (_, at) => `${text(dice.int(0, 60))}${at}`
                )
              : ["a"];
          const distinct = dice.int(64, 8200);
          const made: Message.Made = {
            game: dice.int(0, 4_294_967_295),
            hz: dice.int(1, 240) / 7,
            peers,
            start: large(),
            host: peers[0]!,
          };
          const first = dice.int(0, 3) === 0;
          const head = headOf(first ? made : undefined);
          // As the host fills a turn: what fits, of what comes. Payloads of any
          // kind; or small ones, so that a turn carries thousands; or a great
          // many names of actions, then empty ones, which a turn writes again
          // by where it first wrote them.
          const actions: Message.Turn["actions"][number][] = [];
          let sum = 0;
          for (let tries = 0; tries < 8000; tries++) {
            const action = {
              from: peers[dice.int(0, peers.length - 1)]!,
              name:
                mode === 2
                  ? tries < distinct
                    ? String(tries)
                    : ""
                  : `game/${text(dice.int(0, mode === 1 ? 1 : 12))}`,
              payload: mode === 0 ? payload(0) : dice.int(0, 9),
            };
            const size = measured(action);
            if (head + sum + size <= FRAME) {
              sum += size;
              actions.push(action);
            }
          }
          const turn = sure(
            turnLength({
              tick: large(),
              actions,
              hashChecks: Array.from({ length: dice.int(0, 2) }, () => ({
                tick: large(),
                hash: dice.int(0, 4_294_967_295),
              })),
              ...(first ? { made } : {}),
            })
          );
          expect(turn).toBeLessThanOrEqual(head + sum);
          const said: Message.Played = {
            first: large(),
            actions: actions.map(({ name, payload }) => ({ name, payload })),
            heard: large(),
            // Every other round, the last a leaving peer sends.
            ...(round % 2 === 0 ? {} : { last: true as const }),
          };
          expect(sure(playedLength(said))).toBeLessThanOrEqual(
            PLAYED_HEAD + sum
          );
          // The host reckons each action it reads as the peer that sent it did.
          const read = sure(
            Message.decodePlayed(
              yield* Effect.orDie(Message.encodePlayed(said))
            )
          );
          expect(
            read.actions.reduce(
              (bytes, action, at) =>
                bytes +
                sure(sizeOf({ from: actions[at]!.from, ...action })).size,
              0
            )
          ).toBe(sum);
        }
      }),
    120_000
  );
});
