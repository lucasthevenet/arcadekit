/**
 * A peer of a game a host orders that runs ahead of its host's turns, with
 * what its own player issued: it sees each of its actions on the tick it
 * issued it, and names that tick to its host, which puts it there.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Commands,
  Component,
  Field,
  Input,
  Replay,
  Seed,
  System,
  Time,
  World,
} from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Cause, Effect, Exit, Scope } from "effect";

import { thrown, unwrap } from "../../arcadekit/test/checks.ts";
import { CoinGame, Drop, HZ, moves } from "../../arcadekit/test/coinGame.ts";
import { Duo, placesOf } from "../../arcadekit/test/duo.ts";
import { withSource } from "../../arcadekit/test/platformer.ts";
import { Drift, Hub, Message, Room, Session } from "../src/index.ts";
import {
  Hall,
  Hallway,
  Pile,
  Tap,
  Taps,
  entered,
  expectSureAsHost,
  hosting,
  kit,
  level,
  sureBeside,
  sureOf,
  walk,
} from "./hallway.ts";
import {
  failure,
  hashOf,
  play,
  players,
  saying,
  seated,
  unsteady,
  until,
} from "./hosts.ts";
import type { Arrived, Seat } from "./hosts.ts";

/** The numbers from 0 up to `count`, but not it. */
const upTo = (count: number) => Array.from({ length: count }, (_, at) => at);

/**
 * A room whose channels hold each frame that arrives for as many more of
 * their receives as `lag` says of it when it arrives.
 */
const lagging = (
  room: Room.Room,
  lag: (said: Room.Said) => number
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => {
      let receives = 0;
      let held: {
        readonly at: number;
        readonly said: Room.Said | Message.Notice;
      }[] = [];
      return {
        send: channel.send,
        receive: () =>
          Effect.map(channel.receive(), (all) => {
            receives++;
            for (const said of all) {
              held.push({
                at: receives + ("bytes" in said ? lag(said) : 0),
                said,
              });
            }
            const due = held.filter(({ at }) => at <= receives);
            held = held.filter(({ at }) => at > receives);
            return due.map(({ said }) => said);
          }),
      };
    }),
});

/** The value of each drop a peer issued and the tick a log has it on, in the log's order. */
const dropsOn = (log: readonly Action.LogEntry[], name: string) =>
  moves(log)
    .filter((entry) => entry.from === name && entry.name === Drop.name)
    .map((entry) => [
      (entry.payload as typeof Drop.codec.Type).value,
      entry.tick,
    ]);

/**
 * Checks that a peer is sure of every tick up to its host's, and ran each as
 * its host did: its log up to there is the host's, with a hash check on each
 * tick that says its world was the host's.
 */
const expectSure = (host: Seat, peer: Seat): void => {
  const tick = host.connected.app.time.tick;
  expect({
    confirmed: peer.connected.confirmed,
    log: sureOf(peer.connected.app.actionLog, peer.connected.confirmed),
    drifted: peer.connected.drifted,
  }).toEqual({
    confirmed: tick,
    log: sureOf(
      host.connected.app.actionLog.filter((entry) => entry.tick >= peer.start),
      tick
    ),
    drifted: undefined,
  });
};

/** Steps the hub and every peer but the host until each is sure of every tick before the host's. */
const settle = Effect.fnUntraced(function* (
  hub: Pick<Hub.Hub, "step">,
  host: Seat,
  seats: readonly Seat[]
) {
  const goal = host.connected.app.time.tick;
  for (
    let step = 0;
    step < 200 && seats.some((seat) => seat.connected.confirmed < goal);
    step++
  ) {
    hub.step();
    for (const seat of seats) {
      if (seat !== host) {
        yield* seat.connected.tick();
      }
    }
  }
});

/** How far a peer's tick is past its host's. */
const leadOf = (host: Seat, peer: Seat): number =>
  peer.connected.app.time.tick - host.connected.app.time.tick;

describe("a peer of a host that runs ahead", () => {
  it.effect(
    "shows its player each action on the tick it issued it, and its host puts it on that tick, over a wire that takes 0 to 3 more steps each way, going back never",
    () =>
      Effect.gen(function* () {
        for (const [up, down] of [
          [0, 0],
          [1, 1],
          [2, 2],
          [0, 3],
          [3, 0],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make();
              const seats = yield* seated(hub, ["arena", "ada"], "arena", {
                ahead: 8,
                around: (room) =>
                  lagging(room, () => (room.me === "arena" ? up : down)),
              });
              const [host, ada] = seats as [Seat, Seat];
              // Two seconds to find its pace.
              const leads: number[] = [];
              for (let step = 0; step < 2 * HZ; step++) {
                yield* play(hub, seats, 1);
                leads.push(leadOf(host, ada));
              }
              const issued: (readonly [number, number])[] = [];
              for (let value = 0; value < 600; value++) {
                hub.step();
                yield* host.connected.tick();
                const tick = ada.connected.app.time.tick;
                yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
                yield* ada.connected.tick();
                issued.push([value, tick]);
                leads.push(leadOf(host, ada));
                // In its world at once, on the tick it issued it.
                expect(
                  dropsOn(ada.connected.app.actionLog, "ada").at(-1),
                  `${up} and ${down}: ${value}`
                ).toEqual([value, tick]);
              }
              // A second more for the host to run the last of them.
              yield* play(hub, seats, HZ);
              yield* settle(hub, host, seats);
              // Within half a second it leads its host by as many ticks as
              // its words take to come, up + 1, and none to two more, so that
              // they come none to two ticks early, and holds that lead.
              const [lead, ...others] = new Set(leads.slice(HZ / 2));
              expect(others, `${up} and ${down}`).toEqual([]);
              expect(lead, `${up} and ${down}`).toBeGreaterThanOrEqual(up + 1);
              expect(lead, `${up} and ${down}`).toBeLessThanOrEqual(up + 3);
              expect(dropsOn(host.connected.app.actionLog, "ada")).toEqual(
                issued
              );
              expect(ada.connected.stats.rewinds).toBe(0);
              expectSure(host, ada);
              // It holds no turn it is sure of.
              expect(ada.connected.stats.held, `${up} and ${down}`).toBe(0);
            })
          );
        }
      })
  );

  it.effect(
    "waits for its host at the turn it is missing, as far past it as it may run and no further, though it has the turns after, and goes on when that turn comes",
    () =>
      Effect.gen(function* () {
        for (const ahead of [0, 2]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make();
              // One turn of her host's comes twelve of her calls late.
              let late: number | undefined;
              const seats = yield* seated(hub, ["arena", "ada"], "arena", {
                ahead,
                around: (room) =>
                  room.me === "ada"
                    ? lagging(room, (said) => {
                        const turn = Message.decodeTurn(said.bytes);
                        return Exit.isSuccess(turn) && turn.value.tick === late
                          ? 12
                          : 0;
                      })
                    : room,
              });
              const [host, ada] = seats as [Seat, Seat];
              yield* play(hub, seats, 2 * HZ);
              late = host.connected.app.time.tick + 3;
              const waits: number[] = [];
              let held = 0;
              for (let step = 0; step < 24; step++) {
                hub.step();
                yield* host.connected.tick();
                const ran = yield* ada.connected.tick();
                const { app, stats, waitingFor } = ada.connected;
                expect(app.time.tick, `${ahead}: ${step}`).toBeLessThanOrEqual(
                  Math.max(late + ahead, ada.connected.confirmed + ahead)
                );
                expect(stats.kept, `${ahead}: ${step}`).toBeLessThanOrEqual(
                  ahead
                );
                // As far as she may run, she runs nothing and says whom she
                // waits for, with the turns after it in hand.
                if (
                  ada.connected.confirmed === late &&
                  app.time.tick === late + ahead &&
                  !ran
                ) {
                  waits.push(step);
                  held = Math.max(held, stats.held);
                  expect(waitingFor, `${ahead}: ${step}`).toEqual(["arena"]);
                }
              }
              // Every call from the one that found her that far to the one
              // the turn came on.
              expect(waits.length, `${ahead}`).toBeGreaterThanOrEqual(8);
              expect(held, `${ahead}`).toBeGreaterThanOrEqual(8);
              expect(waits, `${ahead}`).toEqual(
                upTo(waits.length).map((at) => waits[0]! + at)
              );
              yield* play(hub, seats, HZ);
              yield* settle(hub, host, seats);
              expectSure(host, ada);
              expect(ada.connected.stats.held, `${ahead}`).toBe(0);
            })
          );
        }
      })
  );

  it.effect(
    "moves a peer's hero by that peer's own keys, on its host's world as on its own, whether it runs ahead or not",
    () =>
      Effect.gen(function* () {
        const Marching = App.define({ plugins: [Duo] });
        for (const ahead of [0, 8]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const ada = yield* Session.host(
                Marching,
                yield* hub.join("ada"),
                { channel: "duo", hz: HZ }
              ).pipe(Seed.withSeed(1), withSource(Input.makeManualSource()));
              const keys = Input.makeManualSource();
              const [joined] = yield* until(
                hub,
                [ada],
                [
                  Session.join(Marching, yield* hub.join("grace"), {
                    channel: "duo",
                    host: "ada",
                    hz: HZ,
                    ahead,
                  }).pipe(withSource(keys)),
                ]
              );
              const grace = unwrap(joined!.exit);
              // Two seconds to find her pace, then ten ticks with the key
              // down.
              const steps = Effect.fnUntraced(function* (count: number) {
                for (let step = 0; step < count; step++) {
                  hub.step();
                  yield* ada.tick();
                  yield* grace.tick();
                }
              });
              yield* steps(2 * HZ);
              keys.press("KeyD");
              yield* steps(10);
              keys.release("KeyD");
              yield* steps(HZ);
              expect(grace.confirmed, `${ahead}`).toBeGreaterThan(
                ada.app.time.tick - HZ / 2
              );
              expect(yield* placesOf(ada.app), `${ahead}`).toEqual({
                ada: 0,
                grace: 10,
              });
              expect(yield* placesOf(grace.app), `${ahead}`).toEqual({
                ada: 0,
                grace: 10,
              });
              expect(grace.drifted, `${ahead}`).toBeUndefined();
            })
          );
        }
      })
  );

  it.effect(
    "goes back when a turn holds another peer's action for a tick it ran without it, and ends on its host's world",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          ahead: 8,
        });
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        const issued: (readonly [number, number])[] = [];
        for (let value = 0; value < 300; value++) {
          hub.step();
          yield* host.connected.tick();
          const tick = ada.connected.app.time.tick;
          yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
          yield* ada.connected.tick();
          issued.push([value, tick]);
          if (value % 5 === 0) {
            yield* grace.connected.app.enqueue(Drop, { by: "grace", value });
          }
          yield* grace.connected.tick();
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        expect(dropsOn(host.connected.app.actionLog, "ada")).toEqual(issued);
        // Each goes back once for each drop of the other's, which it ran
        // its tick without, and runs again the two ticks since.
        expect(ada.connected.stats).toMatchObject({
          rewinds: 300 / 5,
          resimulated: (2 * 300) / 5,
        });
        expect(grace.connected.stats).toMatchObject({
          rewinds: 300,
          resimulated: 2 * 300,
        });
        expectSure(host, ada);
        expectSure(host, grace);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "puts each action on the tick it named while a trip there and back takes as many ticks as it may run ahead, 8, from the tick a frame is sent on to the tick it is read, and comes too late with nearly every one at 9",
    () =>
      Effect.gen(function* () {
        // Steps a frame is held for, up then down, and how many times it
        // goes back as it issues 300 actions: never while each comes in
        // time, and about once a tick once they come too late. The host
        // ticks before the peer on each step, so it reads what the peer sent
        // a tick after, and the peer reads a turn on the tick it is sent: a
        // trip takes up + 1 + down ticks.
        for (const [up, down, back] of [
          [4, 3, 0],
          [3, 4, 0],
          [7, 0, 0],
          [0, 7, 0],
          [4, 4, 292],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make();
              const seats = yield* seated(hub, ["arena", "ada"], "arena", {
                ahead: 8,
                around: (room) =>
                  lagging(room, () => (room.me === "arena" ? up : down)),
              });
              const [host, ada] = seats as [Seat, Seat];
              yield* play(hub, seats, 2 * HZ);
              const before = ada.connected.stats.rewinds;
              for (let value = 0; value < 300; value++) {
                hub.step();
                yield* host.connected.tick();
                yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
                yield* ada.connected.tick();
              }
              expect(
                ada.connected.stats.rewinds - before,
                `${up + 1} up and ${down} down`
              ).toBe(back);
            })
          );
        }
      })
  );

  it.effect(
    "puts its actions on the ticks it named again soon after its words take twice as long, and leads its host by less again once they take half",
    () =>
      Effect.gen(function* () {
        let up = 2;
        const hub = Hub.make();
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          ahead: 8,
          around: (room) => lagging(room, () => (room.me === "arena" ? up : 2)),
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        const issued: (readonly [number, number])[] = [];
        const leads: number[] = [];
        for (let value = 0; value < 12 * HZ; value++) {
          if (value === 2 * HZ) {
            up = 4;
          }
          if (value === 6 * HZ) {
            up = 2;
          }
          hub.step();
          yield* host.connected.tick();
          const tick = ada.connected.app.time.tick;
          yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
          yield* ada.connected.tick();
          issued.push([value, tick]);
          leads.push(leadOf(host, ada));
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        const landed = new Map(
          dropsOn(host.connected.app.actionLog, "ada") as [number, number][]
        );
        const off = issued
          .filter(([value, tick]) => landed.get(value) !== tick)
          .map(([value]) => value);
        // Words on their way as they began to take longer came late, and so
        // did those it said until it led by two ticks more: 14 in all, the
        // last 12 steps after. Each sent it back once.
        expect(off).toEqual(upTo(14).map((at) => 2 * HZ - 1 + at));
        expect(ada.connected.stats.rewinds).toBe(off.length);
        expect(leads.slice(0, 2 * HZ)).toEqual(Array(2 * HZ).fill(4));
        expect(leads.slice(3 * HZ, 6 * HZ)).toEqual(Array(3 * HZ).fill(6));
        // A second and a half after its words take half as long, it leads by
        // as little as it did at first: early for a second, then a word of it.
        expect(leads.findIndex((lead, at) => at >= 6 * HZ && lead < 6)).toBe(
          6 * HZ + 44
        );
        expect(leads.slice(8 * HZ)).toEqual(Array(4 * HZ).fill(4));
        expectSure(host, ada);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "gives up as much of its lead as the slowest of its words in a second leaves it, though they take 4 steps and 1 by turns, so that none comes late",
    () =>
      Effect.gen(function* () {
        // Its words take 7 steps for two seconds, then 1 for a third of a
        // second, and 4 and 1 by turns from there, two thirds of a second
        // each: 3 ticks earlier on each quarter of a second that holds words
        // of 1 alone, whose word of how early may be the last of a second.
        let up = 7;
        const hub = Hub.make();
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          ahead: 8,
          around: (room) => lagging(room, () => (room.me === "arena" ? up : 0)),
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        const issued: (readonly [number, number])[] = [];
        const leads: number[] = [];
        for (let value = 0; value < 10 * HZ; value++) {
          if (value >= 2 * HZ) {
            up = Math.floor((value - 2 * HZ + 10) / 20) % 2 === 0 ? 1 : 4;
          }
          hub.step();
          yield* host.connected.tick();
          const tick = ada.connected.app.time.tick;
          yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
          yield* ada.connected.tick();
          issued.push([value, tick]);
          leads.push(leadOf(host, ada));
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        const landed = new Map(
          dropsOn(host.connected.app.actionLog, "ada") as [number, number][]
        );
        const off = issued
          .filter(([value, tick]) => landed.get(value) !== tick)
          .map(([value]) => value);
        // It leads by what words of 4 take and 2 more, from 8, and each lands
        // on the tick it named.
        expect(leads.slice(4 * HZ)).toEqual(Array(6 * HZ).fill(6));
        expect(off).toEqual([]);
        expect(ada.connected.stats.rewinds).toBe(0);
        expectSure(host, ada);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "gives up no lead it no longer has once a hitch leaves it behind its host's turns as it slows, and leads by as much as before half a second after it catches up",
    () =>
      Effect.gen(function* () {
        // Its words take 7 steps, then 1: a second later it begins to give
        // up 6 ticks of its lead, and isn't ticked for 20 steps as it does.
        let up = 7;
        const hub = Hub.make();
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          ahead: 8,
          around: (room) => lagging(room, () => (room.me === "arena" ? up : 0)),
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        up = 1;
        const [from, hitch] = [40, 20];
        const issued: (readonly [number, number])[] = [];
        const leads: number[] = [];
        for (let value = 0; value < 6 * HZ; value++) {
          hub.step();
          yield* host.connected.tick();
          if (value < from || value >= from + hitch) {
            const tick = ada.connected.app.time.tick;
            yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
            yield* ada.connected.tick();
            issued.push([value, tick]);
          }
          leads.push(leadOf(host, ada));
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        const landed = new Map(
          dropsOn(host.connected.app.actionLog, "ada") as [number, number][]
        );
        const off = issued
          .filter(([value, tick]) => landed.get(value) !== tick)
          .map(([value]) => value);
        // It was slowing as the hitch began, and leads by 7 less after it.
        expect(leads.slice(from - 5, from + 1)).toEqual([7, 7, 6, 6, 5, 4]);
        // It runs its host's turns four a call, leads by one tick a third of
        // a second, too little for its words, and by what they take and 2
        // more once its host says they come late.
        expect(leads.slice(from + hitch, from + hitch + 5)).toEqual([
          -12, -9, -6, -3, 0,
        ]);
        expect(leads.slice(from + hitch + 5, from + hitch + HZ / 2)).toEqual(
          Array(10).fill(1)
        );
        expect(leads.slice(from + hitch + HZ / 2)).toEqual(
          Array(6 * HZ - from - hitch - HZ / 2).fill(3)
        );
        expect(off).toEqual(upTo(16).map((at) => from + hitch + at));
        expectSure(host, ada);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "ends on its host's world when its words take longer than it may run ahead, going back on most ticks",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const seats = yield* seated(hub, ["arena", "ada"], "arena", {
          ahead: 4,
          around: (room) => lagging(room, () => 4),
        });
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        const leads = new Set<number>();
        const issued: (readonly [number, number])[] = [];
        for (let value = 0; value < 300; value++) {
          hub.step();
          yield* host.connected.tick();
          const tick = ada.connected.app.time.tick;
          yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
          yield* ada.connected.tick();
          issued.push([value, tick]);
          leads.add(leadOf(host, ada));
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        // Five steps from its host's turns, it runs four past them, at its
        // host's tick at most: each action comes five ticks after the one it
        // named, and the host puts it on the next it runs, one a tick.
        expect([...leads]).toEqual([0]);
        const landed = dropsOn(host.connected.app.actionLog, "ada");
        expect(landed).toEqual(
          issued.map(([value, tick]) => [value, tick + 5])
        );
        // So its guesses are wrong on each tick from the first it named to
        // the last its host put one on: it goes back once on each, 304 times,
        // and runs again the four ticks it is ahead each time.
        const first = issued[0]![1];
        const last = landed.at(-1)![1]!;
        expect(ada.connected.stats.rewinds).toBe(last - first);
        expect(ada.connected.stats.rewinds).toBe(304);
        expect(ada.connected.stats.resimulated).toBe(
          4 * ada.connected.stats.rewinds
        );
        expectSure(host, ada);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops with Drift.Drifted on the tick a turn made it differ once it is sure of it, though it ran past it, and runs no tick on the call it is sure",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 9 });
        // Once all are in, the first turn with an action in it reaches ada
        // without it.
        let armed = false;
        let forged: number | undefined;
        const dropped: Arrived = (said) => {
          const turn = Message.decodeTurn(said.bytes);
          if (
            !armed ||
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
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          ahead: 8,
          arrived: { ada: dropped },
        });
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        // Ada leads her host as she should, then the forger wakes.
        yield* play(hub, seats, 2 * HZ);
        armed = true;
        let stopped: unknown;
        let at = 0;
        let was = 0;
        for (let step = 0; step < 60; step++) {
          hub.step();
          if (step === 3) {
            yield* grace.connected.app.enqueue(Drop, { by: "grace", value: 4 });
          }
          for (const seat of seats) {
            if (seat === ada && stopped !== undefined) {
              continue;
            }
            const before = seat.connected.app.time.tick;
            const exit = yield* Effect.exit(seat.connected.tick());
            if (Exit.isFailure(exit)) {
              expect(seat).toBe(ada);
              stopped = Cause.squash(exit.cause);
              at = ada.connected.app.time.tick;
              was = before;
            }
          }
        }
        expect(forged).toBeDefined();
        expect(stopped).toBeInstanceOf(Drift.Drifted);
        const drifted = stopped as Drift.Drifted;
        expect(drifted.tick).toBe(forged! + 1);
        // It ran past that tick, unsure of it, and stopped once it was sure:
        // on the call the turns that make it sure came, before it ran on.
        expect(at).toBeGreaterThan(drifted.tick);
        expect(at).toBe(was);
        expect(ada.connected.drifted).toBe(drifted);
        yield* settle(hub, host, [host, grace]);
        expectSure(host, grace);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "stops with Drift.Drifted on the tick a turn made it differ, though it ran that tick as it caught up with its host's turns after a hitch",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 9 });
        // Once all are in, the first turn with an action in it reaches ada
        // without it.
        let armed = false;
        let forged: number | undefined;
        const dropped: Arrived = (said) => {
          const turn = Message.decodeTurn(said.bytes);
          if (
            !armed ||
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
        const seats = yield* seated(hub, ["arena", "ada", "grace"], "arena", {
          ahead: 8,
          arrived: { ada: dropped },
        });
        const [host, ada, grace] = seats as [Seat, Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        armed = true;
        let stopped: unknown;
        let at = 0;
        for (let step = 0; step < 60; step++) {
          hub.step();
          if (step === 6) {
            yield* grace.connected.app.enqueue(Drop, { by: "grace", value: 4 });
          }
          for (const seat of seats) {
            // Ada stops for 18 steps, and runs the turn it was sent without
            // the drop with the turns it caught up with, sure of each.
            if (seat === ada && (stopped !== undefined || step < 18)) {
              continue;
            }
            const exit = yield* Effect.exit(seat.connected.tick());
            if (Exit.isFailure(exit)) {
              expect(seat).toBe(ada);
              stopped = Cause.squash(exit.cause);
              at = ada.connected.app.time.tick;
            }
          }
        }
        expect(forged).toBeDefined();
        expect(stopped).toBeInstanceOf(Drift.Drifted);
        const drifted = stopped as Drift.Drifted;
        expect(drifted.tick).toBe(forged! + 1);
        // It ran no tick past it.
        expect(at).toBe(drifted.tick);
        expect(ada.connected.drifted).toBe(drifted);
        yield* settle(hub, host, [host, grace]);
        expectSure(host, grace);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "finds no drift in 2,000 ticks of guesses gone wrong, over a wire that brings some frames twice and holds some back, and each peer's recording plays back alone",
    () =>
      Effect.gen(function* () {
        let rooms = 0;
        const hub = Hub.make({ delay: { min: 0, max: 2 }, seed: 4 });
        const seats = yield* seated(
          hub,
          ["arena", "ada", "grace", "edsger"],
          "arena",
          {
            ahead: 8,
            around: (room) => unsteady(room, new Rng(31 + rooms++)),
          }
        );
        const [host, ...peers] = seats as [Seat, ...Seat[]];
        const act = players(17);
        for (let step = 0; step < 2_000; step++) {
          hub.step();
          for (const seat of seats) {
            yield* act(seat);
            yield* seat.connected.tick();
          }
        }
        // Mid-game, a recording holds the host's turns up to `confirmed`,
        // and the peer's guesses past it, and plays back alone.
        for (const peer of peers) {
          const { app, confirmed } = peer.connected;
          expect(app.time.tick, peer.name).toBeGreaterThan(confirmed);
          const recording = yield* Replay.record(app);
          expect(sureOf(recording.log, confirmed), peer.name).toEqual(
            sureOf(
              host.connected.app.actionLog.filter(
                (entry) => entry.tick >= peer.start
              ),
              confirmed
            )
          );
          const alone = yield* Replay.verify(recording, CoinGame, {
            hashEvery: 1,
          });
          expect((yield* alone.read(World)).hash(), peer.name).toBe(
            yield* hashOf(peer)
          );
        }
        yield* play(hub, seats, HZ);
        yield* settle(hub, host, seats);
        for (const peer of peers) {
          expect(peer.connected.stats.rewinds, peer.name).toBeGreaterThan(0);
          expectSure(host, peer);
          const alone = yield* Replay.verify(
            yield* Replay.record(peer.connected.app),
            CoinGame,
            { hashEvery: 1 }
          );
          expect((yield* alone.read(World)).hash(), peer.name).toBe(
            yield* hashOf(peer)
          );
        }
      }).pipe(Effect.scoped),
    120_000
  );

  it.effect(
    "keeps its pace when its words take 1 to 6 steps each way at random, running no tick on fewer than one call in fourteen, though most of its actions come too late for the ticks they named",
    () =>
      Effect.gen(function* () {
        let idle = 0;
        for (let seed = 1; seed <= 5; seed++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: { min: 1, max: 6 }, seed });
              const seats = yield* seated(hub, ["arena", "ada"], "arena", {
                ahead: 8,
              });
              const [host, ada] = seats as [Seat, Seat];
              yield* play(hub, seats, 3 * HZ);
              const issued: (readonly [number, number])[] = [];
              for (let value = 0; value < 600; value++) {
                hub.step();
                yield* host.connected.tick();
                const tick = ada.connected.app.time.tick;
                yield* ada.connected.app.enqueue(Drop, { by: "ada", value });
                yield* ada.connected.tick();
                issued.push([value, tick]);
                if (ada.connected.app.time.tick === tick) {
                  idle++;
                }
              }
              yield* play(hub, seats, HZ);
              yield* settle(hub, host, seats);
              // Each lands once and in order, on the tick it named or on
              // the host's next: 487 to 509 of the 600 on the next, since a
              // trip there and back takes up to 12 ticks, and it runs 8 at
              // most past the turns it has.
              const landed = dropsOn(host.connected.app.actionLog, "ada");
              expect(
                landed.map(([value]) => value),
                `seed ${seed}`
              ).toEqual(upTo(600));
              expectSure(host, ada);
            })
          );
        }
        // 37 to 46 of each 600 calls run none, as it gives up a lead, or
        // waits for a turn 8 ticks behind it.
        expect(idle).toBeLessThanOrEqual(204);
      }),
    120_000
  );

  it.effect(
    "keeps a moment for no more ticks than it may run ahead, and goes back no further, though its host's turns come out of order and some twice",
    () =>
      Effect.gen(function* () {
        for (const ahead of [1, 4, 8, 16]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              let rooms = 0;
              const hub = Hub.make({ delay: { min: 0, max: 6 }, seed: ahead });
              const seats = yield* seated(
                hub,
                ["arena", "ada", "grace"],
                "arena",
                {
                  ahead,
                  around: (room) => unsteady(room, new Rng(ahead + rooms++)),
                }
              );
              const [host, ...peers] = seats as [Seat, ...Seat[]];
              const act = players(ahead);
              for (let step = 0; step < 900; step++) {
                hub.step();
                yield* host.connected.tick();
                for (const peer of peers) {
                  yield* act(peer);
                  const { rewinds, resimulated } = peer.connected.stats;
                  yield* peer.connected.tick();
                  const { stats } = peer.connected;
                  const said = `${peer.name}, ${ahead} ahead, step ${step}`;
                  expect(stats.kept, said).toBeLessThanOrEqual(ahead);
                  // A call goes back once at most, and runs again no more
                  // ticks than it may run ahead.
                  expect(stats.rewinds - rewinds, said).toBeLessThanOrEqual(1);
                  expect(
                    stats.resimulated - resimulated,
                    said
                  ).toBeLessThanOrEqual(ahead * (stats.rewinds - rewinds));
                }
              }
              yield* play(hub, seats, HZ);
              yield* settle(hub, host, seats);
              for (const peer of peers) {
                expect(peer.connected.stats.rewinds, peer.name).toBeGreaterThan(
                  0
                );
                expectSure(host, peer);
              }
            })
          );
        }
      }),
    120_000
  );
});

/** A mark on the floor. */
const Mark = Component.define("ah/Mark", { n: Field.i32 });
/** Lays a mark. */
const Bump = Action.define("ah/Bump");
const bump = Action.handler(Bump, function* () {
  (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: -1 }));
});

/**
 * A game that keeps outside its world the ticks it ran, and lays a mark on
 * each it runs a second time: the same game for a peer that runs each tick
 * once, and another for one that goes back. Each peer makes its own.
 */
const forgetful = () => {
  const ran = new Set<number>();
  return App.define({
    systems: [
      System.tick("ah/Again", function* () {
        const tick = (yield* Time).tick;
        if (ran.has(tick)) {
          (yield* Commands.spawns(Mark)).spawn(Mark.of({ n: tick }));
        }
        ran.add(tick);
      }),
    ],
    handlers: [bump],
  });
};

describe("a game a peer that runs ahead plays", () => {
  it.effect(
    "drifts from its host when it keeps what it reads outside its world, as Session.syncTest finds alone, while a peer that runs no tick ahead plays on",
    () =>
      Effect.gen(function* () {
        const test = yield* Session.syncTest(forgetful()).pipe(
          Seed.withSeed(0)
        );
        const found = yield* Effect.flip(test.tick(1 / HZ));
        expect(found).toBeInstanceOf(Session.RewindDiverged);
        expect(found).toMatchObject({ system: "ah/Again" });

        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.host(
          forgetful(),
          yield* hub.join("arena"),
          {
            channel: "arena",
            hz: HZ,
            hashEvery: 1,
          }
        ).pipe(Seed.withSeed(5));
        const joining = (name: string, ahead: number) =>
          Effect.flatMap(hub.join(name), (room) =>
            Session.join(forgetful(), room, {
              channel: "arena",
              host: "arena",
              hz: HZ,
              hashEvery: 1,
              ahead,
            })
          );
        const [ada, grace] = yield* Effect.flatMap(
          until(hub, [host], [joining("ada", 8), joining("grace", 0)]),
          (done) =>
            Effect.forEach(done, ({ exit }) =>
              Exit.isSuccess(exit)
                ? Effect.succeed(exit.value)
                : Effect.die(failure(exit))
            )
        );
        const start = grace!.app.time.tick;
        let stopped: unknown;
        for (let step = 0; step < 3 * HZ; step++) {
          hub.step();
          yield* host.tick();
          if (step === HZ) {
            yield* grace!.app.enqueue(Bump);
          }
          yield* grace!.tick();
          if (stopped === undefined) {
            stopped = failure(yield* Effect.exit(ada!.tick()));
          }
        }
        // Ada ran ahead without grace's bump, went back for it, and ran
        // each tick since a second time.
        expect(stopped).toBeInstanceOf(Drift.Drifted);
        expect(ada!.stats.rewinds).toBe(1);
        // Grace ran each tick once, as her host did, with every hash check
        // her host's.
        expect(grace!.drifted).toBeUndefined();
        expect(grace!.confirmed).toBe(grace!.app.time.tick);
        expect(grace!.stats.rewinds).toBe(0);
        expect(sureOf(grace!.app.actionLog, grace!.confirmed)).toEqual(
          sureOf(
            host.app.actionLog.filter((entry) => entry.tick >= start),
            grace!.confirmed
          )
        );
      }).pipe(Effect.scoped)
  );
});

/** How far a peer of the hallway runs ahead in these tests. */
const AHEAD = { ahead: 8 };

/** The kit's `Session.Left` from each peer, as a log has them, in its order. */
const leaving = (log: readonly Action.LogEntry[]) =>
  log.flatMap((entry) =>
    "name" in entry && entry.name === Session.Left.name
      ? [{ from: entry.from, ...(entry.payload as { vanished: boolean }) }]
      : []
  );

describe("a peer that runs ahead of its host, as it comes and goes", () => {
  it.effect(
    "joins at the start, and at tick 150, each sure of the host's ticks, hashes and log in the end, and each recording plays back alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const [edsger] = yield* entered(
          hub,
          [host],
          "arena",
          ["edsger"],
          AHEAD
        );
        const early = edsger!.app.time.tick;
        for (let step = 0; host.app.time.tick < 150; step++) {
          if (step % 10 === 0) {
            yield* host.app.enqueue(Pile, { count: 3 });
            yield* edsger!.app.enqueue(Tap, { value: 2 });
          }
          yield* walk(hub, [host, edsger!], 1);
        }
        const [ada] = yield* entered(
          hub,
          [host, edsger!],
          "arena",
          ["ada"],
          AHEAD
        );
        const late = ada!.app.time.tick;
        expect(late).toBeGreaterThanOrEqual(150);
        for (let step = 0; step < 100; step++) {
          if (step % 10 === 0) {
            yield* ada!.app.enqueue(Tap, { value: 1 });
            yield* host.app.enqueue(Pile, { count: 1 });
          }
          yield* walk(hub, [host, edsger!, ada!], 1);
        }
        // A second more for the host to run their last taps.
        yield* walk(hub, [host, edsger!, ada!], HZ);
        yield* level(hub, host, [edsger!, ada!]);
        expectSureAsHost(sureBeside(host, edsger!, early));
        expectSureAsHost(sureBeside(host, ada!, late));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "edsger",
          "ada",
        ]);
        expect((yield* host.app.read(World)).singleton(Taps).sum).toBe(
          2 * 15 + 10
        );
        // Each recording plays back alone, the joiners' from their saves, as
        // far as each ran, sure or not.
        for (const walker of [host, edsger!, ada!]) {
          const alone = yield* Replay.verify(
            yield* Replay.record(walker.app),
            Hallway,
            { hashEvery: 1 }
          );
          expect((yield* alone.read(World)).hash()).toBe(
            (yield* walker.app.read(World)).hash()
          );
        }
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "leaves: its last tap lands, then Session.Left from it, not vanished, and it stops on the tick after, sure of every one before",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const [ada, grace] = yield* entered(
          hub,
          [host],
          "arena",
          ["ada", "grace"],
          AHEAD
        );
        const start = { ada: ada!.app.time.tick, grace: grace!.app.time.tick };
        yield* walk(hub, [host, ada!, grace!], 2 * HZ);
        expect(ada!.app.time.tick).toBeGreaterThan(host.app.time.tick);
        yield* ada!.app.enqueue(Tap, { value: 3 });
        const [left] = yield* until(hub, [host, grace!], [ada!.leave]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* walk(hub, [host, grace!], 2 * HZ);
        yield* level(hub, host, [grace!]);
        expectSureAsHost(sureBeside(host, grace!, start.grace));
        const log = host.app.actionLog;
        expect(leaving(log)).toEqual([{ from: "ada", vanished: false }]);
        const tapped = log.find(
          (entry) => "name" in entry && entry.name === Tap.name
        );
        const went = log.find(
          (entry) => "name" in entry && entry.name === Session.Left.name
        );
        expect(tapped!.tick).toBeLessThanOrEqual(went!.tick);
        // Ada ran the turn that holds her going, as her host did every tick
        // before, and runs nothing after.
        const end = went!.tick + 1;
        expect(ada!.app.time.tick).toBe(end);
        expect(ada!.confirmed).toBe(end);
        expect(sureOf(ada!.app.actionLog, end)).toEqual(
          sureOf(
            log.filter((entry) => entry.tick >= start.ada),
            end
          )
        );
        expect(leaving(ada!.app.actionLog)).toEqual([
          { from: "ada", vanished: false },
        ]);
        expect(yield* ada!.tick()).toBe(false);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 2,
          went: 1,
          vanished: 0,
        });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "leaves though the turn that holds its going comes before the one before it: it runs its going unsure, whether it ran that tick before the turn came or after, then again once it is sure of every tick before, and stops on the tick after",
    () =>
      Effect.gen(function* () {
        // Each frame of a turn comes to ada `late` steps late, but the one
        // that holds her going. Two steps late, she ran that tick before its
        // turn came. Ten, she is as far past the turns she has as she may
        // be, behind her host, and runs it with its turn.
        for (const late of [2, 10]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const going = (said: Room.Said): number => {
                const turn = Message.decodeTurn(said.bytes);
                return Exit.isSuccess(turn) &&
                  !turn.value.actions.some(
                    (action) =>
                      action.from === "ada" && action.name === Session.Left.name
                  )
                  ? late
                  : 0;
              };
              const hub = Hub.make({ delay: 1 });
              const rooms = {
                join: (name: string) =>
                  Effect.map(hub.join(name), (room) =>
                    name === "ada" ? lagging(room, going) : room
                  ),
                step: () => hub.step(),
              };
              const host = yield* hosting(rooms, "arena");
              const [ada] = yield* entered(
                rooms,
                [host],
                "arena",
                ["ada"],
                AHEAD
              );
              const start = ada!.app.time.tick;
              yield* walk(rooms, [host, ada!], 2 * HZ);
              if (late === 2) {
                expect(ada!.app.time.tick).toBeGreaterThan(host.app.time.tick);
              } else {
                expect(ada!.app.time.tick).toBeLessThan(host.app.time.tick);
                expect(ada!.app.time.tick - ada!.confirmed).toBe(AHEAD.ahead);
              }
              yield* ada!.app.enqueue(Tap, { value: 3 });
              const { rewinds } = ada!.stats;
              const [left] = yield* until(rooms, [host], [ada!.leave]);
              expect(left!.exit).toEqual(Exit.succeed(true));
              const log = host.app.actionLog;
              const went = log.find(
                (entry) => "name" in entry && entry.name === Session.Left.name
              );
              if (late === 2) {
                // Back once for the going it hadn't guessed, and once more
                // to run it sure of every tick before.
                expect(ada!.stats.rewinds - rewinds).toBe(2);
              }
              const end = went!.tick + 1;
              expect(ada!.app.time.tick).toBe(end);
              expect(ada!.confirmed).toBe(end);
              expect(sureOf(ada!.app.actionLog, end)).toEqual(
                sureOf(
                  log.filter((entry) => entry.tick >= start),
                  end
                )
              );
              expect(yield* ada!.tick()).toBe(false);
            })
          );
        }
      })
  );

  it.effect(
    "leaves though it or its host is cut off for a step as the turn that holds its going is on its way: it is sent that turn again, and stands on the tick after, sure of every one before",
    () =>
      Effect.gen(function* () {
        // A trip takes three steps, as in the same test of a peer that runs
        // only its host's turns: it leaves on the same step as that peer,
        // and 2 sooner when its own leave was lost.
        for (const who of ["ada", "arena"]) {
          for (let cut = 0; cut < 12; cut++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: 3 });
                const host = yield* hosting(hub, "arena");
                const [ada] = yield* entered(hub, [host], "arena", ["ada"], {
                  ...AHEAD,
                  awayFor: 2000,
                });
                const start = ada!.app.time.tick;
                yield* walk(hub, [host, ada!], 40);
                const [left] = yield* until(hub, [host], [ada!.leave], {
                  before: (step) => {
                    if (step === cut) {
                      hub.disconnect(who);
                    } else if (step === cut + 1) {
                      hub.reconnect(who);
                    }
                  },
                });
                const when = `${who} cut at ${cut}`;
                expect(left!.exit, when).toEqual(Exit.succeed(true));
                expect(left!.step, when).toBe(
                  cut < 3 ? cut + 8 : cut < 7 ? cut + 6 : 6
                );
                const log = host.app.actionLog;
                expect(leaving(log), when).toEqual([
                  { from: "ada", vanished: false },
                ]);
                const went = log.find(
                  (entry) => "name" in entry && entry.name === Session.Left.name
                );
                const end = went!.tick + 1;
                expect(ada!.app.time.tick, when).toBe(end);
                expect(ada!.confirmed, when).toBe(end);
                expect(sureOf(ada!.app.actionLog, end), when).toEqual(
                  sureOf(
                    log.filter((entry) => entry.tick >= start),
                    end
                  )
                );
              })
            );
          }
        }
      })
  );

  it.effect(
    "leaves a game that doesn't handle Session.Left once its host no longer counts it, and stands on the last turn it has, sure of every tick before, with the ticks it guessed past it gone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const seats = yield* seated(hub, ["arena", "ada"], "arena", AHEAD);
        const [host, ada] = seats as [Seat, Seat];
        yield* play(hub, seats, 2 * HZ);
        expect(leadOf(host, ada)).toBeGreaterThan(0);
        yield* ada.connected.app.enqueue(Drop, { by: "ada", value: 7 });
        const [left] = yield* until(
          hub,
          [host.connected],
          [ada.connected.leave]
        );
        expect(left!.exit).toEqual(Exit.succeed(true));
        const { app, confirmed } = ada.connected;
        expect(app.time.tick).toBe(confirmed);
        expect(app.time.tick).toBeLessThanOrEqual(host.connected.app.time.tick);
        expect(app.actionLog.filter((entry) => entry.tick > confirmed)).toEqual(
          []
        );
        expect(sureOf(app.actionLog, confirmed)).toEqual(
          sureOf(
            host.connected.app.actionLog.filter(
              (entry) => entry.tick >= ada.start
            ),
            confirmed
          )
        );
        expect(dropsOn(app.actionLog, "ada").map(([value]) => value)).toEqual([
          7,
        ]);
        expect(yield* ada.connected.tick()).toBe(false);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs as far ahead as it may while it is cut off, then waits for its host, which issues Session.Left from it, vanished, and drops it with Session.Dropped once it speaks again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        const [ada, grace] = yield* entered(
          hub,
          [host],
          "arena",
          ["ada", "grace"],
          AHEAD
        );
        const start = grace!.app.time.tick;
        yield* walk(hub, [host, ada!, grace!], 2 * HZ);
        hub.disconnect("ada");
        yield* walk(hub, [host, ada!, grace!], 3 * HZ);
        expect(ada!.waitingFor).toEqual(["arena"]);
        expect(ada!.app.time.tick - ada!.confirmed).toBe(8);
        yield* level(hub, host, [grace!]);
        expectSureAsHost(sureBeside(host, grace!, start));
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        hub.reconnect("ada");
        let dropped: unknown;
        for (let step = 0; step < 3 * HZ && dropped === undefined; step++) {
          hub.step();
          yield* Effect.orDie(host.tick());
          dropped = failure(yield* Effect.exit(ada!.tick()));
        }
        expect(dropped).toEqual(
          new Session.Dropped({ peer: "ada", host: "arena" })
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "ends the leave of a peer its host forgot while it was away with false, and its tick then fails with Session.Dropped",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        const [ada] = yield* entered(hub, [host], "arena", ["ada"], {
          ...AHEAD,
          awayFor: 4000,
        });
        yield* walk(hub, [host, ada!], 2 * HZ);
        hub.disconnect("ada");
        yield* walk(hub, [host], 3 * HZ);
        hub.reconnect("ada");
        yield* ada!.app.enqueue(Tap, { value: 1 });
        const [left] = yield* until(hub, [host], [ada!.leave]);
        expect(left!.exit).toEqual(Exit.succeed(false));
        expect(left!.step).toBeLessThanOrEqual(5);
        expect(failure(yield* Effect.exit(ada!.tick()))).toEqual(
          new Session.Dropped({ peer: "ada", host: "arena" })
        );
        expect(kit(host.app.actionLog, Tap.name)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "comes in again after a crash: its host issues Session.Left from it, vanished, and then Session.Joined",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const crashing = yield* Scope.make();
        const [ada] = yield* entered(hub, [host], "arena", ["ada"], AHEAD).pipe(
          Scope.provide(crashing)
        );
        yield* walk(hub, [host, ada!], 2 * HZ);
        yield* Scope.close(crashing, Exit.void);
        yield* walk(hub, [host], 5);
        const [again] = yield* entered(hub, [host], "arena", ["ada"], AHEAD);
        const start = again!.app.time.tick;
        yield* walk(hub, [host, again!], 2 * HZ);
        yield* level(hub, host, [again!]);
        expectSureAsHost(sureBeside(host, again!, start));
        const log = host.app.actionLog.filter((entry) => "name" in entry);
        expect(
          log.map((entry) => `${entry.name} ${entry.from}`).slice(-2)
        ).toEqual([`${Session.Left.name} ada`, `${Session.Joined.name} ada`]);
        expect(leaving(log)).toEqual([{ from: "ada", vanished: true }]);
        expect((yield* again!.app.read(World)).singleton(Hall)).toMatchObject({
          in: 2,
          came: 3,
          went: 1,
          vanished: 1,
        });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "catches up once it is back from a cut of a few ticks at any tick of a second, over a wire whose frames take 0 to 6 steps",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 3; seed++) {
          for (let at = 0; at < HZ; at++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: { min: 0, max: 6 }, seed });
                const host = yield* hosting(hub, "arena");
                const [ada] = yield* entered(
                  hub,
                  [host],
                  "arena",
                  ["ada"],
                  AHEAD
                );
                const start = ada!.app.time.tick;
                yield* walk(hub, [host, ada!], HZ + at);
                hub.disconnect("ada");
                yield* walk(hub, [host, ada!], 3);
                hub.reconnect("ada");
                yield* walk(hub, [host, ada!], HZ);
                yield* level(hub, host, [ada!]);
                expectSureAsHost(sureBeside(host, ada!, start));
              })
            );
          }
        }
      }),
    60_000
  );

  it.effect(
    "names its host the tick it applied each action on, as ticks before the one it is at, when it says them all again after a cut",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const said: Uint8Array[] = [];
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "ada" ? saying(room, said) : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena");
        const [ada] = yield* entered(rooms, [host], "arena", ["ada"], AHEAD);
        const start = ada!.app.time.tick;
        yield* walk(rooms, [host, ada!], 2 * HZ);
        // The tick each tap is on in her world, by its value.
        const named = new Map<number, number>();
        for (let value = 0; value < 2 * HZ; value++) {
          if (value === 20) {
            hub.disconnect("ada");
          }
          if (value === 25) {
            hub.reconnect("ada");
          }
          named.set(value, ada!.app.time.tick);
          yield* ada!.app.enqueue(Tap, { value });
          yield* walk(rooms, [host, ada!], 1);
        }
        yield* walk(rooms, [host, ada!], HZ);
        yield* level(rooms, host, [ada!]);
        expectSureAsHost(sureBeside(host, ada!, start));
        const taps = said.flatMap((bytes) => {
          const played = Message.decodePlayed(bytes);
          return Exit.isSuccess(played)
            ? played.value.actions.map(({ ago, payload }) => ({
                value: (payload as { readonly value: number }).value,
                tick: played.value.at! - (ago ?? 0),
                ago: ago ?? 0,
              }))
            : [];
        });
        // Each she said again names the tick she applied it on, ticks before
        // the one she was at as she said it.
        expect(taps.map(({ tick, value }) => [value, tick])).toEqual(
          taps.map(({ value }) => [value, named.get(value)])
        );
        expect(taps.filter(({ ago }) => ago > 0).length).toBeGreaterThan(0);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs no tick past its host's turns as a watcher, though it is given how far it may: it keeps nothing, never goes back, and says no tick it is at",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const said: Uint8Array[] = [];
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "vera" ? saying(room, said) : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena");
        const [grace] = yield* entered(
          rooms,
          [host],
          "arena",
          ["grace"],
          AHEAD
        );
        const [vera] = yield* entered(
          rooms,
          [host, grace!],
          "arena",
          ["vera"],
          {
            ...AHEAD,
            watch: true,
          }
        );
        const start = vera!.app.time.tick;
        expect(vera!.ahead).toBe(0);
        for (let step = 0; step < 3 * HZ; step++) {
          if (step % 5 === 0) {
            yield* grace!.app.enqueue(Tap, { value: 1 });
          }
          yield* walk(rooms, [host, grace!, vera!], 1);
          expect(vera!.app.time.tick).toBeLessThanOrEqual(host.app.time.tick);
          expect(vera!.stats).toMatchObject({ kept: 0, rewinds: 0 });
        }
        yield* level(rooms, host, [grace!, vera!]);
        expectSureAsHost(sureBeside(host, vera!, start));
        const played = said.flatMap((bytes) => {
          const decoded = Message.decodePlayed(bytes);
          return Exit.isSuccess(decoded) ? [decoded.value] : [];
        });
        expect(played.length).toBeGreaterThan(0);
        expect(played.filter(({ at }) => at !== undefined)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it("is told how far it runs ahead as it joins, and a host is not", () => {
    expectTypeOf<Session.JoinOptions["ahead"]>().toEqualTypeOf<
      number | undefined
    >();
    const room = Effect.scoped(Hub.make().join("ada"));
    void Effect.flatMap(room, (opened) =>
      Session.join(Hallway, opened, {
        channel: "hall",
        host: "arena",
        hz: HZ,
        ahead: 0,
      })
    );
    void Effect.flatMap(room, (opened) =>
      Session.host(Hallway, opened, {
        channel: "hall",
        hz: HZ,
        // @ts-expect-error: a host runs each tick once, on what it heard.
        ahead: 8,
      })
    );
  });

  it.effect(
    "dies when how far it runs ahead isn't a whole number of ticks, 0 or more",
    () =>
      Effect.gen(function* () {
        for (const ahead of [-1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
          const hub = Hub.make();
          expect(
            yield* thrown(
              Session.join(Hallway, yield* hub.join("ada"), {
                channel: "hall",
                host: "arena",
                hz: HZ,
                ahead,
              })
            )
          ).toThrow(
            `How far a peer of a host runs ahead is a whole number of ticks, 0 or more, and this one is ${ahead}.`
          );
        }
      }).pipe(Effect.scoped)
  );
});
