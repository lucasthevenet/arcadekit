/**
 * Sessions ordered by a host: each peer sends its host alone what its player
 * issued, and the host runs each tick and sends every peer what it held.
 */
import { describe, expect, it } from "@effect/vitest";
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
  moves,
} from "../../arcadekit/test/coinGame.ts";
import type { Parts } from "../../arcadekit/test/coinGame.ts";
import { Drift, Hub, Message, Room, Session } from "../src/index.ts";

/** A peer of a game a host orders, connected to the channel "arena" of its room. */
interface Seat {
  readonly name: string;
  readonly session: Session.Hosted<Parts["e"], Parts["hu"]>;
  readonly connected: Session.Connected<Parts["e"], Parts["hu"]>;
}

/** How many frames of what the peers said the hub has carried to them. */
interface Count {
  carried: number;
}

/** What arrives for a peer, changed on its way. */
type Arrived = (said: Room.Said) => Effect.Effect<Room.Said>;

/**
 * A room whose channels count each frame of what a peer said that arrives,
 * and pass `arrived` what arrived, to change it.
 */
const counted = (
  room: Room.Room,
  count: Count,
  arrived: Arrived = Effect.succeed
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
        Effect.flatMap(channel.receive(), (all) =>
          Effect.forEach(
            all,
            (one): Effect.Effect<Room.Said | Message.Notice> => {
              if (!("bytes" in one)) {
                return Effect.succeed(one);
              }
              count.carried++;
              return arrived(one);
            }
          )
        ),
    })),
});

/** Peers of the coin game, which `host` orders, each in the hub's room. */
const seated = (
  hub: Hub.Hub,
  names: readonly string[],
  host: string,
  options: {
    readonly count?: Count;
    readonly awayFor?: number;
    /** What arrives for one peer, changed: by name. */
    readonly arrived?: Readonly<Record<string, Arrived>>;
  } = {}
): Effect.Effect<Seat[], never, Scope.Scope> =>
  Effect.gen(function* () {
    const count = options.count ?? { carried: 0 };
    const seats: Seat[] = [];
    for (const name of names) {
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
      const room = counted(
        yield* hub.join(name),
        count,
        options.arrived?.[name]
      );
      const connected = yield* Session.connect(session, room, {
        channel: "arena",
        ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
      });
      seats.push({ name, session, connected });
    }
    return seats;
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
  hub: Hub.Hub,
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
        const hub = Hub.make({ delay: { min: 0, max: 4 }, seed: 3 });
        const names = Array.from(
          { length: 48 },
          (_, at) => `p${String(at).padStart(2, "0")}`
        );
        const count: Count = { carried: 0 };
        const seats = yield* seated(hub, names, "p00", { count });
        const host = seats[0]!;
        const act = players(11);
        let issued = 0;
        for (let step = 0; step < 300; step++) {
          hub.step();
          for (const seat of seats) {
            if (yield* act(seat)) {
              issued++;
            }
            yield* seat.connected.tick();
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
        expect(count.carried).toBeGreaterThanOrEqual(turns);
        expect(count.carried).toBeLessThan(
          turns + issued + 2 * 47 * (300 / HZ)
        );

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
            // A hundred ticks on, every other peer is as near the host as ever.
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
    "is made with a host among its peers, with no delay and no ahead",
    () =>
      Effect.gen(function* () {
        const made = (options: object) =>
          thrown(
            Session.make(CoinGame, {
              me: "ada",
              others: ["grace"],
              hz: HZ,
              ...options,
            }).pipe(Seed.withSeed(5))
          );
        expect(yield* made({ host: "linus" })).toThrow(
          /"linus" is not one of the peers/u
        );
        expect(yield* made({ host: "grace", ahead: 0 })).toThrow(
          /no delay and no ahead/u
        );
        expect(yield* made({ host: "grace", delay: 2 })).toThrow(
          /no delay and no ahead/u
        );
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
        // A host the compiler knows is none of the peers doesn't compile.
        void Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          // @ts-expect-error "linus" is not a peer of the game
          host: "linus",
          hz: HZ,
        });
      })
  );
});
