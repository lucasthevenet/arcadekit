/**
 * Peers that join a game a host began alone, leave it and vanish from it,
 * each through `Session.Joined` and `Session.Left`, which the host issues.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Replay, Save, Seed, World } from "arcadekit";
import type { Action } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import { Effect, Exit, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Drift, Hub, Message, Room, Session } from "../src/index.ts";
import { PIECE } from "../src/Session/frame.ts";
import {
  HZ,
  Hall,
  Hallway,
  Pile,
  Tap,
  Taps,
  beside,
  entered,
  expectAsHost,
  hosting,
  joining,
  kit,
  level,
  walk,
  where,
} from "./hallway.ts";
import type { Walker } from "./hallway.ts";
import {
  changing,
  counting,
  failure,
  opening,
  relayed,
  saying,
  until,
} from "./hosts.ts";
import type { Rooms } from "./hosts.ts";

/** A name as long as a relay lets a peer's be, 64 characters, most of 3 bytes. */
const long = (name: string) => name.padEnd(64, "€");

describe("a peer that joins a game a host began alone", () => {
  it.effect(
    "joins at tick 150, and at the start, each ending on the host's tick, hash and log, and each recording plays back alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        // Edsger comes at the start, and the host's player lays pebbles.
        const [edsger] = yield* entered(hub, [host], "arena", ["edsger"]);
        const early = edsger!.app.time.tick;
        for (let step = 0; host.app.time.tick < 150; step++) {
          if (step % 10 === 0) {
            yield* host.app.enqueue(Pile, { count: 3 });
            yield* edsger!.app.enqueue(Tap, { value: 2 });
          }
          yield* walk(hub, [host, edsger!], 1);
        }
        const [ada] = yield* entered(hub, [host, edsger!], "arena", ["ada"]);
        const late = ada!.app.time.tick;
        expect(late).toBeGreaterThanOrEqual(150);
        for (let step = 0; step < 100; step++) {
          if (step % 10 === 0) {
            yield* ada!.app.enqueue(Tap, { value: 1 });
            yield* host.app.enqueue(Pile, { count: 1 });
          }
          yield* walk(hub, [host, edsger!, ada!], 1);
        }
        yield* level(hub, host, [edsger!, ada!]);
        expectAsHost(yield* beside(host, edsger!, early));
        expectAsHost(yield* beside(host, ada!, late));
        // The host came in on its first tick, then each peer on the tick
        // after the host heard it ask.
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "edsger",
          "ada",
        ]);
        const hall = (yield* ada!.app.read(World)).singleton(Hall);
        expect(hall).toMatchObject({ in: 3, came: 3, went: 0 });
        expect((yield* ada!.app.read(World)).singleton(Taps).sum).toBe(
          2 * 15 + 10
        );
        // Each recording plays back alone, the joiners' from their saves.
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
    "issues no Session.Joined from a host that doesn't play, and puts nothing its app issues on a turn",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "server", { plays: false });
        const [ada] = yield* entered(hub, [host], "server", ["ada"]);
        const start = ada!.app.time.tick;
        yield* host.app.enqueue(Tap, { value: 5 });
        yield* ada!.app.enqueue(Tap, { value: 1 });
        yield* walk(hub, [host, ada!], 10);
        yield* level(hub, host, [ada!]);
        expectAsHost(yield* beside(host, ada!, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual(["ada"]);
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["ada"]);
        expect((yield* host.app.read(World)).singleton(Hall).in).toBe(1);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets in 48 peers that ask within a second of each other, with names as long as a relay lets them be, over a hub that delays and reorders, each ending on the host's tick, hash and log, in frames a relay takes",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 6 }, seed: 48 });
        const refused: string[] = [];
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => relayed(room, refused)),
        };
        const host = yield* hosting(rooms, long("arena"));
        const names = Array.from({ length: 48 }, (_, at) => long(`p${at}`));
        // Each asks on a tick of the same second, its own, as the dice say.
        const dice = new Rng(48);
        const asks = names.map(() => dice.int(0, HZ - 1));
        const done = new Map<string, Exit.Exit<Walker, unknown>>();
        const inside: { readonly walker: Walker; readonly start: number }[] =
          [];
        let tapped = 0;
        let step = 0;
        for (; inside.length < names.length; step++) {
          expect(step, "steps until every peer is in").toBeLessThan(10 * HZ);
          for (const [at, name] of names.entries()) {
            if (asks[at] === step) {
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(joining(rooms, name, long("arena"))),
                  (exit) => Effect.sync(() => done.set(name, exit))
                )
              );
            }
          }
          hub.step();
          yield* host.app.enqueue(Tap, { value: 1 });
          yield* Effect.orDie(host.tick());
          for (const { walker } of inside) {
            if (dice.int(0, 9) === 0) {
              tapped++;
              yield* walker.app.enqueue(Tap, { value: 1 });
            }
            yield* Effect.orDie(walker.tick());
          }
          for (const [name, exit] of done) {
            expect(failure(exit), name).toBe(undefined);
            if (Exit.isSuccess(exit)) {
              const walker = exit.value;
              inside.push({ walker, start: walker.app.time.tick });
            }
            done.delete(name);
          }
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        // Every one is in within two seconds of the first ask.
        expect(step).toBeLessThanOrEqual(2 * HZ);
        yield* walk(hub, [host, ...inside.map(({ walker }) => walker)], HZ);
        yield* level(
          hub,
          host,
          inside.map(({ walker }) => walker)
        );
        for (const { start, walker } of inside) {
          expectAsHost(yield* beside(host, walker, start));
        }
        expect(new Set(kit(host.app.actionLog, Session.Joined.name))).toEqual(
          new Set([long("arena"), ...names])
        );
        expect((yield* host.app.read(World)).singleton(Hall).in).toBe(49);
        // The host tapped on each step everyone came in over.
        expect(kit(host.app.actionLog, Tap.name).length).toBe(step + tapped);
        expect(refused).toEqual([]);
      }).pipe(Effect.scoped),
    60_000
  );
});

/** What the host of a hall with tickets asks, and what it refuses with. */
const Ticket = Session.entry({
  hello: Schema.Struct({ ticket: Schema.String }),
  refusal: Schema.Struct({ full: Schema.Int }),
});

/**
 * The host of a hallway with tickets, named "arena", that lets in a peer
 * whose ticket `admit` says yes to, and refuses it as full otherwise.
 */
const doorman = (
  rooms: Pick<Rooms, "join">,
  admit: (
    asking: Session.Asking<{ readonly ticket: string }>
  ) => Effect.Effect<boolean>
) =>
  Effect.gen(function* () {
    return yield* Session.host(Hallway, yield* rooms.join("arena"), {
      channel: "hall",
      hz: HZ,
      hashEvery: 1,
      entry: Ticket,
      admit: (asking) =>
        Effect.flatMap(admit(asking), (yes) =>
          yes ? Effect.void : Effect.fail({ full: 8 })
        ),
    }).pipe(Seed.withSeed(5));
  });

/** Joins the hall "arena" orders as `name`, with `ticket`. */
const ticketed = (rooms: Pick<Rooms, "join">, name: string, ticket: string) =>
  Effect.gen(function* () {
    return yield* Session.join(Hallway, yield* rooms.join(name), {
      channel: "hall",
      host: "arena",
      hz: HZ,
      hashEvery: 1,
      entry: Ticket,
      hello: { ticket },
    });
  });

describe("the host's admit", () => {
  it.effect(
    "refuses a peer with Session.JoinRefused, as its entry describes, unknown to anyone else and changing nothing, and lets it in when it asks again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const asked: string[] = [];
        const host = yield* doorman(hub, ({ hello, peer }) =>
          Effect.sync(() => {
            asked.push(`${peer}: ${hello.ticket}`);
            return hello.ticket === "gold";
          })
        );
        const [edsger] = yield* until(
          hub,
          [host],
          [ticketed(hub, "edsger", "gold")]
        );
        const peers = [host, yield* edsger!.exit];
        const start = peers[1]!.app.time.tick;
        yield* walk(hub, peers, 5);
        const before = yield* where(host);
        const [grace] = yield* until(hub, peers, [
          Effect.scoped(ticketed(hub, "grace", "tin")),
        ]);
        expect(grace!.exit).toEqual(
          Exit.fail(
            new Session.JoinRefused({ host: "arena", refusal: { full: 8 } })
          )
        );
        yield* level(hub, host, peers);
        // Nothing in the game says grace asked: the host ran its ticks as
        // though she hadn't.
        const after = yield* where(host);
        expect(after.log.slice(0, before.log.length)).toEqual(before.log);
        expect(
          after.log
            .slice(before.log.length)
            .filter((entry) => !("hash" in entry))
        ).toEqual([]);
        expect((yield* host.app.read(World)).singleton(Hall).came).toBe(2);
        expectAsHost(yield* beside(host, peers[1]!, start));
        // She asks again with another ticket, and comes in.
        const [again] = yield* until(hub, peers, [
          ticketed(hub, "grace", "gold"),
        ]);
        expect(Exit.isSuccess(again!.exit)).toBe(true);
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "edsger",
          "grace",
        ]);
        expect(asked).toEqual(["edsger: gold", "grace: tin", "grace: gold"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "takes two seconds to let a peer in and holds up no tick of the host, which issues Session.Joined on the first tick after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let decided: number | undefined;
        const host = yield* doorman(hub, ({ app }) =>
          Effect.as(
            Effect.tap(Effect.sleep("2 seconds"), () =>
              Effect.sync(() => {
                decided = app.time.tick;
              })
            ),
            true
          )
        );
        const begun = host.app.time.tick;
        const [ada] = yield* until(hub, [host], [ticketed(hub, "ada", "gold")]);
        // The host ran a tick for each step all the while, the step ada came
        // in at too.
        expect(host.app.time.tick - begun).toBe(ada!.step + 1);
        expect(ada!.step).toBeGreaterThan(2 * HZ);
        const joined = host.app.actionLog.find(
          (entry) =>
            "name" in entry &&
            entry.name === Session.Joined.name &&
            entry.from === "ada"
        );
        expect(joined?.tick).toBe(decided);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs admit once a second at most for a name that asks a thousand times a second",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let admits = 0;
        const host = yield* doorman(hub, () =>
          Effect.sync(() => {
            admits++;
            return false;
          })
        );
        // Mallory asks once as a peer that joins does, to learn what the
        // game is, then writes its asks itself.
        const said: Uint8Array[] = [];
        const spied = yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("mallory"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                  entry: Ticket,
                  hello: { ticket: "tin" },
                })
              )
            ),
          ]
        );
        expect(failure(spied[0]!.exit)).toBeInstanceOf(Session.JoinRefused);
        const asked = said
          .map((bytes) => Message.decodeAsk(bytes))
          .find(Exit.isSuccess);
        admits = 0;
        // A second on, so that the ask it made is a second behind.
        yield* walk(hub, [host], HZ);
        const mallory = yield* (yield* hub.join("mallory")).channel("hall");
        const refused: number[] = [];
        let id = 1_000;
        for (let step = 0; step < 3 * HZ; step++) {
          for (let at = 0; at < 1000 / HZ; at++) {
            yield* mallory.send(
              yield* Effect.orDie(
                Message.encodeAsk({ ...asked!.value, id: id++ })
              ),
              { to: "arena" }
            );
          }
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          for (const said of yield* mallory.receive()) {
            if ("bytes" in said) {
              const answer = Message.decodeRefused(said.bytes);
              if (Exit.isSuccess(answer)) {
                refused.push(step);
              }
            }
          }
        }
        expect(admits).toBeLessThanOrEqual(3);
        expect(admits).toBeGreaterThanOrEqual(2);
        expect(refused).toHaveLength(admits);
      }).pipe(Effect.scoped)
  );

  it("asks of a peer what the entry says, and refuses it with what it says", () => {
    const hub = Hub.make();
    const room = Effect.scoped(hub.join("ada"));
    const without = Effect.flatMap(room, (opened) =>
      Session.join(Hallway, opened, { channel: "hall", host: "arena", hz: HZ })
    );
    expectTypeOf<Effect.Error<typeof without>>().toEqualTypeOf<
      | Session.JoinRefused<never>
      | Drift.Unlike
      | Session.AwayTooLong
      | Save.LoadRefused
      | Room.Closed
    >();
    const withTicket = Effect.flatMap(room, (opened) =>
      Session.join(Hallway, opened, {
        channel: "hall",
        host: "arena",
        hz: HZ,
        entry: Ticket,
        hello: { ticket: "gold" },
      })
    );
    expectTypeOf<
      Extract<Effect.Error<typeof withTicket>, { _tag: "SessionJoinRefused" }>
    >().toEqualTypeOf<Session.JoinRefused<{ readonly full: number }>>();
    void Effect.flatMap(room, (opened) =>
      // @ts-expect-error: an entry with a hello asks one of every peer.
      Session.join(Hallway, opened, {
        channel: "hall",
        host: "arena",
        hz: HZ,
        entry: Ticket,
      })
    );
    void Effect.flatMap(room, (opened) =>
      Session.join(Hallway, opened, {
        channel: "hall",
        host: "arena",
        hz: HZ,
        // @ts-expect-error: without an entry a peer says nothing as it asks.
        hello: { ticket: "gold" },
      })
    );
    void Effect.flatMap(room, (opened) =>
      Session.host(Hallway, opened, {
        channel: "hall",
        hz: HZ,
        entry: Ticket,
        // @ts-expect-error: admit refuses with what the entry describes.
        admit: () => Effect.fail("full"),
      })
    );
    void Effect.flatMap(room, (opened) =>
      Session.host(Hallway, opened, {
        channel: "hall",
        hz: HZ,
        // @ts-expect-error: without an entry, admit can't refuse.
        admit: () => Effect.fail({ full: 8 }),
      })
    );
  });
});

/** The kit's `Session.Left` from each peer, as a log has them, in its order. */
const leaving = (log: readonly Action.LogEntry[]) =>
  log.flatMap((entry) =>
    "name" in entry && entry.name === Session.Left.name
      ? [{ from: entry.from, ...(entry.payload as { vanished: boolean }) }]
      : []
  );

describe("a peer that leaves a game a host orders, or vanishes from it", () => {
  it.effect(
    "lets a peer leave: its last actions land, then Session.Left from it, not vanished, on the same tick for everyone, and the host keeps no turn for it",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const [ada, grace] = yield* entered(hub, [host], "arena", [
          "ada",
          "grace",
        ]);
        const start = grace!.app.time.tick;
        yield* walk(hub, [host, ada!, grace!], 5);
        yield* ada!.app.enqueue(Tap, { value: 3 });
        const [left] = yield* until(hub, [host, grace!], [ada!.leave]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* walk(hub, [host, grace!], 2 * HZ);
        yield* level(hub, host, [grace!]);
        expectAsHost(yield* beside(host, grace!, start));
        const log = host.app.actionLog;
        expect(leaving(log)).toEqual([{ from: "ada", vanished: false }]);
        const tapped = log.findIndex(
          (entry) => "name" in entry && entry.name === Tap.name
        );
        const went = log.findIndex(
          (entry) => "name" in entry && entry.name === Session.Left.name
        );
        expect(tapped).toBeGreaterThan(-1);
        expect(tapped).toBeLessThan(went);
        // Ada ran the turn that holds her going, and runs nothing after.
        expect(leaving(ada!.app.actionLog)).toEqual([
          { from: "ada", vanished: false },
        ]);
        expect(yield* ada!.tick()).toBe(false);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 2,
          went: 1,
          vanished: 0,
        });
        // The host keeps turns for grace alone, who says so once a second.
        expect(host.stats.unheard).toBeLessThanOrEqual(HZ + 2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "issues Session.Left from a peer that says nothing for awayFor, vanished, on the same tick for everyone, keeps no turn for it, and drops it with Session.Dropped once it speaks again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // A peer says it is there once a second, so a host waits longer.
        const awayFor = 2000;
        const host = yield* hosting(hub, "arena", { awayFor });
        const [ada, grace] = yield* entered(hub, [host], "arena", [
          "ada",
          "grace",
        ]);
        const start = grace!.app.time.tick;
        yield* walk(hub, [host, ada!, grace!], 5);
        hub.disconnect("ada");
        yield* walk(hub, [host, grace!], 3 * HZ);
        yield* level(hub, host, [grace!]);
        expectAsHost(yield* beside(host, grace!, start));
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        expect(host.stats.unheard).toBeLessThanOrEqual(HZ + 2);
        // Ada comes back, and speaks: the host tells her it no longer counts
        // her, and her tick fails.
        hub.reconnect("ada");
        let dropped: unknown;
        for (let step = 0; step < 3 * HZ && dropped === undefined; step++) {
          hub.step();
          yield* Effect.orDie(host.tick());
          const exit = yield* Effect.exit(ada!.tick());
          dropped = failure(exit);
        }
        expect(dropped).toEqual(
          new Session.Dropped({ peer: "ada", host: "arena" })
        );
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
          "grace",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "ends the leave of a peer the host forgot while it was away with false, as soon as the host says so, and its tick then fails with Session.Dropped",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        const [ada] = yield* entered(hub, [host], "arena", ["ada"], {
          awayFor: 4000,
        });
        yield* walk(hub, [host, ada!], 5);
        hub.disconnect("ada");
        yield* walk(hub, [host], 3 * HZ);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        hub.reconnect("ada");
        yield* ada!.app.enqueue(Tap, { value: 1 });
        const [left] = yield* until(hub, [host], [ada!.leave]);
        expect(left!.exit).toEqual(Exit.succeed(false));
        // A trip there and back, not the four seconds ada waits at most.
        expect(left!.step).toBeLessThanOrEqual(5);
        expect(failure(yield* Effect.exit(ada!.tick()))).toEqual(
          new Session.Dropped({ peer: "ada", host: "arena" })
        );
        expect(kit(host.app.actionLog, Tap.name)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "issues Session.Left from a peer that comes in again after a crash, vanished, and then Session.Joined",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const crashing = yield* Scope.make();
        const [ada] = yield* entered(hub, [host], "arena", ["ada"]).pipe(
          Scope.provide(crashing)
        );
        yield* walk(hub, [host, ada!], 5);
        yield* Scope.close(crashing, Exit.void);
        yield* walk(hub, [host], 5);
        const [again] = yield* entered(hub, [host], "arena", ["ada"]);
        yield* walk(hub, [host, again!], 5);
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
    "issues Session.Left from a peer that crashed before Session.Joined from it again, whether its ask comes before, as or after the host stops waiting for it",
    () =>
      Effect.gen(function* () {
        // The host waits two seconds; ada comes back from a little before to
        // a little after, one tick apart.
        for (let back = 2 * HZ - 10; back <= 2 * HZ + 10; back++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* hosting(hub, "arena", { awayFor: 2000 });
              const crashing = yield* Scope.make();
              yield* entered(hub, [host], "arena", ["ada"]).pipe(
                Scope.provide(crashing)
              );
              yield* Scope.close(crashing, Exit.void);
              yield* walk(hub, [host], back);
              yield* entered(hub, [host], "arena", ["ada"]);
              yield* walk(hub, [host], 5);
              const told = host.app.actionLog.flatMap((entry) =>
                "name" in entry && entry.from === "ada" ? [entry.name] : []
              );
              expect(told, `back after ${back} ticks`).toEqual([
                Session.Joined.name,
                Session.Left.name,
                Session.Joined.name,
              ]);
              expect(
                (yield* host.app.read(World)).singleton(Hall).in,
                `back after ${back} ticks`
              ).toBe(2);
            })
          );
        }
      })
  );

  it.effect(
    "sends a peer that watches the save and every turn, issues nothing from it, and puts nothing it issues on a turn",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
        const [vera] = yield* entered(hub, [host, ada!], "arena", ["vera"], {
          watch: true,
        });
        const start = vera!.app.time.tick;
        yield* ada!.app.enqueue(Tap, { value: 1 });
        yield* vera!.app.enqueue(Tap, { value: 10 });
        yield* walk(hub, [host, ada!, vera!], 10);
        yield* level(hub, host, [ada!, vera!]);
        expectAsHost(yield* beside(host, vera!, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
        ]);
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["ada"]);
        const [left] = yield* until(hub, [host, ada!], [vera!.leave]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* walk(hub, [host, ada!], 5);
        expect(leaving(host.app.actionLog)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "plays beside a session every peer orders on the same channel, each taking nothing the other says",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // Ada and grace order a game of their own on the channel.
        const pair = yield* Effect.forEach(["ada", "grace"], (me) =>
          Effect.gen(function* () {
            const session = yield* Session.make(Hallway, {
              me,
              others: [me === "ada" ? "grace" : "ada"],
              hz: HZ,
            }).pipe(Seed.withSeed(5));
            return yield* Session.connect(session, yield* hub.join(me), {
              channel: "hall",
            });
          })
        );
        const [ada, grace] = pair;
        const host = yield* hosting(hub, "arena");
        const [came] = yield* until(
          hub,
          [host, ada!, grace!],
          [joining(hub, "edsger", "arena")]
        );
        const edsger = yield* Effect.orDie(came!.exit);
        const start = edsger.app.time.tick;
        yield* ada!.app.enqueue(Tap, { value: 1 });
        yield* edsger.app.enqueue(Tap, { value: 2 });
        for (let step = 0; step < 2 * HZ; step++) {
          hub.step();
          for (const connected of [host, edsger, ada!, grace!]) {
            yield* Effect.orDie(connected.tick());
          }
        }
        yield* level(hub, host, [edsger]);
        expectAsHost(yield* beside(host, edsger, start));
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["edsger"]);
        expect(kit(ada!.app.actionLog, Tap.name)).toEqual(["ada"]);
        expect((yield* where(grace!)).hash).toBe((yield* where(ada!)).hash);
        expect(grace!.app.actionLog).toEqual(ada!.app.actionLog);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "takes nothing a stranger sends it, which it tells once a second that it doesn't count it",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
        const mallory = yield* (yield* hub.join("mallory")).channel("hall");
        const played = yield* Effect.orDie(
          Message.encodePlayed({
            first: 0,
            actions: [{ name: Tap.name, payload: { value: 100 } }],
            heard: host.app.time.tick,
          })
        );
        const gone: number[] = [];
        for (let step = 0; step < 3 * HZ; step++) {
          for (let at = 0; at < 10; at++) {
            yield* mallory.send(played, { to: "arena" });
          }
          yield* walk(hub, [host, ada!], 1);
          for (const said of yield* mallory.receive()) {
            if (
              "bytes" in said &&
              Exit.isSuccess(Message.decodeGone(said.bytes))
            ) {
              gone.push(step);
            }
          }
        }
        expect(kit(host.app.actionLog, Tap.name)).toEqual([]);
        expect(gone).toHaveLength(3);
        expect([gone[1]! - gone[0]!, gone[2]! - gone[1]!]).toEqual([HZ, HZ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "drops a Session.Joined or Session.Left that a peer issues itself, or writes on what it sends its host",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let channel: Room.Channel | undefined;
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "ada"
                ? opening(room, (opened) => {
                    channel = opened;
                  })
                : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena");
        const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
        const start = ada!.app.time.tick;
        // Ada's player issues the kit's own: her session sends none of it.
        yield* ada!.app.enqueue(Session.Left, { vanished: false });
        yield* ada!.app.enqueue(Session.Joined);
        yield* walk(hub, [host, ada!], 5);
        // Then she writes them on what she sends, ahead of a tap.
        const forged = yield* Effect.orDie(
          Message.encodePlayed({
            first: 0,
            actions: [
              { name: Session.Joined.name, payload: null },
              { name: Session.Left.name, payload: { vanished: true } },
              { name: Tap.name, payload: { value: 7 } },
            ],
            heard: ada!.app.time.tick,
          })
        );
        yield* channel!.send(forged, { to: "arena" });
        yield* walk(hub, [host, ada!], 5);
        yield* level(hub, host, [ada!]);
        expectAsHost(yield* beside(host, ada!, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
        ]);
        expect(leaving(host.app.actionLog)).toEqual([]);
        expect(kit(host.app.actionLog, Tap.name)).toEqual(["ada"]);
        expect((yield* host.app.read(World)).singleton(Hall).in).toBe(2);
      }).pipe(Effect.scoped)
  );
});

describe("the save a peer that joins is sent", () => {
  it.effect(
    "goes in pieces within what a relay takes, 16 at most ahead of what the peer has, for a save of 300 KB and one of 3.2 MB, and the host lets go of it once the peer has it",
    () =>
      Effect.gen(function* () {
        // A pebble takes 16 bytes of a save.
        for (const count of [19_000, 200_000]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const refused: string[] = [];
              const sent = new Map<string, number>();
              // The pieces that arrived for ada, by the step they came on.
              const pieces = new Map<number, number>();
              let step = 0;
              const rooms = {
                join: (name: string) =>
                  Effect.map(hub.join(name), (room) => {
                    const relaying = relayed(counting(room, sent), refused);
                    return name === "ada"
                      ? changing(relaying, (said) =>
                          Effect.sync(() => {
                            if (
                              Exit.isSuccess(Message.decodePiece(said.bytes))
                            ) {
                              pieces.set(step, (pieces.get(step) ?? 0) + 1);
                            }
                            return said;
                          })
                        )
                      : relaying;
                  }),
                step: () => {
                  step++;
                  hub.step();
                },
              };
              const host = yield* hosting(rooms, "arena");
              yield* host.app.enqueue(Pile, { count });
              yield* walk(rooms, [host], 2);
              const size = Save.encode(yield* Save.make(host.app)).length;
              expect(size).toBeGreaterThan(count * 16);
              const before = sent.get("arena") ?? 0;
              const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
              const start = ada!.app.time.tick;
              // What the host sent while ada came in: the save, and its turns.
              expect((sent.get("arena") ?? 0) - before).toBeGreaterThan(size);
              expect(Math.max(...pieces.values())).toBeLessThanOrEqual(16);
              expect(
                Array.from(pieces.values()).reduce((sum, one) => sum + one)
              ).toBe(Math.ceil(size / PIECE));
              yield* walk(rooms, [host, ada!], 5);
              expect(host.stats.saves).toBe(0);
              yield* level(rooms, host, [ada!]);
              expectAsHost(yield* beside(host, ada!, start));
              expect(refused).toEqual([]);
            })
          );
        }
      }),
    120_000
  );
});
