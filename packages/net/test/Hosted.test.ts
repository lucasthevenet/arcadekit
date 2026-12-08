/**
 * Sessions ordered by a host: each peer sends its host alone what its player
 * issued, and the host runs each tick and sends every peer what it held.
 */
import { describe, expect, it } from "@effect/vitest";
import { Input, Replay, Seed, Singleton, World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Cause, Effect, Exit } from "effect";

import { thrown } from "../../arcadekit/test/checks.ts";
import {
  CoinGame,
  Drop,
  HZ,
  Purse,
  Tip,
  Whisper,
  moves,
} from "../../arcadekit/test/coinGame.ts";
import { Drift, Hub, Message, Room, Session } from "../src/index.ts";
import {
  FRAME,
  PIECE,
  playedLength,
  turnLength,
} from "../src/Session/frame.ts";
import { AGO, PLAYED_HEAD, TURN_HEAD, sizeOf } from "../src/Session/host.ts";
import {
  caughtUp,
  expectSameAsHost,
  failure,
  hashOf,
  hosting,
  joining,
  opening,
  play,
  players,
  seated,
  stand,
  unsteady,
  until,
} from "./hosts.ts";
import type { Arrived, Seat } from "./hosts.ts";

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

/**
 * The number of each whisper a peer issued and the tick a log has it on, in
 * the log's order.
 */
const whispersOn = (log: readonly Action.LogEntry[], name: string) =>
  moves(log)
    .filter((entry) => entry.from === name && entry.name === Whisper.name)
    .map((entry) => [
      Number.parseInt((entry.payload as typeof Whisper.codec.Type).to),
      entry.tick,
    ]);

/** A name as long as a relay lets a peer's be, 64 characters, most of 3 bytes. */
const long = (name: string) => name.padEnd(64, "€");

/** The name of a channel 1,024 bytes long, the longest a host's peers play on. */
const LONG_CHANNEL = `${"€".repeat(341)}a`;

/** The numbers from 0 up to `count`, but not it. */
const upTo = (count: number) => Array.from({ length: count }, (_, at) => at);

/**
 * The host and ada, peers of a game "mallory" joined and then writes what
 * it sends itself, ticking no more; `send`, which sends the host whispers
 * numbered from `first`, of `lengths` characters, each in a frame of its
 * own; and `step`, which steps the hub and then the host and ada.
 */
const malloryOf = Effect.fnUntraced(function* () {
  const hub = Hub.make();
  let channel: Room.Channel | undefined;
  const [host, ada, mallory] = (yield* seated(
    hub,
    ["arena", "ada", "mallory"],
    "arena",
    {
      around: (room) =>
        room.me === "mallory"
          ? opening(room, (opened) => {
              channel = opened;
            })
          : room,
    }
  )) as [Seat, Seat, Seat];
  /** Sends the host `played`, as having heard every turn since it came in. */
  const write = (played: Omit<Message.Played, "heard">) =>
    Effect.flatMap(
      Effect.orDie(Message.encodePlayed({ ...played, heard: mallory.start })),
      (bytes) => channel!.send(bytes, { to: "arena" })
    );
  return {
    host,
    ada,
    write,
    send: (first: number, lengths: readonly number[]) =>
      Effect.forEach(
        lengths,
        (length, at) =>
          write({
            first: first + at,
            actions: [
              { name: Whisper.name, payload: whisper(first + at, length) },
            ],
          }),
        { discard: true }
      ),
    step: (steps: number) => play(hub, [host, ada], steps),
  };
});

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
        // The tick every peer is at once they all joined.
        const begun = host.connected.app.time.tick;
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
        expect(host.connected.app.time.tick).toBe(begun + 300);
        yield* caughtUp(hub, host, seats);
        expectSameAsHost(yield* stand(host, seats));
        const applied = moves(host.connected.app.actionLog).length;
        expect(applied).toBeGreaterThan(issued * 0.95);
        // Every peer issued, the host too.
        const issuers = new Set(
          moves(host.connected.app.actionLog).map((entry) => entry.from)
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
          yield* Replay.record(last.connected.app),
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
        const begun = host.connected.app.time.tick;
        const act = players(7);
        let fromGrace = 0;
        for (let step = 0; step < 300; step++) {
          if (step === 50) {
            hub.disconnect("grace");
          }
          if (step === 150) {
            // A hundred ticks on, the host has run a tick each step, and
            // every other peer is as near it as ever.
            expect(host.connected.app.time.tick).toBe(begun + 150);
            for (const seat of seats) {
              if (seat !== grace) {
                expect(seat.connected.app.time.tick, seat.name).toBeGreaterThan(
                  host.connected.app.time.tick - 5
                );
              }
            }
            expect(grace.connected.app.time.tick).toBeLessThan(begun + 55);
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
          moves(host.connected.app.actionLog).filter(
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
                {
                  join: (me) => Room.fromWire(wire.wire(me), { me }),
                  step: () => wire.step(),
                },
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
                    yield* seat.connected.app.enqueue(Drop, {
                      by: "ada",
                      value,
                    });
                  }
                  yield* seat.connected.tick();
                }
              }
              yield* caughtUp(wire, host, seats);
              expectSameAsHost(yield* stand(host, seats.slice(1)));
              for (const [seat, count] of issued) {
                expect(
                  dropsBy(host.connected.app.actionLog, seat.name),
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
      const now = host.connected.app.time.tick;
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
      expect(dropsBy(grace.connected.app.actionLog, "linus")).toEqual([]);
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
        const begun = ada.connected.app.time.tick;
        // Grace is cut off as soon as she joined, and the host plays all the
        // same.
        hub.disconnect("grace");
        for (let step = 0; step < 40; step++) {
          if (step === 15) {
            expect(ada.connected.app.time.tick).toBe(begun + 15);
            expect(grace.connected.app.time.tick).toBe(begun);
            hub.reconnect("grace");
          }
          hub.step();
          if (step < 3) {
            yield* ada.connected.app.enqueue(Tip, { amount: 1 });
          }
          if (step === 10 || step === 20) {
            yield* grace.connected.app.enqueue(Tip, { amount: 1 });
          }
          yield* ada.connected.tick();
          yield* grace.connected.tick();
        }
        yield* caughtUp(hub, ada, [ada, grace]);
        expectSameAsHost(yield* stand(ada, [grace]));
        const purse = yield* grace.connected.app.read(Singleton.Read(Purse));
        expect([purse.ada, purse.grace]).toEqual([3, 2]);
        // The host's own move applies on its next tick: it waits for nobody.
        const first = moves(ada.connected.app.actionLog).find(
          (entry) => entry.from === "ada"
        );
        expect(first?.tick).toBe(begun);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "is ordered by a host with no player, a server, that the game gives nothing to do",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 1 });
        const seats = yield* seated(hub, ["server", "ada", "grace"], "server");
        const [server, ada, grace] = seats as [Seat, Seat, Seat];
        const begun = server.connected.app.time.tick;
        // A player cut off holds up neither the server nor the other player.
        hub.disconnect("grace");
        for (let step = 0; step < 40; step++) {
          if (step === 15) {
            expect(server.connected.app.time.tick).toBe(begun + 15);
            expect(ada.connected.app.time.tick).toBeGreaterThan(begun + 11);
            expect(grace.connected.app.time.tick).toBe(begun);
            hub.reconnect("grace");
          }
          hub.step();
          if (step < 2) {
            yield* ada.connected.app.enqueue(Tip, { amount: 1 });
          }
          if (step === 20) {
            yield* grace.connected.app.enqueue(Tip, { amount: 1 });
            // The coin game gives a tip only to its players: whatever the
            // server issues, it is refused on every peer.
            yield* server.connected.app.enqueue(Tip, { amount: 1 });
          }
          for (const seat of seats) {
            yield* seat.connected.tick();
          }
        }
        yield* caughtUp(hub, server, seats);
        expectSameAsHost(yield* stand(server, seats));
        for (const seat of seats) {
          const purse = yield* seat.connected.app.read(Singleton.Read(Purse));
          expect([purse.ada, purse.grace], seat.name).toEqual([2, 1]);
        }
        expect(
          moves(grace.connected.app.actionLog)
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
            yield* ada.connected.app.enqueue(Drop, { by: "ada", value: 4 });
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
        const listed: (readonly string[])[] = [];
        for (let step = 0; step < 20; step++) {
          hub.step();
          yield* host.connected.tick();
          yield* ada.connected.tick();
          listed.push(host.connected.away);
        }
        // The host lists grace as away until the tick that finds her away
        // for its awayFor, three ticks, and doesn't wait for her.
        expect(listed).toContainEqual(["grace"]);
        expect(
          listed.filter((away) => away.length > 0).length
        ).toBeLessThanOrEqual(4);
        expect(listed.at(-1)).toEqual([]);
        expect(ada.connected.app.time.tick).toBe(host.connected.app.time.tick);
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
            yield* player.connected.app.enqueue(Drop, {
              by: "ada",
              value: step,
            });
            yield* player.connected.tick();
          }
        }
        hub.step();
        yield* server.connected.tick();
        // Its first turn carries what fits of 6,000 moves, some of each player's.
        const first = moves(server.connected.app.actionLog);
        expect(first.length).toBeLessThan(6000);
        expect(new Set(first.map((entry) => entry.from))).toEqual(
          new Set(names.slice(1))
        );
        yield* play(hub, seats, 60);
        yield* caughtUp(hub, server, seats);
        expect(refused).toEqual([]);
        for (const player of players) {
          expect(dropsBy(server.connected.app.actionLog, player.name)).toEqual(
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
          yield* grace.connected.app.enqueue(Drop, { by: "ada", value: step });
          for (const seat of seats) {
            yield* seat.connected.tick();
          }
        }
        hub.reconnect(grace.name);
        // Its host has what it sends again at once, and puts it on its turns.
        yield* play(hub, seats, 2);
        expect(
          dropsBy(host.connected.app.actionLog, grace.name).length
        ).toBeGreaterThan(0);
        yield* play(hub, seats, 16);
        expect(refused).toEqual([]);
        expect(dropsBy(host.connected.app.actionLog, grace.name)).toEqual(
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
          yield* grace.connected.app.enqueue(Whisper, whisper(step, 300));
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
          whispersBy(host.connected.app.actionLog, "grace").length < 3600;
          steps++
        ) {
          yield* play(hub, seats, 1);
        }
        expect(whispersBy(host.connected.app.actionLog, "grace")).toEqual(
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
        yield* host.connected.app.enqueue(Whisper, whisper(0, 61_336));
        yield* ada.connected.app.enqueue(Whisper, whisper(0, 61_338));
        yield* play(hub, seats, 4);
        const log = moves(host.connected.app.actionLog).filter(
          (entry) => entry.name === Whisper.name
        );
        expect(log).toHaveLength(2);
        expect(new Set(log.map((entry) => entry.from))).toEqual(
          new Set(["ada", "arena"])
        );
        expect(log[0]!.tick).not.toBe(log[1]!.tick);
        yield* caughtUp(hub, host, seats);
        expectSameAsHost(yield* stand(host, [ada]));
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
        yield* grace.connected.app.enqueue(Whisper, whisper(0, 61_337));
        expect(yield* thrown(grace.connected.tick())).toThrow(
          'An action of "ls/Whisper" that "grace" issued takes 61375 bytes on a turn, and a turn of a game a host orders carries 61374 bytes of actions at most'
        );
        yield* play(hub, [host, ada], 3);
        expect(host.connected.stats.held).toBe(0);
        expect(whispersBy(host.connected.app.actionLog, "grace")).toEqual([]);
        // The host's own fails it the same, before its tick runs.
        const tick = host.connected.app.time.tick;
        yield* host.connected.app.enqueue(Whisper, whisper(1, 61_337));
        expect(yield* thrown(host.connected.tick())).toThrow(
          'An action of "ls/Whisper" that "arena" issued takes 61375 bytes on a turn'
        );
        expect(host.connected.app.time.tick).toBe(tick);
        yield* play(hub, [ada], 3);
        expect(ada.connected.app.time.tick).toBe(tick);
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
          yield* ada.connected.app.enqueue(Whisper, whisper(at, 20_000));
        }
        // The tick each of grace's tips goes on: the next the host runs.
        const next: number[] = [];
        for (let step = 0; step < 30; step++) {
          hub.step();
          for (const seat of seats) {
            if (seat === grace && step < 12) {
              next.push(host.connected.app.time.tick);
              yield* grace.connected.app.enqueue(Tip, { amount: 1 });
            }
            yield* seat.connected.tick();
          }
        }
        const log = moves(host.connected.app.actionLog);
        expect(
          log.filter((entry) => entry.from === "grace").map(({ tick }) => tick)
        ).toEqual(next);
        const whispered = log.filter((entry) => entry.name === Whisper.name);
        expect(whispered.at(-1)!.tick).toBeGreaterThan(next.at(-1)!);
        expect(whispersBy(host.connected.app.actionLog, "ada")).toEqual(
          upTo(40)
        );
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
            yield* player.connected.app.enqueue(Whisper, whisper(at, 25_000));
          }
        }
        yield* play(hub, seats, 30);
        const whispered = moves(host.connected.app.actionLog).filter(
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
          expect(whispersBy(host.connected.app.actionLog, player.name)).toEqual(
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
          yield* ada.connected.app.enqueue(Whisper, whisper(at, 20_000));
        }
        let most = 0;
        let steps = 0;
        const frames: number[] = [];
        while (whispersBy(host.connected.app.actionLog, "ada").length < 160) {
          arriving = 0;
          yield* play(hub, seats, 1);
          most = Math.max(most, host.connected.stats.held);
          frames.push(arriving);
          steps++;
        }
        expect(most * 20_000).toBeLessThanOrEqual(16 * FRAME);
        expect(whispersBy(host.connected.app.actionLog, "ada")).toEqual(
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
          yield* ada.connected.app.enqueue(Whisper, whisper(at, length));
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
        expect(whispersBy(host.connected.app.actionLog, "ada")).toEqual(
          upTo(33)
        );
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
        yield* ada.connected.app.enqueue(Drop, { by: "ada", value: 7 });
        let steps = 0;
        for (
          ;
          steps < 3 * HZ &&
          dropsBy(host.connected.app.actionLog, "ada").length === 0;
          steps++
        ) {
          yield* play(hub, seats, 1);
        }
        expect(lost).toBe(true);
        expect(dropsBy(host.connected.app.actionLog, "ada")).toEqual([7]);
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
        yield* grace.connected.app.enqueue(Drop, { by: "grace", value: 7 });
        yield* play(hub, seats, 2 * HZ + 5);
        expect(grace.connected.app.time.tick).toBeLessThan(
          host.connected.app.time.tick - 300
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
        // Once a second from when she came in.
        yield* play(hub, seats, 10 * HZ + 5);
        expect(said).toBe(10);
        // And the host lets go of the turns she says she has.
        expect(host.connected.stats.unheard).toBeLessThanOrEqual(HZ + 5);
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
        expect(host.connected.stats.unheard).toBeGreaterThan(590);
        hub.reconnect("grace");
        // A second on, she has every turn, and has run a fifth of them.
        yield* play(hub, seats, HZ + 5);
        expect(grace.connected.app.time.tick).toBeLessThan(
          host.connected.app.time.tick - 400
        );
        expect(host.connected.stats.unheard).toBeLessThan(10);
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
        expect(most.host.connected.stats.held).toBe(31);
        yield* most.step(40);
        expect(
          whispersBy(most.host.connected.app.actionLog, "mallory")
        ).toEqual(upTo(32));
        yield* most.send(32, [30_680]);
        yield* most.step(2);
        expect(
          whispersBy(most.host.connected.app.actionLog, "mallory")
        ).toEqual(upTo(33));
        // A byte more than 983,040, and it holds one fewer.
        const over = yield* malloryOf();
        yield* over.send(0, [...exactly.slice(1), 30_681]);
        yield* over.step(1);
        expect(over.host.connected.stats.held).toBe(30);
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
        expect(most.host.connected.stats.held).toBe(31);
        yield* most.send(0, [30_680]);
        yield* most.step(40);
        expect(
          whispersBy(most.host.connected.app.actionLog, "mallory")
        ).toEqual(upTo(32));
        // A byte more than 983,040, and the one it is missing has no room.
        const over = yield* malloryOf();
        yield* over.send(1, [...exactly.slice(1), 30_681]);
        yield* over.send(0, [30_680]);
        yield* over.step(40);
        expect(over.host.connected.stats.held).toBe(31);
        expect(
          whispersBy(over.host.connected.app.actionLog, "mallory")
        ).toEqual([]);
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
          yield* host.connected.app.enqueue(Drop, { by: "ada", value: at });
          yield* ada.connected.app.enqueue(Drop, { by: "ada", value: at });
          yield* step(1);
        }
        yield* step(5);
        expect(host.connected.stats.held).toBe(32);
        expect(whispersBy(host.connected.app.actionLog, "mallory")).toEqual([]);
        expect(dropsBy(host.connected.app.actionLog, "arena")).toEqual(
          upTo(30)
        );
        expect(dropsBy(host.connected.app.actionLog, "ada")).toEqual(upTo(30));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds what a peer sent ahead of what it is missing, and takes it all once the rest comes",
    () =>
      Effect.gen(function* () {
        const { host, step, write } = yield* malloryOf();
        const played = (first: number) =>
          write({
            first,
            actions: upTo(5).map((at) => ({
              name: Whisper.name,
              payload: whisper(first + at, 10_000),
            })),
          });
        // Thirty whispers numbered from 100, ahead of the hundred before them.
        for (let first = 100; first < 130; first += 5) {
          yield* played(first);
        }
        yield* step(1);
        expect(host.connected.stats.held).toBe(30);
        // Then every one, in order.
        for (let first = 0; first < 130; first += 5) {
          yield* played(first);
          yield* step(1);
        }
        yield* step(10);
        expect(whispersBy(host.connected.app.actionLog, "mallory")).toEqual(
          upTo(130)
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "puts what a peer issued on the tick it named while that tick is still to come, and on the next tick it runs once it has passed",
    () =>
      Effect.gen(function* () {
        const { host, step, write } = yield* malloryOf();
        yield* step(10);
        // The tick the host runs next, as each word comes.
        const now = host.connected.app.time.tick;
        yield* write({
          first: 0,
          at: now + 5,
          actions: [
            { name: Whisper.name, payload: whisper(0, 10), ago: 3 },
            { name: Whisper.name, payload: whisper(1, 10) },
          ],
        });
        yield* step(10);
        const later = host.connected.app.time.tick;
        yield* write({
          first: 2,
          at: later - 4,
          actions: [{ name: Whisper.name, payload: whisper(2, 10) }],
        });
        yield* step(3);
        expect(whispersOn(host.connected.app.actionLog, "mallory")).toEqual([
          [0, now + 2],
          [1, now + 5],
          [2, later],
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds what a peer issued for a tick far ahead a second at most, and what it issued after that no longer",
    () =>
      Effect.gen(function* () {
        const { host, step, write } = yield* malloryOf();
        yield* step(10);
        const now = host.connected.app.time.tick;
        yield* write({
          first: 0,
          at: now + 1_000_000,
          actions: [
            { name: Whisper.name, payload: whisper(0, 10) },
            // A tick that comes sooner, issued after the far one.
            { name: Whisper.name, payload: whisper(1, 10), ago: 999_999 },
          ],
        });
        yield* step(HZ + 2);
        const later = host.connected.app.time.tick;
        yield* write({
          first: 2,
          at: later,
          actions: [{ name: Whisper.name, payload: whisper(2, 10) }],
        });
        yield* step(2);
        expect(whispersOn(host.connected.app.actionLog, "mallory")).toEqual([
          [0, now + HZ],
          [1, now + HZ],
          [2, later],
        ]);
        expect(host.connected.stats.held).toBe(0);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps the order a peer issued in, and holds nothing a second past the tick it came on, whatever ticks the peer names",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3, 4, 5, 6]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const dice = new Rng(seed);
              const { host, step, write } = yield* malloryOf();
              yield* step(5);
              // The tick each whisper came on, and the one its peer named.
              const words: { readonly came: number; readonly named: number }[] =
                [];
              const sent: Omit<Message.Played, "heard">[] = [];
              for (let round = 0; round < 80; round++) {
                const now = host.connected.app.time.tick;
                const roll = dice.int(0, 4);
                // A tick that passed, one to come, one enormous, one small
                // and so going back, or one about the host's.
                const at =
                  roll === 0
                    ? dice.int(0, now)
                    : roll === 1
                      ? now + dice.int(0, 2 * HZ)
                      : roll === 2
                        ? Number.MAX_SAFE_INTEGER - dice.int(0, 10)
                        : roll === 3
                          ? dice.int(0, 10)
                          : Math.max(0, now + dice.int(-5, 5));
                const first = words.length;
                const actions = upTo(dice.int(0, 3)).map((index) => {
                  const pick = dice.int(0, 3);
                  // None, a few ticks before, more ticks than it is at, or
                  // the most a frame says.
                  const ago =
                    pick === 0
                      ? undefined
                      : pick === 1
                        ? dice.int(0, 5)
                        : pick === 2
                          ? Math.min(
                              at + dice.int(1, 100),
                              Number.MAX_SAFE_INTEGER
                            )
                          : Number.MAX_SAFE_INTEGER;
                  words.push({ came: now, named: at - (ago ?? 0) });
                  return {
                    name: Whisper.name,
                    payload: whisper(first + index, 10),
                    ...(ago === undefined ? {} : { ago }),
                  };
                });
                const played = { first, at, actions };
                sent.push(played);
                yield* write(played);
                // Now and then, a word it said before, again.
                if (dice.int(0, 4) === 0 && sent.length > 1) {
                  yield* write(sent[dice.int(0, sent.length - 2)]!);
                }
                yield* step(dice.int(0, 2));
              }
              yield* step(HZ + 2);
              const landed = whispersOn(
                host.connected.app.actionLog,
                "mallory"
              );
              expect(
                landed.map(([number]) => number),
                `seed ${seed}`
              ).toEqual(upTo(words.length));
              for (const [number, tick] of landed) {
                const { came, named } = words[number!]!;
                expect(
                  tick,
                  `seed ${seed}, whisper ${number}`
                ).toBeGreaterThanOrEqual(
                  Math.max(came, Math.min(named, came + HZ))
                );
                expect(
                  tick,
                  `seed ${seed}, whisper ${number}`
                ).toBeLessThanOrEqual(came + HZ);
              }
              expect(host.connected.stats.held).toBe(0);
            })
          );
        }
        // A tick that isn't whole has no bytes to be said in.
        const exit = yield* Effect.exit(
          Message.encodePlayed({ first: 0, actions: [], heard: 0, at: 2.5 })
        );
        expect(Exit.isFailure(exit)).toBe(true);
      }),
    60_000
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
                  yield* grace.connected.app.enqueue(
                    Whisper,
                    whisper(issued++, 3000)
                  );
                }
                yield* play(hub, seats, 1);
                if (step === 99) {
                  before = whispersBy(
                    host.connected.app.actionLog,
                    "grace"
                  ).length;
                }
              }
              // Each of the 300 turns after the first hundred is full.
              const landed = whispersBy(host.connected.app.actionLog, "grace");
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
          grace.connected.app.time.tick < host.connected.app.time.tick;
          step++
        ) {
          hub.step();
          for (const seat of seats) {
            const before = seat.connected.app.time.tick;
            yield* seat.connected.tick();
            if (seat === grace) {
              ran.push(seat.connected.app.time.tick - before);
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

  /**
   * Grace asks ada, who follows arena, to let her in, over a hub that holds
   * each frame up to a few steps as `seed` says. She is cut off for one to
   * six steps, about when ada first answers her, when `cut` says so. Says
   * how her join ended, and how many steps after she was back it did.
   */
  const misledBy = (seed: number, cut: boolean) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dice = new Rng(seed);
        const most = dice.int(1, 4);
        const hub = Hub.make({ delay: { min: 0, max: most }, seed });
        const seats = yield* seated(hub, ["arena", "ada", "edsger"], "arena");
        yield* seats[1]!.connected.app.enqueue(Tip, { amount: 1 });
        const from = cut ? dice.int(0, 8) : -1;
        const back = cut ? from + dice.int(1, 6) : 0;
        const [done] = yield* until(
          hub,
          seats.map((seat) => seat.connected),
          [joining(hub, "grace", "ada")],
          {
            before: (step) => {
              if (step === from) {
                hub.disconnect("grace");
              }
              if (step === back) {
                hub.reconnect("grace");
              }
            },
          }
        );
        yield* play(hub, seats, 5);
        yield* caughtUp(hub, seats[0]!, seats);
        expectSameAsHost(yield* stand(seats[0]!, seats.slice(1)));
        expect(moves(seats[2]!.connected.app.actionLog)).toHaveLength(1);
        return { failed: failure(done!.exit), most, after: done!.step - back };
      })
    );

  it.effect(
    "fails a peer that asks a peer that follows another host with Drift.Unlike, which says whom to join, within a second, and goes on for the others",
    () =>
      Effect.gen(function* () {
        for (const seed of [1, 2, 3, 4, 5]) {
          const { after, failed } = yield* misledBy(seed, false);
          expect(failed, `seed ${seed}`).toBeInstanceOf(Drift.Unlike);
          expect([
            (failed as Drift.Unlike).other,
            (failed as Drift.Unlike).differ,
          ]).toEqual(["ada", ["host"]]);
          expect(after, `seed ${seed}`).toBeLessThanOrEqual(HZ);
        }
      }),
    60_000
  );

  it.effect(
    "fails it within a second of its coming back when the answer was lost while it was cut off",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 50; seed++) {
          const { after, failed, most } = yield* misledBy(seed, true);
          expect(failed, `seed ${seed}`).toBeInstanceOf(Drift.Unlike);
          // It asks again once its channel hears that its host is on it, and
          // a second after, and the peer it asks answers once a second at
          // most, so one of the two is answered: a second and three frames'
          // way at most.
          expect(after, `seed ${seed}`).toBeLessThanOrEqual(HZ + 3 * most);
        }
      }),
    120_000
  );

  it.effect(
    "answers a peer that asks it to let it in, though it isn't the host, with the host it follows, to that peer alone, once a second however much comes, and takes nothing a peer sends its host",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada"], "arena");
        const [arena, ada] = seats as [Seat, Seat];
        // Grace and linus write what they send themselves: grace asks ada to
        // let her in, and mallory sends her what a peer sends its host.
        const grace = yield* (yield* hub.join("grace")).channel("arena");
        const linus = yield* (yield* hub.join("linus")).channel("arena");
        const mallory = yield* (yield* hub.join("mallory")).channel("arena");
        const ask = yield* Effect.orDie(
          Message.encodeAsk({ id: 1, game: 0, hz: HZ })
        );
        const played = yield* Effect.orDie(
          Message.encodePlayed({
            first: 0,
            actions: [{ name: Tip.name, payload: { amount: 1 } }],
            heard: 0,
          })
        );
        /** What arrived for a peer that ada said it follows, as she says it. */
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
            yield* grace.send(ask, { to: "ada" });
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
        expect(toGrace[0]).toMatchObject({ host: "arena", hz: HZ });
        // Once every second of ada's ticks, to the tick.
        expect([came[1]! - came[0]!, came[2]! - came[1]!]).toEqual([HZ, HZ]);
        expect(toLinus).toEqual([]);
        expect(toMallory).toEqual([]);
        // Ada plays on all the while, and nobody took mallory's tips.
        expect(ada.connected.drifted).toBeUndefined();
        expect(ada.connected.app.time.tick).toBeGreaterThan(
          arena.connected.app.time.tick - 3
        );
        expect(moves(arena.connected.app.actionLog)).toEqual([]);
        expect(moves(ada.connected.app.actionLog)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails a peer whose host never comes with Session.AwayTooLong as it joins, which names the host",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        // Three of its calls, a tick's time each.
        const awayFor = (3 / HZ) * 1000;
        const [done] = yield* until(
          hub,
          [],
          [joining(hub, "ada", "arena", { awayFor })]
        );
        expect(done?.exit).toEqual(
          Exit.fail(new Session.AwayTooLong({ peers: ["arena"], awayFor }))
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails a peer made otherwise than its host with Drift.Unlike as it joins, saying how, and goes on for the host and the others",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada"], "arena");
        const [arena, ada] = seats as [Seat, Seat];
        yield* ada.connected.app.enqueue(Tip, { amount: 1 });
        /** How `name` joining fails, made with `options`. */
        const unlike = Effect.fnUntraced(function* (
          name: string,
          options: {
            readonly hz?: number;
            readonly alike?: string;
            readonly host?: string;
          }
        ) {
          const room = yield* hub.join(name);
          const [done] = yield* until(
            hub,
            seats.map((seat) => seat.connected),
            [
              Session.join(CoinGame, room, {
                channel: "arena",
                host: options.host ?? "arena",
                hz: options.hz ?? HZ,
                ...(options.alike === undefined
                  ? {}
                  : { alike: options.alike }),
              }).pipe(Effect.provide(Input.layer(Input.makeManualSource()))),
            ]
          );
          const failed = failure(done!.exit);
          expect(failed).toBeInstanceOf(Drift.Unlike);
          return failed as Drift.Unlike;
        });
        const other = yield* unlike("linus", { alike: "build 2" });
        expect([other.other, other.differ]).toEqual(["arena", ["alike"]]);
        const faster = yield* unlike("edsger", { hz: 60 });
        expect([faster.other, faster.differ]).toEqual(["arena", ["hz"]]);
        // Ada isn't the host, and says who is.
        const misled = yield* unlike("grace", { host: "ada" });
        expect([misled.other, misled.differ]).toEqual(["ada", ["host"]]);
        expect(misled.message).toContain(
          `"grace" asked "ada" to let it in, and "ada" isn't the host of its game: "arena" is. Join "arena"`
        );
        yield* play(hub, seats, 5);
        yield* caughtUp(hub, arena, seats);
        expectSameAsHost(yield* stand(arena, [ada]));
        expect(moves(ada.connected.app.actionLog)).toHaveLength(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "bounds the name of its channel by what a relay takes, 1,024 bytes, for the host and a peer that joins it, and a session every peer orders plays on any",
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
        // A host and its peer play on a name of 1,024 bytes.
        const [host] = yield* seated(hub, ["grace", "linus"], "grace", {
          channel: LONG_CHANNEL,
        });
        expect(yield* host!.connected.tick()).toBe(true);
        const longer = `${LONG_CHANNEL}a`;
        expect(
          yield* thrown(hosting(hub, "edsger", { channel: longer }))
        ).toThrow(/"€€€€€€€€€€€€€€€€…" takes 1025 bytes/u);
        expect(
          yield* thrown(joining(hub, "barbara", "grace", { channel: longer }))
        ).toThrow(/"€€€€€€€€€€€€€€€€…" takes 1025 bytes/u);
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
        /** A whole number up to the greatest a frame says, drawn from `from`. */
        const largeOf = (from: Rng) =>
          from.int(0, 2_097_151) * 4_294_967_296 + from.int(0, 4_294_967_295);
        const large = () => largeOf(dice);
        // Dice of their own for how many ticks before an action names, so
        // that the rest are drawn as they were.
        const ago = new Rng(727);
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
          const head = TURN_HEAD;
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
          // A peer that runs ahead says the tick it is at, and of an action
          // that names another tick, how many ticks before: `AGO` more at
          // most for each such action.
          const agos = actions.map(() =>
            ago.int(0, 2) > 0
              ? 0
              : ago.int(0, 1) === 0
                ? ago.int(1, 100)
                : Math.max(1, largeOf(ago))
          );
          const ahead: Message.Played = {
            ...said,
            actions: said.actions.map((action, at) =>
              agos[at] === 0 ? action : { ...action, ago: agos[at]! }
            ),
            at: largeOf(ago),
          };
          expect(sure(playedLength(ahead))).toBeLessThanOrEqual(
            PLAYED_HEAD + sum + agos.filter((given) => given !== 0).length * AGO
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
        // An action that fits on a turn fits alone in what a peer sends its
        // host, with the tick it names.
        expect(PLAYED_HEAD + AGO).toBeLessThanOrEqual(TURN_HEAD);
      }),
    120_000
  );

  it.effect(
    "fits a piece of a save, and each word of a peer coming in, in a frame, whatever its numbers",
    () =>
      Effect.gen(function* () {
        // The greatest whole number a frame says.
        const most = 2 ** 53 - 1;
        const piece = yield* Message.encodePiece({
          id: most,
          at: most,
          of: most,
          tick: most,
          bytes: new Uint8Array(PIECE).fill(255),
        });
        expect(piece.length).toBeLessThanOrEqual(FRAME);
        expect(FRAME - piece.length).toBe(17);
        for (const said of [
          Message.encodeHave({ id: most, have: most, heard: most }),
          Message.encodeGone({ tick: most }),
          Message.encodeRefused({ id: most }),
        ]) {
          expect((yield* said).length).toBeLessThan(64);
        }
      }).pipe(Effect.orDie)
  );
});
