/**
 * Peers that join a game a host began alone, leave it and vanish from it,
 * each through `Session.Joined` and `Session.Left`, which the host issues.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Action, App, Replay, Save, Seed, System, World } from "arcadekit";
import { Rng } from "arcadekit/Ecs";
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  Logger,
  Scheduler,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { thrown, unwrap } from "../../arcadekit/test/checks.ts";
import { Drift, Hub, Message, Room, Session } from "../src/index.ts";
import { FRAME, MOST_ID, PIECE } from "../src/Session/frame.ts";
import { asking } from "../src/Session/join.ts";
import {
  HZ,
  Hall,
  Hallway,
  Pile,
  Tap,
  Taps,
  beside,
  came,
  entered,
  expectAsHost,
  hosting,
  joining,
  kit,
  level,
  pile,
  tap,
  walk,
  went,
  where,
} from "./hallway.ts";
import type { Walker } from "./hallway.ts";
import {
  aside,
  changing,
  counting,
  failure,
  framed,
  losing,
  opening,
  relayed,
  reversing,
  saying,
  unsteady,
  until,
} from "./hosts.ts";
import type { Rooms } from "./hosts.ts";

/** Says something, which takes as many bytes as it says. */
const Say = Action.define("j/Say", {
  payload: Schema.Struct({ text: Schema.String }),
});
/** The hallway, where one may say something too. */
const Talking = App.define({
  handlers: [
    came,
    went,
    pile,
    tap,
    Action.handler(Say, function* () {}),
  ] as const,
});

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
        // Every one is in within two seconds of the first ask: by the 39th
        // tick, as the guide and the changeset say.
        expect(step).toBeLessThanOrEqual(2 * HZ);
        expect(step).toBe(39);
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
      }).pipe(
        Effect.scoped,
        // The peers that ask get on between steps alone, however much a tick
        // does, so that the step each is in at is the protocol's.
        Effect.provideService(
          Scheduler.MaxOpsBeforeYield,
          Number.MAX_SAFE_INTEGER
        )
      ),
    60_000
  );

  it.effect(
    "dies when its hz isn't a finite number above 0, for the host and a peer that joins it",
    () =>
      Effect.gen(function* () {
        for (const hz of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
          const hub = Hub.make({ delay: 1 });
          const said = `A game's hz is the ticks a second it runs at, more than 0, and this one is ${hz}.`;
          expect(
            yield* thrown(
              Session.host(Hallway, yield* hub.join("arena"), {
                channel: "hall",
                hz,
              }).pipe(Seed.withSeed(5))
            )
          ).toThrow(said);
          expect(
            yield* thrown(
              Session.join(Hallway, yield* hub.join("ada"), {
                channel: "hall",
                host: "arena",
                hz,
              })
            )
          ).toThrow(said);
        }
      }).pipe(Effect.scoped)
  );

  it.effect(
    "drops what the app of a host that doesn't play issues, however large, and its tick dies on none of it",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.host(Talking, yield* hub.join("server"), {
          channel: "hall",
          hz: HZ,
          hashEvery: 1,
          plays: false,
        }).pipe(Seed.withSeed(5));
        const [ada] = yield* until(
          hub,
          [host],
          [
            Effect.flatMap(hub.join("ada"), (room) =>
              Session.join(Talking, room, {
                channel: "hall",
                host: "server",
                hz: HZ,
                hashEvery: 1,
                ahead: 0,
              })
            ),
          ]
        );
        const walker = yield* ada!.exit;
        const start = walker.app.time.tick;
        // More than a turn carries, which would fail the tick of a host that
        // plays.
        yield* host.app.enqueue(Say, { text: "a".repeat(70_000) });
        yield* host.app.enqueue(Tap, { value: 5 });
        yield* walker.app.enqueue(Tap, { value: 1 });
        for (let step = 0; step < 10; step++) {
          hub.step();
          expect(yield* host.tick()).toBe(true);
          yield* Effect.orDie(walker.tick());
        }
        yield* level(hub, host, [walker]);
        expectAsHost(yield* beside(host, walker, start));
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry && !entry.name.startsWith("arcadekit")
              ? [`${entry.name} ${entry.from}`]
              : []
          )
        ).toEqual([`${Tap.name} ada`]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "catches up a peer cut off for a few ticks at any tick of a second, over a wire whose frames take 0 to 6 steps, from the first turn it is missing",
    () =>
      Effect.gen(function* () {
        for (let seed = 1; seed <= 3; seed++) {
          for (let at = 0; at < HZ; at++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: { min: 0, max: 6 }, seed });
                const host = yield* hosting(hub, "arena");
                const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
                const start = ada!.app.time.tick;
                yield* walk(hub, [host, ada!], HZ + at);
                hub.disconnect("ada");
                yield* walk(hub, [host, ada!], 3);
                hub.reconnect("ada");
                yield* walk(hub, [host, ada!], HZ);
                yield* level(hub, host, [ada!]);
                expectAsHost(yield* beside(host, ada!, start));
              })
            );
          }
        }
      })
  );
});

/** What the host of a hall with tickets asks, and what it refuses with. */
const Ticket = Session.entry({
  hello: Schema.Struct({ ticket: Schema.String }),
  refusal: Schema.Struct({ full: Schema.Int }),
});

/**
 * The host of a hallway with tickets, named "arena", that lets in a peer
 * whose ticket `admit` says yes to, and refuses it as full otherwise, and
 * waits `awayFor` for a peer, if given.
 */
const doorman = (
  rooms: Pick<Rooms, "join">,
  admit: (
    asking: Session.Asking<{ readonly ticket: string }>
  ) => Effect.Effect<boolean>,
  awayFor?: number
) =>
  Effect.gen(function* () {
    return yield* Session.host(Hallway, yield* rooms.join("arena"), {
      channel: "hall",
      hz: HZ,
      hashEvery: 1,
      ...(awayFor === undefined ? {} : { awayFor }),
      entry: Ticket,
      admit: (asking) =>
        Effect.flatMap(admit(asking), (yes) =>
          yes ? Effect.void : Effect.fail({ full: 8 })
        ),
    }).pipe(Seed.withSeed(5));
  });

/** Joins the hall "arena" orders as `name`, with `ticket`, waiting `awayFor` for it, if given. */
const ticketed = (
  rooms: Pick<Rooms, "join">,
  name: string,
  ticket: string,
  awayFor?: number
) =>
  Effect.gen(function* () {
    return yield* Session.join(Hallway, yield* rooms.join(name), {
      channel: "hall",
      host: "arena",
      hz: HZ,
      hashEvery: 1,
      ahead: 0,
      ...(awayFor === undefined ? {} : { awayFor }),
      entry: Ticket,
      hello: { ticket },
    });
  });

describe("the host's admit", () => {
  it.effect(
    "never runs for a peer of another build, another hz or another alike, which fails with Drift.Unlike, and the game hears nothing of it",
    () =>
      Effect.gen(function* () {
        for (const [differ, made] of [
          ["hz", { hz: 2 * HZ }],
          ["alike", { hz: HZ, alike: "build 2" }],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              let admits = 0;
              const host = yield* doorman(
                hub,
                () =>
                  Effect.sync(() => {
                    admits++;
                    return true;
                  }),
                2000
              );
              let done: Exit.Exit<Walker, unknown> | undefined;
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(
                    Effect.scoped(
                      Effect.flatMap(hub.join("eve"), (room) =>
                        Session.join(Hallway, room, {
                          channel: "hall",
                          host: "arena",
                          awayFor: 3000,
                          entry: Ticket,
                          hello: { ticket: "gold" },
                          ...made,
                        })
                      )
                    )
                  ),
                  (exit) =>
                    Effect.sync(() => {
                      done = exit;
                    })
                )
              );
              // As long as the host would wait for it, and more.
              for (let step = 0; step < 4 * HZ; step++) {
                hub.step();
                yield* Effect.orDie(host.tick());
                yield* TestClock.adjust(1000 / HZ);
                yield* Effect.yieldNow;
              }
              expect(done, differ).toBeDefined();
              const unlike = failure(done!);
              expect(unlike, differ).toBeInstanceOf(Drift.Unlike);
              expect((unlike as Drift.Unlike).differ, differ).toEqual([differ]);
              expect(admits, differ).toBe(0);
              expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
                "arena",
              ]);
              expect(leaving(host.app.actionLog), differ).toEqual([]);
            })
          );
        }
      })
  );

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

  it.effect(
    "hears a copy of an ask it decides on without reading its hello: copies whose hello it can't read keep the ask, and admit has the first's",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const hellos: string[] = [];
        let interrupted = 0;
        const host = yield* doorman(
          hub,
          ({ hello }) =>
            hello.ticket === "spy"
              ? Effect.succeed(false)
              : Effect.sync(() => {
                  hellos.push(hello.ticket);
                }).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() =>
                    Effect.sync(() => {
                      interrupted++;
                    })
                  )
                ),
          1500
        );
        // A spy asks once as a peer that joins does, to learn what the game
        // is, then Eve writes her asks herself.
        const said: Uint8Array[] = [];
        yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("spy"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                  entry: Ticket,
                  hello: { ticket: "spy" },
                })
              )
            ),
          ]
        );
        const ask = askIn(said);
        const eve = yield* (yield* hub.join("eve")).channel("hall");
        yield* eve.send(
          yield* Effect.orDie(
            Message.encodeAsk({
              ...ask,
              id: 77,
              hello: helloOf({ ticket: "first" }),
            })
          ),
          { to: "arena" }
        );
        // Then copies, each with a hello that is no JSON, twice its
        // host's awayFor.
        const copy = yield* Effect.orDie(
          Message.encodeAsk({ ...ask, id: 77, hello: new Uint8Array([123]) })
        );
        for (let step = 0; step < 3 * HZ; step++) {
          yield* eve.send(copy, { to: "arena" });
          yield* walk(hub, [host], 1);
          yield* eve.receive();
        }
        expect(hellos).toEqual(["first"]);
        expect(interrupted).toBe(0);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps a peer asking, the same ask once a second, while an admit slower than its awayFor runs, as it hears from its host twice a second, runs admit once for it, and lets it in",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let admits = 0;
        const host = yield* doorman(
          hub,
          () =>
            Effect.as(
              Effect.andThen(
                Effect.sync(() => admits++),
                Effect.sleep("5 seconds")
              ),
              true
            ),
          2000
        );
        const said: Uint8Array[] = [];
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => saying(room, said)),
        };
        const [ada] = yield* until(
          hub,
          [host],
          [ticketed(rooms, "ada", "gold", 2000)]
        );
        expect(Exit.isSuccess(ada!.exit)).toBe(true);
        expect(ada!.step).toBeGreaterThan(5 * HZ);
        const asks = said
          .map((bytes) => Message.decodeAsk(bytes))
          .filter(Exit.isSuccess)
          .map(({ value }) => value.id);
        expect(asks.length).toBeGreaterThanOrEqual(5);
        expect(new Set(asks).size).toBe(1);
        expect(admits).toBe(1);
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds a name for an admit that never returns only while its peer asks: the join waits as long as it isn't interrupted, asks nothing after, and the host interrupts admit within its awayFor and lets the name in again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        let admits = 0;
        let interrupted: number | undefined;
        const host = yield* doorman(
          hub,
          ({ app, hello }) =>
            Effect.suspend(() => {
              admits++;
              return hello.ticket === "never"
                ? Effect.onInterrupt(Effect.never, () =>
                    Effect.sync(() => {
                      interrupted = app.time.tick;
                    })
                  )
                : Effect.succeed(true);
            }),
          awayFor
        );
        const said: Uint8Array[] = [];
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => saying(room, said)),
        };
        let done: Exit.Exit<Walker, unknown> | undefined;
        const first = yield* Effect.forkChild(
          Effect.flatMap(
            Effect.exit(Effect.scoped(ticketed(rooms, "grace", "never", 2000))),
            (exit) =>
              Effect.sync(() => {
                done = exit;
              })
          )
        );
        const steps = Effect.fnUntraced(function* (count: number) {
          for (let step = 0; step < count; step++) {
            hub.step();
            yield* Effect.orDie(host.tick());
            yield* TestClock.adjust(1000 / HZ);
            yield* Effect.yieldNow;
          }
        });
        // Five times its awayFor, and it waits still.
        yield* steps(10 * HZ);
        expect(done).toBe(undefined);
        const asked = said.length;
        yield* Fiber.interrupt(first);
        const stopped = host.app.time.tick;
        yield* steps(((awayFor + 2000) / 1000) * HZ);
        expect(said).toHaveLength(asked);
        expect(interrupted).toBeDefined();
        expect(interrupted! - stopped).toBeLessThanOrEqual(
          ((awayFor + 1000) / 1000) * HZ
        );
        const [again] = yield* until(
          hub,
          [host],
          [ticketed(hub, "grace", "gold")]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
        expect(admits).toBe(2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs one admit at a time for a name even when admit can't be interrupted: a name whose peer stopped asking and asks anew waits until the admit that runs for it has ended, and is free the tick after",
    () =>
      Effect.gen(function* () {
        const awayFor = 2000;
        for (let gap = 0; gap <= 200; gap += 5) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              let running = 0;
              let most = 0;
              const begins: number[] = [];
              const ends: number[] = [];
              // Five seconds, which the host's interruption doesn't stop.
              const host = yield* doorman(
                hub,
                ({ app }) =>
                  Effect.uninterruptible(
                    Effect.gen(function* () {
                      begins.push(app.time.tick);
                      running++;
                      most = Math.max(most, running);
                      yield* Effect.sleep("5 seconds");
                      running--;
                      ends.push(app.time.tick);
                      return true;
                    })
                  ),
                awayFor
              );
              // Ada asks, gives up, and asks anew `gap` steps after.
              const first = yield* Effect.forkChild(
                Effect.scoped(ticketed(hub, "ada", "t"))
              );
              let second: Exit.Exit<Walker, unknown> | undefined;
              let asked = 0;
              for (let step = 0; second === undefined; step++) {
                expect(step, `gap ${gap}`).toBeLessThan(10 + gap + 20 * HZ);
                if (step === 10) {
                  yield* Fiber.interrupt(first);
                }
                if (step === 10 + gap) {
                  asked = host.app.time.tick;
                  yield* Effect.forkChild(
                    Effect.flatMap(
                      Effect.exit(ticketed(hub, "ada", "t")),
                      (exit) =>
                        Effect.sync(() => {
                          second = exit;
                        })
                    )
                  );
                }
                hub.step();
                yield* Effect.orDie(host.tick());
                yield* TestClock.adjust(1000 / HZ);
                yield* Effect.yieldNow;
              }
              expect(most, `gap ${gap}`).toBe(1);
              expect(begins, `gap ${gap}`).toHaveLength(2);
              expect(Exit.isSuccess(second!), `gap ${gap}`).toBe(true);
              // Asked anew before the first ended, the next begins on the
              // tick after it ended.
              expect(begins[1]! - ends[0]!, `gap ${gap}`).toBe(
                asked < ends[0]! ? 1 : begins[1]! - ends[0]!
              );
              expect(begins[1]!, `gap ${gap}`).toBeGreaterThan(ends[0]!);
              expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
                "arena",
                "ada",
              ]);
            })
          );
        }
      }),
    // Forty-one games of hundreds of ticks each: two seconds of a machine
    // alone, more than the five Vitest gives on one that is busy.
    60_000
  );

  it.effect(
    "says a refusal again to the copy of the ask it refused that comes once a second, so a refusal lost to a cut still comes, and runs admit once",
    () =>
      Effect.gen(function* () {
        for (let cut = 0; cut < 10; cut++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 2 });
              let admits = 0;
              const host = yield* doorman(
                hub,
                () =>
                  Effect.sync(() => {
                    admits++;
                    return false;
                  }),
                4000
              );
              const [grace] = yield* until(
                hub,
                [host],
                [Effect.scoped(ticketed(hub, "grace", "tin", 4000))],
                {
                  before: (step) => {
                    if (step === cut) {
                      hub.disconnect("grace");
                    } else if (step === cut + 3) {
                      hub.reconnect("grace");
                    }
                  },
                }
              );
              expect(failure(grace!.exit), `cut at ${cut}`).toEqual(
                new Session.JoinRefused({ host: "arena", refusal: { full: 8 } })
              );
              expect(grace!.step, `cut at ${cut}`).toBeLessThan(2 * HZ);
              expect(admits, `cut at ${cut}`).toBe(1);
            })
          );
        }
      })
  );

  it.effect(
    "answers a peer back on its channel at once, though it answered it within the second: an answer lost to a second cut comes two trips after the peer is back",
    () =>
      Effect.gen(function* () {
        // A trip is two steps: its ask goes, the answer comes, and a step
        // on each side to take them.
        const delay = 2;
        for (let cut = 0; cut < 12; cut++) {
          for (let gap = 0; gap < 8; gap++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay });
                const host = yield* doorman(
                  hub,
                  () => Effect.succeed(false),
                  4000
                );
                const back = cut + 3 + gap + 3;
                const [grace] = yield* until(
                  hub,
                  [host],
                  [Effect.scoped(ticketed(hub, "grace", "tin", 4000))],
                  {
                    before: (step) => {
                      if (step === cut || step === cut + 3 + gap) {
                        hub.disconnect("grace");
                      } else if (step === cut + 3 || step === back) {
                        hub.reconnect("grace");
                      }
                    },
                  }
                );
                expect(failure(grace!.exit), `cut ${cut} gap ${gap}`).toEqual(
                  new Session.JoinRefused({
                    host: "arena",
                    refusal: { full: 8 },
                  })
                );
                expect(
                  grace!.step,
                  `cut ${cut} gap ${gap}`
                ).toBeLessThanOrEqual(back + 3 * delay);
              })
            );
          }
        }
      })
  );

  it.effect(
    "says again to a peer back on its channel what it last answered it, once, at once and unasked: that it is there while admit runs for it, its refusal, or that it is gone",
    () =>
      Effect.gen(function* () {
        // What a peer with a ticket asks, read off one that asked.
        const said: Uint8Array[] = [];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const hub = Hub.make();
            const host = yield* doorman(hub, () => Effect.succeed(false));
            yield* until(
              hub,
              [host],
              [
                Effect.scoped(
                  ticketed(
                    {
                      join: (name) =>
                        Effect.map(hub.join(name), (room) =>
                          saying(room, said)
                        ),
                    },
                    "spy",
                    "tin"
                  )
                ),
              ]
            );
          })
        );
        const asking = yield* Effect.orDie(
          Message.encodeAsk({ ...askIn(said), id: 4242 })
        );
        const anew = yield* Effect.orDie(
          Message.encodeAsk({ ...askIn(said), id: 4243 })
        );
        let asked = 0;
        const answers: readonly (readonly [
          string,
          () => Effect.Effect<boolean>,
          (bytes: Uint8Array) => Exit.Exit<unknown, unknown>,
        ])[] = [
          ["there", () => Effect.never, Message.decodeMade],
          ["refused", () => Effect.succeed(false), Message.decodeRefused],
          ["gone", () => Effect.succeed(true), Message.decodeGone],
          // Let in and let go, then refused under a new ask: the refusal is
          // what her host answered her last.
          [
            "refused anew",
            () => Effect.sync(() => asked++ === 0),
            Message.decodeRefused,
          ],
        ];
        for (const [answer, admit, decode] of answers) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* doorman(hub, admit, 2000);
              const mallory = yield* (yield* hub.join("mallory")).channel(
                "hall"
              );
              let gone = 0;
              const heard = Effect.map(mallory.receive(), (all) => {
                const said = all.flatMap((one) =>
                  "bytes" in one ? [one.bytes] : []
                );
                gone += said.filter((bytes) =>
                  Exit.isSuccess(Message.decodeGone(bytes))
                ).length;
                return said.filter((bytes) => Exit.isSuccess(decode(bytes)))
                  .length;
              });
              const again = answer === "refused anew" ? anew : asking;
              /** Steps the hub and its host, and lets `admit` run between. */
              const pace = Effect.fnUntraced(function* (steps: number) {
                for (let step = 0; step < steps; step++) {
                  yield* walk(hub, [host], 1);
                  yield* Effect.yieldNow;
                }
              });
              if (answer === "gone" || answer === "refused anew") {
                // Let in, she says nothing more, and her host lets her go.
                yield* mallory.send(asking, { to: "arena" });
                yield* pace(3 * HZ);
                expect(kit(host.app.actionLog, Session.Left.name)).toEqual([
                  "mallory",
                ]);
                yield* mallory.receive();
              }
              yield* mallory.send(again, { to: "arena" });
              yield* pace(6);
              expect(yield* heard, answer).toBe(1);
              // Her socket drops and is back, well within the second her
              // host waits between two answers, and she asks nothing.
              hub.disconnect("mallory");
              yield* pace(1);
              hub.reconnect("mallory");
              yield* pace(4);
              expect(yield* heard, answer).toBe(1);
              yield* pace(4);
              expect(yield* heard, answer).toBe(0);
              // More than a second on, back as she asks: one answer, not one
              // for her ask and one for her coming back.
              yield* pace(HZ + 1);
              expect(yield* heard, answer).toBe(0);
              hub.disconnect("mallory");
              yield* pace(1);
              hub.reconnect("mallory");
              yield* mallory.send(again, { to: "arena" });
              yield* pace(4);
              expect(yield* heard, answer).toBe(1);
              if (answer === "refused anew") {
                expect(gone, answer).toBe(0);
              }
            })
          );
        }
      })
  );

  it.effect(
    "refuses each copy of a refused ask with the same refusal, without running admit, until it heard none for its awayFor, and runs admit for one after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        let admits = 0;
        const host = yield* doorman(
          hub,
          () =>
            Effect.sync(() => {
              admits++;
              return false;
            }),
          awayFor
        );
        const said: Uint8Array[] = [];
        const [refused] = yield* until(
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
        expect(failure(refused!.exit)).toBeInstanceOf(Session.JoinRefused);
        const ask = askIn(said);
        const mallory = yield* (yield* hub.join("mallory")).channel("hall");
        const copy = yield* Effect.orDie(Message.encodeAsk(ask));
        // A second on, so that the refusal it had is a second behind. Back
        // on its channel, it is said the refusal once more, unasked: the
        // one it was said before may have been lost with its socket.
        yield* walk(hub, [host], HZ);
        yield* TestClock.adjust(1000);
        const unasked = (yield* mallory.receive()).flatMap((one) => {
          if (!("bytes" in one)) {
            return [];
          }
          const answer = Message.decodeRefused(one.bytes);
          return Exit.isSuccess(answer) ? [answer.value] : [];
        });
        expect(unasked).toEqual([{ id: ask.id, refusal: { full: 8 } }]);
        /** Says the copy once a second for `seconds`, and returns the refusals of it. */
        const asking = Effect.fnUntraced(function* (seconds: number) {
          const answers: unknown[] = [];
          for (let step = 0; step < seconds * HZ; step++) {
            if (step % HZ === 0) {
              yield* mallory.send(copy, { to: "arena" });
            }
            yield* walk(hub, [host], 1);
            yield* TestClock.adjust(1000 / HZ);
            yield* Effect.yieldNow;
            for (const one of yield* mallory.receive()) {
              if ("bytes" in one) {
                const answer = Message.decodeRefused(one.bytes);
                if (Exit.isSuccess(answer)) {
                  answers.push(answer.value);
                }
              }
            }
          }
          return answers;
        });
        const answers = yield* asking(5);
        expect(answers).toHaveLength(5);
        expect(new Set(answers.map((one) => JSON.stringify(one)))).toEqual(
          new Set([JSON.stringify({ id: ask.id, refusal: { full: 8 } })])
        );
        expect(admits).toBe(1);
        // Nothing of it for its awayFor and a second, and it forgot it.
        for (let step = 0; step < ((awayFor + 1000) / 1000) * HZ; step++) {
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
        }
        expect(yield* asking(1)).toHaveLength(1);
        expect(admits).toBe(2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "is no answer to a peer that asks anew when it refused an ask of its own before, or let one in and let it go: what it said to that ask, late on the wire, ends nothing",
    () =>
      Effect.gen(function* () {
        // Ada asks under 7, and what her host said to her ask 6 comes as
        // she does.
        const host = yield* hosting(Hub.make(), "arena");
        const bytes = Save.encode(yield* Save.make(host.app));
        const made = { game: 1, hz: HZ, host: "arena" };
        const heard: Room.Said[] = [];
        const channel: Room.Channel = {
          send: () => Effect.void,
          receive: () => Effect.sync(() => heard.splice(0)),
        };
        const from = (said: Uint8Array): Room.Said => ({
          from: "arena",
          bytes: said,
        });
        let done: Exit.Exit<unknown, unknown> | undefined;
        yield* Effect.forkChild(
          Effect.flatMap(
            Effect.exit(
              asking(
                channel,
                { id: 7, game: 1, hz: HZ },
                {
                  me: "ada",
                  host: "arena",
                  made,
                  awayFor: 60_000,
                  refusal: (refusal) => refusal,
                }
              )
            ),
            (exit) =>
              Effect.sync(() => {
                done = exit;
              })
          )
        );
        yield* Effect.yieldNow;
        for (let step = 0; step < HZ; step++) {
          if (step === 3) {
            heard.push(
              from(
                yield* Effect.orDie(
                  Message.encodeRefused({ id: 6, refusal: { full: 8 } })
                )
              ),
              from(yield* Effect.orDie(Message.encodeGone({ tick: 40, id: 6 })))
            );
          }
          if (step % (HZ / 2) === 0) {
            heard.push(from(yield* Effect.orDie(Message.encodeMade(made))));
          }
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(done).toBeUndefined();
        // Let in under 7, it has its save.
        heard.push(
          from(
            yield* Effect.orDie(
              Message.encodePiece({ id: 7, at: 0, of: 1, tick: 50, bytes })
            )
          )
        );
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
        expect(done).toBeDefined();
        expect(failure(done!)).toBeUndefined();
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets in a peer that stopped asking just before admit let it in, then issues Session.Left from it, vanished, within its awayFor: the race a join that gives up runs",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        const host = yield* doorman(
          hub,
          () => Effect.as(Effect.sleep("2 seconds"), true),
          awayFor
        );
        const first = yield* Effect.forkChild(
          Effect.scoped(ticketed(hub, "grace", "gold"))
        );
        const steps = Effect.fnUntraced(function* (count: number) {
          for (let step = 0; step < count; step++) {
            hub.step();
            yield* Effect.orDie(host.tick());
            yield* TestClock.adjust(1000 / HZ);
            yield* Effect.yieldNow;
          }
        });
        yield* steps(HZ + HZ / 2);
        yield* Fiber.interrupt(first);
        yield* steps(((awayFor + 3000) / 1000) * HZ);
        const story = host.app.actionLog.flatMap((entry) =>
          "name" in entry && entry.from === "grace"
            ? [{ tick: entry.tick, name: entry.name, payload: entry.payload }]
            : []
        );
        expect(story.map(({ name, payload }) => ({ name, payload }))).toEqual([
          { name: Session.Joined.name, payload: null },
          { name: Session.Left.name, payload: { vanished: true } },
        ]);
        expect(story[1]!.tick - story[0]!.tick).toBeLessThanOrEqual(
          ((awayFor + 1000) / 1000) * HZ
        );
        // The name is free: she comes in when she asks again.
        const [again] = yield* until(
          hub,
          [host],
          [ticketed(hub, "grace", "gold")]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "refuses a peer with no reason when admit dies, logs the defect on the host, and lets the name in when it asks again",
    () => {
      const logged: string[] = [];
      return Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* doorman(hub, ({ hello }) =>
          hello.ticket === "boom"
            ? Effect.die(new Error("boom"))
            : Effect.succeed(true)
        );
        const [grace] = yield* until(
          hub,
          [host],
          [Effect.scoped(ticketed(hub, "grace", "boom"))]
        );
        const refused = failure(grace!.exit);
        expect(refused).toBeInstanceOf(Session.JoinRefused);
        expect((refused as Session.JoinRefused<unknown>).refusal).toBe(
          undefined
        );
        expect(
          logged.filter((message) =>
            message.includes(`The host's admit died deciding on "grace"`)
          )
        ).toHaveLength(1);
        expect(logged.join("\n")).toContain("boom");
        const [again] = yield* until(
          hub,
          [host],
          [ticketed(hub, "grace", "gold")]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Logger.layer([
            Logger.make((entry) => {
              logged.push(
                `${[entry.message].flat().join(" ")}: ${Cause.pretty(entry.cause)}`
              );
            }),
          ])
        )
      );
    }
  );

  it.effect(
    "forgets the ask of a peer that crashed as an admit that never returns ran for it, though one of its name asks anew all the while: the first is interrupted after its awayFor, and the second let in",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let admits = 0;
        let interrupted = 0;
        const host = yield* doorman(
          hub,
          () =>
            Effect.suspend(() =>
              ++admits === 1
                ? Effect.onInterrupt(Effect.never, () =>
                    Effect.sync(() => interrupted++)
                  )
                : Effect.succeed(true)
            ),
          2000
        );
        const crashing = yield* Effect.forkChild(
          Effect.scoped(ticketed(hub, "grace", "gold"))
        );
        for (let step = 0; step < HZ / 2; step++) {
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        yield* Fiber.interrupt(crashing);
        expect(admits).toBe(1);
        // Under a new ask at once, once a second: her host's two seconds
        // for the first count from the last it heard of that one.
        const [again] = yield* until(
          hub,
          [host],
          [ticketed(hub, "grace", "gold")],
          { steps: 10 * HZ }
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
        expect(again!.step).toBeGreaterThan(HZ);
        expect(again!.step).toBeLessThan(3 * HZ);
        expect(interrupted).toBe(1);
        expect(admits).toBe(2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs one admit at a time for a name: a peer that crashes as it is decided on, and asks again, waits for the first to end",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let running = 0;
        let most = 0;
        const host = yield* doorman(
          hub,
          () =>
            Effect.gen(function* () {
              running++;
              most = Math.max(most, running);
              yield* Effect.sleep("3 seconds");
              return true;
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  running--;
                })
              )
            ),
          2000
        );
        const crashing = yield* Effect.forkChild(
          Effect.scoped(ticketed(hub, "grace", "gold", 2000))
        );
        for (let step = 0; step < HZ / 2; step++) {
          hub.step();
          yield* Effect.orDie(host.tick());
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        yield* Fiber.interrupt(crashing);
        const [again] = yield* until(
          hub,
          [host],
          [ticketed(hub, "grace", "gold", 2000)]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
        expect(most).toBe(1);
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
      | Session.Dropped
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

/** What the host of a hall with tickets asks, and refuses with a reason. */
const Reasoned = Session.entry({
  hello: Schema.Struct({ ticket: Schema.String }),
  refusal: Schema.Struct({ why: Schema.String }),
});

/**
 * The host of a hall with tickets named `name`, whose admit lets in a peer
 * whose ticket begins with "in", and refuses any other with a reason as long
 * as its ticket's number says.
 */
const reasoning = (rooms: Pick<Rooms, "join">, name: string) =>
  Effect.gen(function* () {
    return yield* Session.host(Hallway, yield* rooms.join(name), {
      channel: "hall",
      hz: HZ,
      hashEvery: 1,
      entry: Reasoned,
      admit: ({ hello }) =>
        hello.ticket.startsWith("in")
          ? Effect.void
          : Effect.fail({ why: "a".repeat(Number(hello.ticket)) }),
    }).pipe(Seed.withSeed(5));
  });

/** Joins the hall `host` orders as `name`, with `ticket`, in a room `rooms` joins. */
const reasoned = (
  rooms: Pick<Rooms, "join">,
  name: string,
  host: string,
  ticket: string
) =>
  Effect.gen(function* () {
    return yield* Session.join(Hallway, yield* rooms.join(name), {
      channel: "hall",
      host,
      hz: HZ,
      hashEvery: 1,
      ahead: 0,
      entry: Reasoned,
      hello: { ticket },
    });
  });

/** A hello as an ask carries it: its JSON text, in UTF-8. */
const helloOf = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value));

/**
 * The longest ticket a peer may ask with, in characters: its ask, with the
 * greatest number a peer draws for one, takes a frame. `ask` is an ask of the
 * game, with any hello.
 */
const longestTicket = Effect.fnUntraced(function* (ask: Message.Ask) {
  const length = (characters: number) =>
    Effect.map(
      Effect.orDie(
        Message.encodeAsk({
          ...ask,
          id: MOST_ID,
          hello: helloOf({ ticket: "a".repeat(characters) }),
        })
      ),
      (bytes) => bytes.length
    );
  const near = FRAME - 100;
  const longest = near + FRAME - (yield* length(near));
  if (
    (yield* length(longest)) !== FRAME ||
    (yield* length(longest + 1)) !== FRAME + 1
  ) {
    return yield* Effect.die(
      new Error(
        `An ask whose ticket takes ${longest} characters isn't a frame.`
      )
    );
  }
  return longest;
});

/**
 * The longest reason the host may refuse with, in characters: its refusal,
 * of the greatest number a peer draws for an ask, takes a frame.
 */
const longestReason = Effect.fnUntraced(function* () {
  const length = (characters: number) =>
    Effect.map(
      Effect.orDie(
        Message.encodeRefused({
          id: MOST_ID,
          refusal: { why: "a".repeat(characters) },
        })
      ),
      (bytes) => bytes.length
    );
  const near = FRAME - 100;
  const longest = near + FRAME - (yield* length(near));
  if (
    (yield* length(longest)) !== FRAME ||
    (yield* length(longest + 1)) !== FRAME + 1
  ) {
    return yield* Effect.die(
      new Error(
        `A refusal whose reason takes ${longest} characters isn't a frame.`
      )
    );
  }
  return longest;
});

/** The first ask among what a peer sent. */
const askIn = (said: readonly Uint8Array[]) =>
  said.map((bytes) => Message.decodeAsk(bytes)).find(Exit.isSuccess)!.value;

/** What a peer's hello or a host's refusal takes in its JSON form, of so many characters. */
const json = (key: string, characters: number) =>
  JSON.stringify({ [key]: "a".repeat(characters) }).length;

describe("what a peer says as it asks, and what the host refuses it with", () => {
  it.effect(
    "goes in a frame a relay takes: a peer asks with a hello as long as one may be, and its join dies before it says anything with one a byte longer, saying how long each is",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* reasoning(hub, "arena");
        const said = new Map<string, Uint8Array[]>();
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => {
              const sent: Uint8Array[] = [];
              said.set(name, sent);
              return saying(room, sent);
            }),
        };
        const [probe] = yield* until(
          hub,
          [host],
          [reasoned(rooms, "probe", "arena", "in")]
        );
        expect(Exit.isSuccess(probe!.exit)).toBe(true);
        const longest = yield* longestTicket(askIn(said.get("probe")!));
        const ticket = `in${"a".repeat(longest - 2)}`;
        const [ada, grace] = yield* until(
          hub,
          [host],
          [
            reasoned(rooms, "ada", "arena", ticket),
            reasoned(rooms, "grace", "arena", `${ticket}a`),
          ]
        );
        expect(Exit.isSuccess(ada!.exit)).toBe(true);
        expect(askIn(said.get("ada")!).hello).toEqual(helloOf({ ticket }));
        expect(
          Math.max(...said.get("ada")!.map((bytes) => bytes.length))
        ).toBeLessThanOrEqual(FRAME);
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "probe",
          "ada",
        ]);
        const died = failure(grace!.exit);
        expect(Exit.hasDies(grace!.exit)).toBe(true);
        expect(String(died)).toContain(
          `What "grace" says as it asks to come in, its hello, takes ${json("ticket", longest + 1)} bytes in its JSON form, and ${json("ticket", longest)} at most`
        );
        expect(said.get("grace")).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes in a frame a relay takes: the host refuses with a reason as long as one may be, and its tick dies on one a byte longer, saying whom it refused and how long each is",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* reasoning(hub, "arena");
        const longest = yield* longestReason();
        const [ada] = yield* until(
          hub,
          [host],
          [Effect.scoped(reasoned(hub, "ada", "arena", String(longest)))]
        );
        expect(failure(ada!.exit)).toEqual(
          new Session.JoinRefused({
            host: "arena",
            refusal: { why: "a".repeat(longest) },
          })
        );
        let grace: Exit.Exit<Walker, unknown> | undefined;
        yield* Effect.forkChild(
          Effect.flatMap(
            Effect.exit(
              Effect.scoped(
                reasoned(hub, "grace", "arena", String(longest + 1))
              )
            ),
            (exit) =>
              Effect.sync(() => {
                grace = exit;
              })
          )
        );
        let ticked: Exit.Exit<boolean, unknown> = Exit.succeed(true);
        for (let step = 0; step < 2 * HZ && Exit.isSuccess(ticked); step++) {
          hub.step();
          ticked = yield* Effect.exit(host.tick());
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(Exit.hasDies(ticked)).toBe(true);
        expect(String(failure(ticked))).toContain(
          `The host's admit refused "grace" with what takes ${json("why", longest + 1)} bytes in its JSON form, and a refusal takes ${json("why", longest)} at most`
        );
        // She heard no refusal.
        expect(grace).toBe(undefined);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "answers the other asks it decided on the tick that dies on a refusal too long, and refuses that peer with no reason, to a driver that ticks on",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* reasoning(hub, "arena");
        const longest = yield* longestReason();
        const ends = new Map<string, Exit.Exit<Walker, unknown>>();
        // They ask at once, so that the host decides on each on one tick,
        // grace's first.
        for (const [name, ticket] of [
          ["grace", String(longest + 1)],
          ["ada", "in"],
          ["edsger", "5"],
        ] as const) {
          yield* Effect.forkChild(
            Effect.flatMap(
              Effect.exit(Effect.scoped(reasoned(hub, name, "arena", ticket))),
              (exit) =>
                Effect.sync(() => {
                  ends.set(name, exit);
                })
            )
          );
        }
        yield* Effect.yieldNow;
        const died: unknown[] = [];
        for (let step = 0; step < 4 * HZ && ends.size < 3; step++) {
          hub.step();
          const ticked = yield* Effect.exit(host.tick());
          if (Exit.isFailure(ticked)) {
            died.push(failure(ticked));
          }
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(died).toHaveLength(1);
        expect(String(died[0])).toContain(
          `The host's admit refused "grace" with what takes ${json("why", longest + 1)} bytes`
        );
        expect([...ends.keys()].toSorted()).toEqual(["ada", "edsger", "grace"]);
        expect(Exit.isSuccess(ends.get("ada")!)).toBe(true);
        expect(failure(ends.get("edsger")!)).toEqual(
          new Session.JoinRefused({ host: "arena", refusal: { why: "aaaaa" } })
        );
        expect(failure(ends.get("grace")!)).toEqual(
          new Session.JoinRefused({ host: "arena", refusal: undefined })
        );
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes in a frame a relay takes beside the game's alike: the host and a peer that joins each die as they are made with an alike a byte longer than the most, saying how long it is and the most it may be, play with the most, and leave a hello what the alike doesn't take",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        /** The size and the most an alike may be, as a make that dies says. */
        const most = (exit: Exit.Exit<unknown, unknown>) => {
          expect(Exit.hasDies(exit)).toBe(true);
          const said = String(failure(exit));
          const [, size, at] =
            /The game's alike takes (\d+) bytes, and (\d+) at most/.exec(
              said
            ) ?? [];
          expect(size, said).toBeDefined();
          return { size: Number(size), most: Number(at) };
        };
        const hosted = (alike: string, room: Room.Room) =>
          Session.host(Hallway, room, {
            channel: "hall",
            hz: HZ,
            hashEvery: 1,
            alike,
          }).pipe(Seed.withSeed(5));
        const joined = (
          alike: string,
          room: Room.Room,
          hello?: { readonly ticket: string }
        ) =>
          hello === undefined
            ? Session.join(Hallway, room, {
                channel: "hall",
                host: "arena",
                hz: HZ,
                hashEvery: 1,
                alike,
              })
            : Session.join(Hallway, room, {
                channel: "hall",
                host: "arena",
                hz: HZ,
                hashEvery: 1,
                alike,
                entry: Ticket,
                hello,
              });
        /** How a make in a room of its own as `name` ends. */
        const making = <A, E>(
          name: string,
          make: (room: Room.Room) => Effect.Effect<A, E, Scope.Scope>
        ) => Effect.exit(Effect.scoped(Effect.flatMap(hub.join(name), make)));
        // The host: its name rides with its alike on what it says it was
        // made with.
        const host = most(
          yield* making("arena", (room) => hosted("a".repeat(70_000), room))
        );
        expect(host.size).toBe(70_000);
        expect(
          most(
            yield* making("arena", (room) =>
              hosted("a".repeat(host.most + 1), room)
            )
          )
        ).toEqual({ size: host.most + 1, most: host.most });
        // A peer that joins: its ask, and what it says it was made with.
        const peer = most(
          yield* making("ada", (room) => joined("a".repeat(70_000), room))
        );
        const said: Uint8Array[] = [];
        expect(
          most(
            yield* making("ada", (room) =>
              joined("a".repeat(peer.most + 1), saying(room, said))
            )
          )
        ).toEqual({ size: peer.most + 1, most: peer.most });
        expect(said).toEqual([]);
        expect(peer.most).toBe(host.most);
        // At the most: the host answers one made otherwise in a frame, and
        // lets in one made alike, which answers a peer that asks it in one.
        const alike = "a".repeat(host.most);
        const over: string[] = [];
        const hostSaid: Uint8Array[] = [];
        const adaSaid: Uint8Array[] = [];
        const arena = yield* hosted(
          alike,
          framed(saying(yield* hub.join("arena"), hostSaid), over)
        );
        const [bob, ada] = yield* until(
          hub,
          [arena],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("bob"), (room) =>
                joined("b", framed(room, over))
              )
            ),
            Effect.flatMap(hub.join("ada"), (room) =>
              joined(alike, framed(saying(room, adaSaid), over))
            ),
          ]
        );
        expect(failure(bob!.exit)).toBeInstanceOf(Drift.Unlike);
        const walker = yield* ada!.exit;
        const eve = yield* (yield* hub.join("eve")).channel("hall");
        yield* eve.send(
          yield* Effect.orDie(
            Message.encodeAsk({ ...askIn(adaSaid), id: 1, alike: "e" })
          ),
          { to: "ada" }
        );
        yield* walk(hub, [arena, walker], 3);
        expect(over).toEqual([]);
        expect(Math.max(...hostSaid.map((bytes) => bytes.length))).toBe(FRAME);
        expect(Math.max(...adaSaid.map((bytes) => bytes.length))).toBe(FRAME);
        // A hello has what the alike doesn't take, less what says how long
        // it is: one that says it in as many bytes, more than 16,383, leaves
        // it as much.
        const hellos = new Set<number>();
        for (const size of [16_384, 40_000, peer.most - 100]) {
          const exit = yield* making("grace", (room) =>
            joined("a".repeat(size), room, { ticket: "a".repeat(70_000) })
          );
          const [, at] =
            /its hello, takes \d+ bytes in its JSON form, and (\d+) at most/.exec(
              String(failure(exit))
            ) ?? [];
          hellos.add(size + Number(at));
        }
        expect(hellos.size).toBe(1);
        expect([...hellos][0]).toBeLessThan(peer.most);
        // An alike as long as it may be leaves a hello nothing.
        expect(
          String(
            failure(
              yield* making("grace", (room) =>
                joined("a".repeat(peer.most), room, { ticket: "" })
              )
            )
          )
        ).toContain(
          `What "grace" says as it asks to come in, its hello, takes 13 bytes in its JSON form, and 0 at most beside the game's alike of ${peer.most} bytes`
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes, as every frame of a game a host orders does, in a frame a relay takes: an ask and a refusal as long as each may be, a save of 3.2 MB, turns of a thousand actions a tick, and a leave, with names as long as a relay lets them be",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 2 });
        const over: string[] = [];
        const refused: string[] = [];
        const said = new Map<string, Uint8Array[]>();
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => {
              const sent: Uint8Array[] = [];
              said.set(name, sent);
              return framed(relayed(saying(room, sent), refused), over);
            }),
          step: () => hub.step(),
        };
        const arena = long("arena");
        const host = yield* reasoning(rooms, arena);
        yield* host.app.enqueue(Pile, { count: 200_000 });
        const [probe] = yield* until(
          rooms,
          [host],
          [reasoned(rooms, long("probe"), arena, "in")]
        );
        const walkers = [host, yield* probe!.exit];
        const start = walkers[1]!.app.time.tick;
        expect(Save.encode(yield* Save.make(host.app)).length).toBeGreaterThan(
          3_200_000
        );
        const longest = yield* longestTicket(askIn(said.get(long("probe"))!));
        const reason = yield* longestReason();
        const [ada, grace] = yield* until(rooms, walkers, [
          reasoned(rooms, long("ada"), arena, `in${"a".repeat(longest - 2)}`),
          Effect.scoped(reasoned(rooms, long("grace"), arena, String(reason))),
        ]);
        expect(failure(grace!.exit)).toBeInstanceOf(Session.JoinRefused);
        walkers.push(yield* ada!.exit);
        let value = 0;
        for (let step = 0; step < 2; step++) {
          for (const walker of walkers) {
            for (let at = 0; at < 1000; at++) {
              yield* walker.app.enqueue(Tap, { value: value++ });
            }
          }
          yield* walk(rooms, walkers, 1);
        }
        const [left] = yield* until(rooms, walkers.slice(0, 2), [
          walkers[2]!.leave,
        ]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* level(rooms, host, [walkers[1]!]);
        expectAsHost(yield* beside(host, walkers[1]!, start));
        expect(kit(host.app.actionLog, Tap.name)).toHaveLength(value);
        // The host sent a piece, a refusal and a turn of a frame or near.
        const largest = Math.max(
          ...said.get(arena)!.map((bytes) => bytes.length)
        );
        expect(largest).toBeGreaterThan(FRAME - 200);
        expect(over).toEqual([]);
        expect(refused).toEqual([]);
      }).pipe(Effect.scoped),
    120_000
  );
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
    "ends with false the leave of a peer whose ticks stalled past the host's awayFor, which runs its own Session.Left, vanished, and whose last tap is on no turn",
    () =>
      Effect.gen(function* () {
        // Grace's driver stops for longer than her host waits, over hubs
        // slow enough that she still has turns to run when she wakes: among
        // them the one that holds her going, vanished. Ada says how far she
        // has the turns once a second, and a trip there and back takes less
        // than the half second the host waits on top.
        for (const [delay, stalled] of [
          [6, 55],
          [8, 50],
        ] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay });
              const host = yield* hosting(hub, "arena", { awayFor: 1500 });
              const [ada, grace] = yield* entered(hub, [host], "arena", [
                "ada",
                "grace",
              ]);
              yield* walk(hub, [host, ada!, grace!], 3 * delay);
              yield* walk(hub, [host, ada!], stalled);
              yield* grace!.app.enqueue(Tap, { value: 77 });
              const [left] = yield* until(hub, [host, ada!], [grace!.leave]);
              expect(left!.exit, `delay ${delay}`).toEqual(Exit.succeed(false));
              expect(leaving(grace!.app.actionLog), `delay ${delay}`).toEqual([
                { from: "grace", vanished: true },
              ]);
              expect(
                kit(host.app.actionLog, Tap.name),
                `delay ${delay}`
              ).toEqual([]);
              expect(failure(yield* Effect.exit(grace!.tick()))).toEqual(
                new Session.Dropped({ peer: "grace", host: "arena" })
              );
            })
          );
        }
      })
  );

  it.effect(
    "lets an ask in once: a peer cut off while its save is on its way, and back about when its host stops waiting for it, comes in once at most, and its leave says true only after its tap is on a turn",
    () =>
      Effect.gen(function* () {
        // A hub that holds frames four steps; the host waits two seconds, the
        // peer eight. P1 is cut off as its save is on its way, and back a
        // little before to a little after its host stops waiting for it.
        for (let back = 54; back <= 66; back += 2) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 4 });
              const host = yield* hosting(hub, "arena", { awayFor: 2000 });
              let done: Exit.Exit<Walker, unknown> | undefined;
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(joining(hub, "p1", "arena", { awayFor: 8000 })),
                  (exit) =>
                    Effect.sync(() => {
                      done = exit;
                    })
                )
              );
              yield* Effect.yieldNow;
              let walker: Walker | undefined;
              let came = -1;
              let going: Fiber.Fiber<boolean> | undefined;
              let failed: unknown;
              for (let step = 0; step < 400; step++) {
                if (step === 5) {
                  hub.disconnect("p1");
                }
                if (step === back) {
                  hub.reconnect("p1");
                }
                hub.step();
                yield* Effect.orDie(host.tick());
                if (walker === undefined && done !== undefined) {
                  if (Exit.isFailure(done)) {
                    break;
                  }
                  walker = done.value;
                  came = step;
                }
                if (walker !== undefined && failed === undefined) {
                  if (step === came + 2) {
                    yield* walker.app.enqueue(Tap, { value: 1 });
                  }
                  if (step === came + 4) {
                    going = yield* Effect.forkChild(walker.leave);
                  } else if (going === undefined) {
                    failed = failure(yield* Effect.exit(walker.tick()));
                  }
                }
                yield* TestClock.adjust(1000 / HZ);
                yield* Effect.yieldNow;
              }
              const said = `back at ${back}`;
              const told = host.app.actionLog.flatMap((entry) =>
                "name" in entry && entry.from === "p1"
                  ? [
                      entry.name === Session.Left.name
                        ? `left${(entry.payload as { vanished: boolean }).vanished ? " vanished" : ""}`
                        : entry.name === Tap.name
                          ? "tap"
                          : "joined",
                    ]
                  : []
              );
              expect(
                told.filter((one) => one === "joined").length,
                said
              ).toBeLessThanOrEqual(1);
              expect(done, said).toBeDefined();
              if (Exit.isFailure(done!)) {
                expect(failure(done!), said).toBeInstanceOf(Session.Dropped);
                return;
              }
              if (going === undefined) {
                expect(failed, said).toBeInstanceOf(Session.Dropped);
                return;
              }
              const left = yield* Fiber.join(going);
              expect(told, said).toEqual(
                left ? ["joined", "tap", "left"] : ["joined", "left vanished"]
              );
            })
          );
        }
      })
  );

  it.effect(
    "answers a copy of an ask it let in, of a peer it has since forgotten, that the peer is gone, once a second, from as late as its awayFor and a half after it let the peer go, and lets nothing in again",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        // Mallory asks once as a peer that joins does, to learn what the
        // game is, then writes the ask herself and says nothing more.
        const said: Uint8Array[] = [];
        yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("spy"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                })
              )
            ),
          ]
        );
        const ask = said
          .map((bytes) => Message.decodeAsk(bytes))
          .find(Exit.isSuccess)!.value;
        const mallory = yield* (yield* hub.join("mallory")).channel("hall");
        const asking = yield* Effect.orDie(
          Message.encodeAsk({ ...ask, id: 4242 })
        );
        yield* mallory.send(asking, { to: "arena" });
        yield* walk(hub, [host], 3 * HZ);
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry && entry.from === "mallory" ? [entry.name] : []
          )
        ).toEqual([Session.Joined.name, Session.Left.name]);
        // Its awayFor and a half after it let her go, as a peer that waits
        // longer than its host and was cut off as it was let in asks again.
        const left = host.app.actionLog.findLast(
          (entry) => "name" in entry && entry.from === "mallory"
        )!.tick;
        yield* walk(hub, [host], left + 3 * HZ - host.app.time.tick);
        yield* mallory.receive();
        // The same ask again: she is told she is gone, and nothing more.
        const gone: Message.Gone[] = [];
        for (let step = 0; step < 2 * HZ; step++) {
          yield* mallory.send(asking, { to: "arena" });
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          for (const one of yield* mallory.receive()) {
            if ("bytes" in one) {
              const decoded = Message.decodeGone(one.bytes);
              if (Exit.isSuccess(decoded)) {
                gone.push(decoded.value);
              }
            }
          }
        }
        expect(gone.length).toBe(2);
        expect(gone.every((one) => one.id === 4242)).toBe(true);
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry && entry.from === "mallory" ? [entry.name] : []
          )
        ).toEqual([Session.Joined.name, Session.Left.name]);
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
    "sends a peer that left the turns it lacks, up to the one that holds its going, when either is back on its channel: its leave says true, whichever was cut off for a step as that turn was on its way",
    () =>
      Effect.gen(function* () {
        // A trip takes three steps: her leave is with her host at step 3,
        // and the turn that holds her going with her at step 6. Cut off for
        // a step while it is on its way, either of them, she is sent it
        // again, with those before it that were lost with it.
        for (const who of ["ada", "arena"]) {
          for (let cut = 0; cut < 12; cut++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: 3 });
                const host = yield* hosting(hub, "arena");
                const [joined] = yield* until(
                  hub,
                  [host],
                  [joining(hub, "ada", "arena", { awayFor: 2000 })]
                );
                const ada = unwrap(joined!.exit);
                yield* walk(hub, [host, ada], 10);
                const [left] = yield* until(hub, [host], [ada.leave], {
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
                expect(leaving(host.app.actionLog), when).toEqual([
                  { from: "ada", vanished: false },
                ]);
                expect(leaving(ada.app.actionLog), when).toEqual([
                  { from: "ada", vanished: false },
                ]);
                // Two trips after whoever was cut off is back, and four
                // steps more when her leave itself was lost.
                expect(left!.step, when).toBe(
                  cut < 3 ? cut + 10 : cut < 7 ? cut + 6 : 6
                );
              })
            );
          }
        }
      })
  );

  it.effect(
    "sends a peer that left, each time it is back on its channel, the turns from the first it hadn't said it has to the one that holds its going, and none after, until its awayFor has passed: then that it is gone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 3 });
        const alone: { readonly to: string; readonly bytes: Uint8Array }[] = [];
        const host = yield* hosting(
          {
            join: (name: string) =>
              Effect.map(hub.join(name), (room) => aside(room, alone)),
          },
          "arena",
          { awayFor: 2000 }
        );
        /** The ticks of the turns her host sent `peer` alone since, which of them holds her going, and how many times it said she is gone. */
        const sent = (peer = "ada") => {
          const hers = alone.splice(0).filter(({ to }) => to === peer);
          const turns = hers.flatMap(({ bytes }) => {
            const turn = Message.decodeTurn(bytes);
            return Exit.isSuccess(turn) ? [turn.value] : [];
          });
          return {
            ticks: turns.map(({ tick }) => tick),
            going: turns
              .filter(({ actions }) =>
                actions.some(
                  ({ from, name }) =>
                    from === peer && name === Session.Left.name
                )
              )
              .map(({ tick }) => tick),
            gone: hers.filter(({ bytes }) =>
              Exit.isSuccess(Message.decodeGone(bytes))
            ).length,
          };
        };
        const [joined] = yield* until(
          hub,
          [host],
          [joining(hub, "ada", "arena")]
        );
        const ada = unwrap(joined!.exit);
        yield* walk(hub, [host, ada], 10);
        // She last said how far she has the turns as she left. She is cut
        // off as the turn that holds her going is on its way, and again as
        // what her host sends her on her return is: a trip after she is
        // back, when her host hears she is.
        const heard = ada.app.time.tick;
        alone.length = 0;
        let first: ReturnType<typeof sent> | undefined;
        const [left] = yield* until(hub, [host], [ada.leave], {
          before: (step) => {
            if (step === 5 || step === 10) {
              hub.disconnect("ada");
            } else if (step === 6 || step === 20) {
              hub.reconnect("ada");
            }
            if (step === 10) {
              first = sent();
            }
          },
        });
        expect(left!.exit).toEqual(Exit.succeed(true));
        const [going] = first!.going;
        expect(first!.going).toEqual([ada.app.time.tick - 1]);
        expect(first!.ticks).toEqual(
          Array.from({ length: going! - heard + 1 }, (_, at) => heard + at)
        );
        expect(first!.gone).toBe(0);
        // Her host was ten ticks on when she was back again: the same turns.
        expect(host.app.time.tick).toBeGreaterThan(going! + 10);
        expect(sent()).toEqual(first);
        // Its two seconds after a peer went, and the second it lets go of
        // such things within, her host no longer keeps them: cut off for
        // that long, Grace is one it let go, as any other.
        const [grace] = yield* until(
          hub,
          [host],
          [joining(hub, "grace", "arena")]
        );
        yield* walk(hub, [host, unwrap(grace!.exit)], 10);
        alone.length = 0;
        const [late] = yield* until(hub, [host], [unwrap(grace!.exit).leave], {
          before: (step) => {
            if (step === 4) {
              hub.disconnect("grace");
            } else if (step === 4 + 3 * HZ) {
              hub.reconnect("grace");
            }
          },
        });
        expect(late!.exit).toEqual(Exit.succeed(false));
        expect(sent("grace")).toEqual({ ticks: [], going: [], gone: 1 });
      })
  );

  it.effect(
    "sends each of two peers that left a tick apart the turns up to its own going, when it is back on its channel",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 3 });
        const host = yield* hosting(hub, "arena");
        const joined = yield* until(
          hub,
          [host],
          [
            joining(hub, "ada", "arena", { awayFor: 2000 }),
            joining(hub, "grace", "arena", { awayFor: 2000 }),
          ]
        );
        const [ada, grace] = joined.map(({ exit }) => unwrap(exit));
        yield* walk(hub, [host, ada!, grace!], 10);
        // Grace leaves a step after Ada: the turn that holds Ada's going is
        // the one her host lets her go on, and her own is the next. She is
        // cut off as hers is on its way.
        const left = yield* until(
          hub,
          [host],
          [ada!.leave, Effect.delay(grace!.leave, 1000 / HZ)],
          {
            before: (step) => {
              if (step === 6) {
                hub.disconnect("grace");
              } else if (step === 7) {
                hub.reconnect("grace");
              }
            },
          }
        );
        expect(left.map(({ exit }) => exit)).toEqual([
          Exit.succeed(true),
          Exit.succeed(true),
        ]);
        expect(leaving(grace!.app.actionLog)).toEqual([
          { from: "ada", vanished: false },
          { from: "grace", vanished: false },
        ]);
        expect(grace!.app.time.tick).toBe(ada!.app.time.tick + 1);
      })
  );

  it.effect(
    "says nothing of an ask it refused or let go to one of that name in its game now, back on its channel: the peer plays on, on its host's world",
    () =>
      Effect.gen(function* () {
        for (const cut of [1, 3, 10]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* doorman(hub, ({ hello }) =>
                Effect.succeed(hello.ticket === "gold")
              );
              // Ada is refused, comes in, crashes, and comes in again: her
              // host has an ask of hers it refused and one it let go.
              const [refused] = yield* until(
                hub,
                [host],
                [Effect.scoped(ticketed(hub, "ada", "tin"))]
              );
              expect(failure(refused!.exit)).toBeInstanceOf(
                Session.JoinRefused
              );
              const crashing = yield* Scope.make();
              const [first] = yield* until(
                hub,
                [host],
                [ticketed(hub, "ada", "gold")]
              ).pipe(Scope.provide(crashing));
              yield* walk(hub, [host, unwrap(first!.exit)], 5);
              yield* Scope.close(crashing, Exit.void);
              yield* walk(hub, [host], 5);
              let back = false;
              let stale = 0;
              const rooms = {
                join: (name: string) =>
                  Effect.map(hub.join(name), (room) =>
                    changing(room, (said) =>
                      Effect.sync(() => {
                        if (
                          back &&
                          (Exit.isSuccess(Message.decodeRefused(said.bytes)) ||
                            Exit.isSuccess(Message.decodeGone(said.bytes)))
                        ) {
                          stale++;
                        }
                        return said;
                      })
                    )
                  ),
              };
              const [second] = yield* until(
                hub,
                [host],
                [ticketed(rooms, "ada", "gold")]
              );
              const ada = unwrap(second!.exit);
              const start = ada.app.time.tick;
              expect(leaving(host.app.actionLog)).toEqual([
                { from: "ada", vanished: true },
              ]);
              yield* walk(hub, [host, ada], 5);
              hub.disconnect("ada");
              yield* walk(hub, [host], cut);
              hub.reconnect("ada");
              back = true;
              yield* walk(hub, [host, ada], 2 * HZ);
              expect(stale, `cut for ${cut}`).toBe(0);
              yield* level(hub, host, [ada]);
              expectAsHost(yield* beside(host, ada, start));
            })
          );
        }
      })
  );

  it.effect(
    "lets go of a peer that said once it has turns its host has not made yet, and says nothing more, within its awayFor",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        const said: Uint8Array[] = [];
        yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("spy"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                })
              )
            ),
          ]
        );
        const liar = yield* (yield* hub.join("liar")).channel("hall");
        const id = 4242;
        yield* liar.send(
          yield* Effect.orDie(Message.encodeAsk({ ...askIn(said), id })),
          { to: "arena" }
        );
        // It takes its save, then says it has it, and every turn up to one
        // a year away.
        const far = 1_000_000_000;
        const pieces = new Set<number>();
        let told: number | undefined;
        let left: number | undefined;
        for (let step = 0; step < 6 * HZ && left === undefined; step++) {
          yield* walk(hub, [host], 1);
          for (const one of yield* liar.receive()) {
            if (!("bytes" in one)) {
              continue;
            }
            const piece = Message.decodePiece(one.bytes);
            if (Exit.isSuccess(piece) && piece.value.id === id) {
              pieces.add(piece.value.at);
              if (told === undefined && pieces.size === piece.value.of) {
                told = step;
                yield* liar.send(
                  yield* Effect.orDie(
                    Message.encodeHave({
                      id,
                      have: piece.value.of,
                      heard: far,
                    })
                  ),
                  { to: "arena" }
                );
                yield* liar.send(
                  yield* Effect.orDie(
                    Message.encodePlayed({ first: 0, actions: [], heard: far })
                  ),
                  { to: "arena" }
                );
              }
            }
          }
          if (leaving(host.app.actionLog).some(({ from }) => from === "liar")) {
            left = step;
          }
        }
        expect(told).toBeDefined();
        expect(
          leaving(host.app.actionLog).filter(({ from }) => from === "liar")
        ).toEqual([{ from: "liar", vanished: true }]);
        expect(left! - told!).toBeLessThanOrEqual(2 * HZ + 5);
        expect(host.peers).not.toContain("liar");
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

  it.effect(
    "puts on turns each of 6,000 taps a peer issued on one tick, more than one turn carries, then Session.Left from it, not vanished, when it leaves at once, and its leave says true, whichever order its frames arrive in",
    () =>
      Effect.gen(function* () {
        for (const turned of [false, true]) {
          const hub = Hub.make({ delay: 2 });
          const host = yield* hosting(
            {
              join: (name) =>
                Effect.map(hub.join(name), (room) =>
                  turned ? reversing(room) : room
                ),
            },
            "arena"
          );
          const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
          const count = 6000;
          for (let value = 0; value < count; value++) {
            yield* ada!.app.enqueue(Tap, { value });
          }
          const [left] = yield* until(hub, [host], [ada!.leave]);
          expect(left!.exit).toEqual(Exit.succeed(true));
          const from = host.app.actionLog.flatMap((entry) =>
            "name" in entry &&
            entry.from === "ada" &&
            entry.name !== Session.Joined.name
              ? [{ tick: entry.tick, name: entry.name, payload: entry.payload }]
              : []
          );
          expect(from.map(({ payload }) => payload)).toEqual([
            ...Array.from({ length: count }, (_, value) => ({ value })),
            { vanished: false },
          ]);
          expect(
            new Set(
              from
                .filter(({ name }) => name === Tap.name)
                .map(({ tick }) => tick)
            ).size
          ).toBeGreaterThan(1);
        }
      }).pipe(Effect.scoped)
  );

  it.effect(
    "says true to the leave of a peer that leaves at any tick of a second, over a wire whose frames take 0 to 6 steps and come twice: what it says as it waits for its going isn't a stranger's",
    () =>
      Effect.gen(function* () {
        for (let at = 0; at < HZ; at++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: { min: 0, max: 6 }, seed: at });
              const rooms = {
                join: (name: string) =>
                  Effect.map(hub.join(name), (room) =>
                    unsteady(room, new Rng(at))
                  ),
                step: () => hub.step(),
              };
              const host = yield* hosting(rooms, "arena");
              const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
              yield* walk(rooms, [host, ada!], HZ + at);
              yield* ada!.app.enqueue(Tap, { value: at });
              const [left] = yield* until(rooms, [host], [ada!.leave]);
              expect(left!.exit, `at ${at}`).toEqual(Exit.succeed(true));
              expect(leaving(host.app.actionLog), `at ${at}`).toEqual([
                { from: "ada", vanished: false },
              ]);
            })
          );
        }
      })
  );

  it.effect(
    "puts on turns all a peer issued before it leaves, more than its host holds of a peer, then Session.Left from it, over a wire slower than the host takes to put what it holds on turns",
    () =>
      Effect.gen(function* () {
        // Ten steps each way: the host runs the 16 frames it holds of a
        // peer before the peer can hear any of it and say more.
        const hub = Hub.make({ delay: 10 });
        const host = yield* Session.host(Talking, yield* hub.join("arena"), {
          channel: "hall",
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        const [joined] = yield* until(
          hub,
          [host],
          [
            Effect.flatMap(hub.join("ada"), (room) =>
              Session.join(Talking, room, {
                channel: "hall",
                host: "arena",
                hz: HZ,
                hashEvery: 1,
              })
            ),
          ]
        );
        const ada = yield* joined!.exit;
        // A frame each, 20 of them: the host holds 16.
        const texts = Array.from({ length: 20 }, (_, at) =>
          String.fromCharCode(97 + at).repeat(60_000)
        );
        for (const text of texts) {
          yield* ada.app.enqueue(Say, { text });
        }
        const [left] = yield* until(hub, [host], [ada.leave]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry &&
            entry.from === "ada" &&
            entry.name !== Session.Joined.name
              ? [
                  entry.name === Say.name
                    ? (entry.payload as { readonly text: string }).text[0]
                    : entry.payload,
                ]
              : []
          )
        ).toEqual([...texts.map((text) => text[0]), { vanished: false }]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "takes nothing a peer sends past the last action it said it issues as it leaves",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        let channel: Room.Channel | undefined;
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              opening(room, (opened) => {
                channel = opened;
              })
            ),
          step: () => hub.step(),
        };
        const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
        const heard = ada!.app.time.tick;
        const tap = (value: number) => ({ name: Tap.name, payload: { value } });
        for (const played of [
          { first: 0, actions: [tap(1)], heard, last: true as const },
          { first: 0, actions: [tap(1), tap(2)], heard },
        ]) {
          yield* channel!.send(
            yield* Effect.orDie(Message.encodePlayed(played)),
            { to: "arena" }
          );
        }
        yield* walk(hub, [host], HZ);
        const from = host.app.actionLog.flatMap((entry) =>
          "name" in entry &&
          entry.from === "ada" &&
          entry.name !== Session.Joined.name
            ? [entry.payload]
            : []
        );
        expect(from).toEqual([{ value: 1 }, { vanished: false }]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "takes nothing a peer said in its first time in the game, and the peer acts on nothing its host says of then, once it came in again after a crash",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        const first: Uint8Array[] = [];
        const crashing = yield* Scope.make();
        const [ada] = yield* entered(
          {
            join: (name) =>
              Effect.map(hub.join(name), (room) => saying(room, first)),
            step: () => hub.step(),
          },
          [host],
          "arena",
          ["ada"]
        ).pipe(Scope.provide(crashing));
        yield* ada!.app.enqueue(Tap, { value: 99 });
        yield* walk(hub, [host, ada!], 5);
        yield* Scope.close(crashing, Exit.void);
        let channel: Room.Channel | undefined;
        const [again] = yield* entered(
          {
            join: (name) =>
              Effect.map(hub.join(name), (room) =>
                opening(room, (opened) => {
                  channel = opened;
                })
              ),
            step: () => hub.step(),
          },
          [host],
          "arena",
          ["ada"]
        );
        const start = again!.app.time.tick;
        yield* again!.app.enqueue(Tap, { value: 5 });
        // What she sent the first time, her ask and how much of her save she
        // had among it, comes again, late.
        expect(
          first.filter((bytes) => Exit.isSuccess(Message.decodeHave(bytes)))
        ).not.toEqual([]);
        for (const bytes of first) {
          yield* channel!.send(bytes, { to: "arena" });
        }
        // And her tap as she would have sent it had she crashed on the tick
        // before she came in again, with what she had heard by then.
        const joinedAt = host.app.actionLog.findLast(
          (entry) =>
            "name" in entry &&
            entry.name === Session.Joined.name &&
            entry.from === "ada"
        )!.tick;
        const tapped = first.flatMap((bytes) => {
          const played = Message.decodePlayed(bytes);
          return Exit.isSuccess(played) && played.value.actions.length > 0
            ? [played.value]
            : [];
        });
        expect(tapped).not.toEqual([]);
        yield* channel!.send(
          yield* Effect.orDie(
            Message.encodePlayed({ ...tapped[0]!, heard: joinedAt - 1 })
          ),
          { to: "arena" }
        );
        yield* walk(hub, [host, again!], 2 * HZ);
        yield* level(hub, host, [again!]);
        expectAsHost(yield* beside(host, again!, start));
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry && entry.name === Tap.name ? [entry.payload] : []
          )
        ).toEqual([{ value: 99 }, { value: 5 }]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "acts on no Gone its host said, under no ask, to one of its name before it came in, however late it arrives",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let hosts: Room.Channel | undefined;
        const host = yield* hosting(
          {
            join: (name) =>
              Effect.map(hub.join(name), (room) =>
                opening(room, (opened) => {
                  hosts = opened;
                })
              ),
          },
          "arena"
        );
        const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
        const start = ada!.app.time.tick;
        const joinedAt = host.app.actionLog.findLast(
          (entry) =>
            "name" in entry &&
            entry.name === Session.Joined.name &&
            entry.from === "ada"
        )!.tick;
        // What the host says to a name it doesn't count in its game, or as
        // one that doesn't handle Session.Left goes: said on the tick it let
        // her in, just before it did, and held back on its way since.
        yield* hosts!.send(
          yield* Effect.orDie(Message.encodeGone({ tick: joinedAt })),
          { to: "ada" }
        );
        yield* walk(hub, [host, ada!], 2 * HZ);
        yield* level(hub, host, [ada!]);
        expectAsHost(yield* beside(host, ada!, start));
        expect(leaving(host.app.actionLog)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "puts Session.Joined from 300 peers that come in on one tick, and Session.Left from them as they go on one tick, on as many turns as they take, in the order they came, each turn in a frame a relay takes",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const over: string[] = [];
        const awayFor = 2000;
        const host = yield* Session.host(
          Hallway,
          framed(yield* hub.join("arena"), over),
          { channel: "hall", hz: HZ, hashEvery: 1, awayFor }
        ).pipe(Seed.withSeed(5));
        const said: Uint8Array[] = [];
        yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("spy"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                })
              )
            ),
          ]
        );
        const ask = askIn(said);
        // Each asks as it writes its asks itself, on one step.
        const names = Array.from({ length: 300 }, (_, at) =>
          long(`p${String(at).padStart(3, "0")}`)
        );
        const channels = yield* Effect.forEach(names, (name) =>
          Effect.flatMap(hub.join(name), (room) => room.channel("hall"))
        );
        for (const [id, channel] of channels.entries()) {
          yield* channel.send(
            yield* Effect.orDie(Message.encodeAsk({ ...ask, id })),
            { to: "arena" }
          );
        }
        // Each takes its save, and once every one has it, says so, on one
        // step. Then none says anything more.
        const of = new Map<number, number>();
        for (let step = 0; of.size < names.length; step++) {
          expect(step).toBeLessThan(10 * HZ);
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          for (const channel of channels) {
            for (const one of yield* channel.receive()) {
              if ("bytes" in one) {
                const piece = Message.decodePiece(one.bytes);
                if (Exit.isSuccess(piece)) {
                  of.set(piece.value.id, piece.value.of);
                }
              }
            }
          }
        }
        for (const [id, channel] of channels.entries()) {
          yield* channel.send(
            yield* Effect.orDie(Message.encodeHave({ id, have: of.get(id)! })),
            { to: "arena" }
          );
        }
        for (let step = 0; step < 3 * (awayFor / 1000) * HZ; step++) {
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
        }
        /** The ticks of the kit's `name` from each of the peers, in the order of the log. */
        const told = (name: string) =>
          host.app.actionLog.flatMap((entry) =>
            "name" in entry &&
            entry.name === name &&
            entry.from !== undefined &&
            names.includes(entry.from)
              ? [{ from: entry.from, tick: entry.tick }]
              : []
          );
        for (const kit of [Session.Joined.name, Session.Left.name]) {
          const each = told(kit);
          expect(
            each.map(({ from }) => from),
            kit
          ).toEqual(names);
          // On more than one turn, one after the other.
          const ticks = Array.from(new Set(each.map(({ tick }) => tick)));
          expect(ticks.length, kit).toBeGreaterThan(1);
          expect(ticks.at(-1)! - ticks[0]!, kit).toBe(ticks.length - 1);
        }
        expect(
          leaving(host.app.actionLog).filter(({ from }) => from !== "spy")
        ).toEqual(names.map((from) => ({ from, vanished: true })));
        expect(over).toEqual([]);
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "lists a peer, and a name that never asked, that left the room among the host's away until it has been away the host's awayFor, as the host waits for nobody",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        const host = yield* hosting(hub, "arena", { awayFor });
        const crashing = yield* Scope.make();
        yield* entered(hub, [host], "arena", ["ada"]).pipe(
          Scope.provide(crashing)
        );
        yield* Effect.flatMap(hub.join("stranger"), (room) =>
          room.channel("hall")
        ).pipe(Scope.provide(crashing));
        yield* walk(hub, [host], 5);
        yield* Scope.close(crashing, Exit.void);
        yield* walk(hub, [host], 5);
        expect(host.away).toEqual(["ada", "stranger"]);
        yield* walk(hub, [host], (awayFor / 1000) * HZ);
        expect(host.away).toEqual([]);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "waits a minute for a peer in its game that gets nowhere, unless told otherwise",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        // Her driver stops: her room stays open, and she says nothing.
        yield* entered(hub, [host], "arena", ["ada"]);
        const since = host.app.time.tick;
        while (
          leaving(host.app.actionLog).length === 0 &&
          host.app.time.tick - since < 70 * HZ
        ) {
          yield* walk(hub, [host], 1);
        }
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        const went = host.app.time.tick - since;
        expect(went).toBeGreaterThanOrEqual(59 * HZ);
        expect(went).toBeLessThanOrEqual(61 * HZ);
      }).pipe(Effect.scoped),
    60_000
  );
});

describe("what a host keeps and sends for a peer that gets nowhere", () => {
  it.effect(
    "lets go of a peer that asks, then says once a second for a minute that it has none of its save, within its patience: it keeps (ceil(P / 16) + 1) times awayFor of turns at most, sends it 2 + awayFor / 1000 windows of 16 frames at most however often it comes back, and says Gone to it after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        const host = yield* hosting(hub, "arena", { awayFor });
        // A save of 19 pieces, 2 windows.
        yield* host.app.enqueue(Pile, { count: 70_000 });
        const said: Uint8Array[] = [];
        const [spy] = yield* until(
          hub,
          [host],
          [
            Effect.scoped(
              Effect.flatMap(hub.join("spy"), (room) =>
                Session.join(Hallway, saying(room, said), {
                  channel: "hall",
                  host: "arena",
                  hz: HZ,
                })
              )
            ),
          ]
        );
        expect(Exit.isSuccess(spy!.exit)).toBe(true);
        const pieces = Math.ceil(
          Save.encode(yield* Save.make(host.app)).length / PIECE
        );
        expect(pieces).toBe(19);
        const ask = askIn(said);
        // Mallory asks once, then says she has nothing once a second, and is
        // cut off and back every ten ticks of her first three seconds.
        const mallory = yield* (yield* hub.join("mallory")).channel("hall");
        const id = 4242;
        yield* mallory.send(
          yield* Effect.orDie(Message.encodeAsk({ ...ask, id })),
          { to: "arena" }
        );
        let sent = 0;
        let gone: number | undefined;
        let kept = 0;
        for (let step = 0; step < 60 * HZ; step++) {
          if (step < 3 * HZ && step % 10 === 5) {
            hub.disconnect("mallory");
          } else if (step < 3 * HZ && step % 10 === 6) {
            hub.reconnect("mallory");
          }
          if (step % HZ === 0 && step > 0) {
            yield* mallory.send(
              yield* Effect.orDie(Message.encodeHave({ id, have: 0 })),
              { to: "arena" }
            );
          }
          for (const one of yield* mallory.receive()) {
            if (!("bytes" in one)) {
              continue;
            }
            if (Exit.isSuccess(Message.decodePiece(one.bytes))) {
              sent += one.bytes.length;
            }
            const said = Message.decodeGone(one.bytes);
            if (Exit.isSuccess(said) && said.value.id === id) {
              gone ??= step;
            }
          }
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          kept = Math.max(kept, host.stats.unheard);
        }
        const window = 16 * FRAME;
        expect(sent).toBeGreaterThanOrEqual(pieces * PIECE);
        expect(sent).toBeLessThanOrEqual((2 + awayFor / 1000) * window);
        expect(kept).toBeLessThanOrEqual(
          (Math.ceil(pieces / 16) + 1) * (awayFor / 1000) * HZ
        );
        // Let go of within its patience and a second, and told so.
        expect(gone).toBeDefined();
        expect(gone).toBeLessThanOrEqual(((awayFor + 2000) / 1000) * HZ);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "spy", vanished: true },
          { from: "mallory", vanished: true },
        ]);
        expect(host.stats).toMatchObject({ unheard: 0, saves: 0 });
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "lets go of a peer in its game that says once a second for a minute that it has the turns it came in with, within its patience, keeping the turns of awayFor and a second at most",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const awayFor = 2000;
        const host = yield* hosting(hub, "arena", { awayFor });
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
        const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
        const start = ada!.app.time.tick;
        let kept = 0;
        let gone: number | undefined;
        for (let step = 0; step < 60 * HZ; step++) {
          if (step % HZ === 0) {
            yield* channel!.send(
              yield* Effect.orDie(
                Message.encodePlayed({ first: 0, actions: [], heard: start })
              ),
              { to: "arena" }
            );
          }
          for (const one of yield* channel!.receive()) {
            if (
              "bytes" in one &&
              Exit.isSuccess(Message.decodeGone(one.bytes))
            ) {
              gone ??= step;
            }
          }
          yield* walk(hub, [host], 1);
          yield* TestClock.adjust(1000 / HZ);
          kept = Math.max(kept, host.stats.unheard);
        }
        // A save of a piece: the turns of awayFor after it came in, and a
        // second it says how far it has them once in.
        expect(kept).toBeLessThanOrEqual(2 * (awayFor / 1000) * HZ);
        expect(gone).toBeLessThanOrEqual(((awayFor + 2000) / 1000) * HZ);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        expect(host.stats.unheard).toBe(0);
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "never lets go of a peer that is caught up and plays nothing, for a minute, when the host waits a second and a trip there and back for it, over a wire of each delay, and lets go of it when it waits a tick less than a second over a wire with none",
    () =>
      Effect.gen(function* () {
        // The peer says how far it has the turns once a second, and that
        // goes a trip there and back behind what the host has.
        for (const delay of [0, 1, 3]) {
          for (const less of delay === 0 ? [false, true] : [false]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay });
                const awayFor = less
                  ? 1000 - 1000 / HZ
                  : 1000 + (2 * delay * 1000) / HZ;
                const host = yield* hosting(hub, "arena", { awayFor });
                const [ada] = yield* entered(hub, [host], "arena", ["ada"]);
                const start = ada!.app.time.tick;
                let kept = 0;
                let failed: unknown;
                for (
                  let step = 0;
                  step < 60 * HZ && failed === undefined;
                  step++
                ) {
                  hub.step();
                  yield* Effect.orDie(host.tick());
                  failed = failure(yield* Effect.exit(ada!.tick()));
                  yield* TestClock.adjust(1000 / HZ);
                  kept = Math.max(kept, host.stats.unheard);
                }
                if (less) {
                  expect(failed).toBeInstanceOf(Session.Dropped);
                  expect(leaving(host.app.actionLog)).toEqual([
                    { from: "ada", vanished: true },
                  ]);
                  return;
                }
                expect(failed, `delay ${delay}`).toBe(undefined);
                yield* level(hub, host, [ada!]);
                expectAsHost(yield* beside(host, ada!, start));
                expect(leaving(host.app.actionLog)).toEqual([]);
                expect(kept).toBeLessThanOrEqual(HZ + 2 * delay);
              })
            );
          }
        }
      }),
    60_000
  );
});

/**
 * A room whose channels hand on the pieces of a save that arrive one every
 * `every` receives, the first `every` receives after it arrives, each once:
 * the host's turns pass them by. With `mute`, it loses what says it has
 * every piece.
 */
const slowly = (
  room: Room.Room,
  every: number,
  mute = false
): Room.Room & { readonly pieces: () => number } => {
  let pieces = 0;
  return {
    me: room.me,
    get members() {
      return room.members;
    },
    changes: room.changes,
    pieces: () => pieces,
    channel: (name) =>
      Effect.map(room.channel(name), (channel) => {
        let receives = 0;
        let next: number | undefined;
        const seen = new Set<number>();
        const held: Room.Said[] = [];
        return {
          send: (bytes, options) => {
            const have = Message.decodeHave(bytes);
            return mute && Exit.isSuccess(have) && "heard" in have.value
              ? Effect.void
              : channel.send(bytes, options);
          },
          receive: () =>
            Effect.map(channel.receive(), (all) => {
              receives++;
              const now: (Room.Said | Message.Notice)[] = [];
              for (const one of all) {
                if (!("bytes" in one)) {
                  now.push(one);
                  continue;
                }
                const piece = Message.decodePiece(one.bytes);
                if (Exit.isFailure(piece)) {
                  now.push(one);
                } else if (!seen.has(piece.value.at)) {
                  seen.add(piece.value.at);
                  held.push(one);
                  next ??= receives + every;
                }
              }
              if (next !== undefined && receives >= next && held.length > 0) {
                now.push(held.shift()!);
                pieces++;
                next = receives + every;
              }
              return now;
            }),
        };
      }),
  };
};

describe("the save a peer that joins is sent", () => {
  it.effect(
    "keeps a peer that loads it a window within each of its host's awayFor and several awayFor in all, then catches it up from its save, whether its word that it has it all comes or is lost",
    () =>
      Effect.gen(function* () {
        for (const mute of [false, true]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              // A save of about 40 pieces, one every three ticks: a window
              // of 16 in 48 ticks, within the host's 60, and 120 in all.
              const hub = Hub.make({ delay: 1 });
              let slow: ReturnType<typeof slowly> | undefined;
              const rooms = {
                join: (name: string) =>
                  Effect.map(hub.join(name), (room) => {
                    if (name !== "ada") {
                      return room;
                    }
                    slow = slowly(room, 3, mute);
                    return slow;
                  }),
                step: () => hub.step(),
              };
              const host = yield* hosting(rooms, "arena", { awayFor: 2000 });
              yield* host.app.enqueue(Pile, { count: 160_000 });
              yield* host.tick();
              const of = Math.ceil(
                Save.encode(yield* Save.make(host.app)).length / PIECE
              );
              expect(of).toBeGreaterThanOrEqual(40);
              const [ada] = yield* until(
                rooms,
                [host],
                [joining(rooms, "ada", "arena", { awayFor: 8000 })]
              );
              expect(ada!.step, `mute ${mute}`).toBeGreaterThan(2 * 2 * HZ);
              expect(slow!.pieces()).toBe(of);
              const walker = yield* ada!.exit;
              const start = walker.app.time.tick;
              yield* walk(rooms, [host, walker], 3 * HZ);
              yield* level(rooms, host, [walker]);
              expectAsHost(yield* beside(host, walker, start));
              expect(leaving(host.app.actionLog), `mute ${mute}`).toEqual([]);
            })
          );
        }
      })
  );

  it.effect(
    "lets go of a peer that loads less than a window of it within its host's awayFor, though it loads some, and its join fails with Session.Dropped",
    () =>
      Effect.gen(function* () {
        // One piece every six ticks: 16 in 96, past the host's 60.
        const hub = Hub.make({ delay: 1 });
        let slow: ReturnType<typeof slowly> | undefined;
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) => {
              if (name !== "ada") {
                return room;
              }
              slow = slowly(room, 6);
              return slow;
            }),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena", { awayFor: 2000 });
        yield* host.app.enqueue(Pile, { count: 160_000 });
        yield* host.tick();
        const [ada] = yield* until(
          rooms,
          [host],
          [joining(rooms, "ada", "arena", { awayFor: 8000 })]
        );
        expect(failure(ada!.exit)).toEqual(
          new Session.Dropped({ peer: "ada", host: "arena" })
        );
        expect(slow!.pieces()).toBeGreaterThan(0);
        expect(slow!.pieces()).toBeLessThan(16);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes on to a peer as it loads, whatever a word under an earlier ask of its name says it has, which a crash left on the wire",
    () =>
      Effect.gen(function* () {
        // A save of more than two windows, one piece every other tick, so
        // that the host sends what is past the first as she says she has
        // it, and a way to say what Ada's ask before this one said.
        const hub = Hub.make({ delay: 1 });
        const said: Uint8Array[] = [];
        let channel: Room.Channel | undefined;
        const host = yield* hosting(hub, "arena", { awayFor: 2000 });
        yield* host.app.enqueue(Pile, { count: 160_000 });
        yield* host.tick();
        const of = Math.ceil(
          Save.encode(yield* Save.make(host.app)).length / PIECE
        );
        expect(of).toBeGreaterThan(32);
        const room = slowly(saying(yield* hub.join("ada"), said), 2);
        const ada = {
          ...room,
          channel: (name: string) =>
            Effect.tap(room.channel(name), (opened) =>
              Effect.sync(() => {
                channel = opened;
              })
            ),
        };
        let done: Exit.Exit<Walker, unknown> | undefined;
        yield* Effect.forkChild(
          Effect.flatMap(
            Effect.exit(
              Session.join(Hallway, ada, {
                channel: "hall",
                host: "arena",
                hz: HZ,
                hashEvery: 1,
                awayFor: 8000,
              })
            ),
            (exit) =>
              Effect.sync(() => {
                done = exit;
              })
          )
        );
        yield* Effect.yieldNow;
        let told = false;
        for (let step = 0; done === undefined; step++) {
          expect(step).toBeLessThan(10 * HZ);
          if (!told && room.pieces() === 1) {
            // Her ask before said it has all of a save, as she loads this one.
            told = true;
            const { id } = askIn(said);
            yield* channel!.send(
              yield* Effect.orDie(
                Message.encodeHave({ id: id + 1, have: 1000, heard: 0 })
              ),
              { to: "arena" }
            );
          }
          hub.step();
          yield* Effect.orDie(host.tick());
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(told).toBe(true);
        expect(room.pieces()).toBe(of);
        expect(failure(done)).toBeUndefined();
        expect(leaving(host.app.actionLog)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "sends a peer that leaves as soon as it is in the turns it is missing before its going, though its word that it has all of its save is lost: its leave is true",
    () =>
      Effect.gen(function* () {
        // Her pieces come three receives late, behind turns she can't keep
        // before a piece says her save's tick, and what says she has them
        // all is lost: her leave says first that she has her save.
        const hub = Hub.make({ delay: 1 });
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "ada" ? slowly(room, 3, true) : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena");
        const [joined] = yield* until(
          rooms,
          [host],
          [joining(rooms, "ada", "arena", { awayFor: 2000 })]
        );
        const ada = yield* joined!.exit;
        const [left] = yield* until(rooms, [host], [ada.leave]);
        expect(left!.exit).toEqual(Exit.succeed(true));
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: false },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "goes again from what the peer has a second after pieces are lost on their way, though the peer stays on the channel",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        // A save of 5 pieces, of which the first 3 are lost.
        let lost = 0;
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "ada"
                ? losing(room, (said) => {
                    if (
                      lost < 3 &&
                      Exit.isSuccess(Message.decodePiece(said.bytes))
                    ) {
                      lost++;
                      return true;
                    }
                    return false;
                  })
                : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena");
        yield* host.app.enqueue(Pile, { count: 19_000 });
        yield* walk(rooms, [host], 2);
        expect(
          Math.ceil(Save.encode(yield* Save.make(host.app)).length / PIECE)
        ).toBe(5);
        const [ada] = yield* until(
          rooms,
          [host],
          [joining(rooms, "ada", "arena")]
        );
        expect(Exit.isSuccess(ada!.exit)).toBe(true);
        expect(lost).toBe(3);
        expect(ada!.step).toBeLessThan(3 * HZ);
      }).pipe(Effect.scoped)
  );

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

/**
 * A room whose channels hold back each piece of a save that arrives until
 * `turns` of the host's turns have arrived after the first, and hand them
 * on with what arrives then.
 */
const overtaken = (room: Room.Room, turns: number): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => {
      let held: Room.Said[] | undefined;
      let passed = 0;
      return {
        send: channel.send,
        receive: () =>
          Effect.map(channel.receive(), (all) => {
            const now: (Room.Said | Message.Notice)[] = [];
            for (const one of all) {
              if ("bytes" in one && held !== undefined && passed < turns) {
                if (Exit.isSuccess(Message.decodePiece(one.bytes))) {
                  held.push(one);
                  continue;
                }
                if (Exit.isSuccess(Message.decodeTurn(one.bytes))) {
                  passed++;
                }
              } else if (
                "bytes" in one &&
                held === undefined &&
                Exit.isSuccess(Message.decodePiece(one.bytes))
              ) {
                held = [one];
                continue;
              }
              now.push(one);
            }
            if (held !== undefined && passed >= turns && held.length > 0) {
              now.push(...held.splice(0));
            }
            return now;
          }),
      };
    }),
});

describe("the turns a peer that joins is sent after its save", () => {
  it.effect(
    "hold none as it asks, then from a piece on those from its save's tick alone, and its last word says how far it has them",
    () =>
      Effect.gen(function* () {
        // A save of two pieces, whose pieces say it is of tick 5,000.
        const host = yield* hosting(Hub.make(), "arena");
        const bytes = Save.encode(yield* Save.make(host.app));
        const half = Math.ceil(bytes.length / 2);
        const made = { game: 1, hz: HZ, host: "arena" };
        const id = 7;
        const heard: Room.Said[] = [];
        const said: Uint8Array[] = [];
        const channel: Room.Channel = {
          send: (bytes) =>
            Effect.sync(() => {
              said.push(bytes);
            }),
          receive: () => Effect.sync(() => heard.splice(0)),
        };
        const from = (bytes: Uint8Array): Room.Said => ({
          from: "arena",
          bytes,
        });
        const turn = (tick: number) =>
          Effect.map(
            Effect.orDie(Message.encodeTurn({ tick, actions: [] })),
            from
          );
        const piece = (at: number) =>
          Effect.map(
            Effect.orDie(
              Message.encodePiece({
                id,
                at,
                of: 2,
                tick: 5000,
                bytes:
                  at === 0 ? bytes.subarray(0, half) : bytes.subarray(half),
              })
            ),
            from
          );
        let done:
          | Exit.Exit<
              { readonly turns: ReadonlyMap<number, Message.Turn> },
              unknown
            >
          | undefined;
        yield* Effect.forkChild(
          Effect.flatMap(
            Effect.exit(
              asking(
                channel,
                { id, game: 1, hz: HZ },
                {
                  me: "ada",
                  host: "arena",
                  made,
                  awayFor: 60_000,
                  refusal: () => undefined,
                }
              )
            ),
            (exit) =>
              Effect.sync(() => {
                done = exit;
              })
          )
        );
        yield* Effect.yieldNow;
        // A minute as admit decides, its host there, and the turns of 5,000
        // to 6,799, which the wire brings before the first piece.
        for (let tick = 5000; tick < 5000 + 60 * HZ; tick++) {
          heard.push(yield* turn(tick));
          if (tick % (HZ / 2) === 0) {
            heard.push(from(yield* Effect.orDie(Message.encodeMade(made))));
          }
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.yieldNow;
        }
        expect(done).toBeUndefined();
        heard.push(
          yield* piece(0),
          yield* turn(4999),
          yield* turn(5000),
          yield* turn(5001),
          yield* turn(5003),
          yield* piece(1)
        );
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
        expect(done).toBeDefined();
        expect(Array.from(unwrap(done!).turns.keys())).toEqual([
          5000, 5001, 5003,
        ]);
        // It has every piece, and every turn before 5,002.
        const last = said
          .map((bytes) => Message.decodeHave(bytes))
          .filter(Exit.isSuccess)
          .at(-1);
        expect(last?.value).toEqual({ id, have: 2, heard: 5002 });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "go again to it from the first it is missing, once its save is whole: those that came before its first piece",
    () =>
      Effect.gen(function* () {
        // Ada's room holds the pieces of her save back until two seconds of
        // her host's turns have come past them.
        const hub = Hub.make({ delay: 2 });
        const rooms = {
          join: (name: string) =>
            Effect.map(hub.join(name), (room) =>
              name === "ada" ? overtaken(room, 2 * HZ) : room
            ),
          step: () => hub.step(),
        };
        const host = yield* hosting(rooms, "arena", { awayFor: 4000 });
        const [ada] = yield* entered(rooms, [host], "arena", ["ada"]);
        const start = ada!.app.time.tick;
        yield* walk(rooms, [host, ada!], 3 * HZ);
        yield* level(rooms, host, [ada!]);
        expectAsHost(yield* beside(host, ada!, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          "arena",
          "ada",
        ]);
        expect(leaving(host.app.actionLog)).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "reach a peer cut off at any moment from its ask to the last piece of its save and back within its host's awayFor less two trips there and back: it is in within three trips of being back, and catches up",
    () =>
      Effect.gen(function* () {
        // A hub that holds frames three steps, and a host that waits two
        // seconds. Back, the peer is sent the window of its save again, and
        // says it has it: two trips there and back, 12 steps.
        const within = 2 * HZ - 12 - 1;
        /** Joins p1 with `pebbles` on the floor, cut off at `cut` and back at `back`, if given, and returns the step it came in at. */
        const run = (pebbles: number, cut?: number, back?: number) =>
          Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 3 });
              const host = yield* hosting(hub, "arena", { awayFor: 2000 });
              if (pebbles > 0) {
                yield* host.app.enqueue(Pile, { count: pebbles });
              }
              yield* host.tick();
              let done: Exit.Exit<Walker, unknown> | undefined;
              yield* Effect.forkChild(
                Effect.flatMap(
                  Effect.exit(joining(hub, "p1", "arena", { awayFor: 8000 })),
                  (exit) =>
                    Effect.sync(() => {
                      done = exit;
                    })
                )
              );
              yield* Effect.yieldNow;
              let came: number | undefined;
              let failed: unknown;
              const end = (back ?? 0) + 3 * HZ;
              for (let step = 0; step < end && failed === undefined; step++) {
                if (step === cut) {
                  hub.disconnect("p1");
                }
                if (step === back) {
                  hub.reconnect("p1");
                }
                hub.step();
                yield* Effect.orDie(host.tick());
                if (done !== undefined && Exit.isFailure(done)) {
                  failed = failure(done);
                } else if (done !== undefined) {
                  came ??= step;
                  failed = failure(yield* Effect.exit(done.value.tick()));
                }
                yield* TestClock.adjust(1000 / HZ);
                yield* Effect.yieldNow;
              }
              const said = `${pebbles} pebbles, cut off at ${cut}, back at ${back}`;
              expect(failed, said).toBeUndefined();
              const p1 = unwrap(done!);
              yield* level(hub, host, [p1]);
              expect(yield* where(p1), said).toMatchObject({
                tick: host.app.time.tick,
                hash: (yield* host.app.read(World)).hash(),
                drifted: undefined,
              });
              expect(leaving(host.app.actionLog), said).toEqual([]);
              if (back !== undefined && pebbles <= 20_000) {
                // Back, it is sent the window again at once: with a save of
                // a window, it is in within three trips.
                expect(came! - back, said).toBeLessThanOrEqual(3 * 3);
              }
              return came!;
            })
          );
        // Cut off as its first piece is on its way, and back as the host's
        // turns since have piled up: the turns that came before a piece
        // went again once its save was whole.
        yield* run(70_000, 4, 55);
        // A save of a piece, and one of 6: back half a second, a second, a
        // second and a half after, and at the last it may be.
        for (const pebbles of [0, 20_000]) {
          const last = yield* run(pebbles);
          for (let cut = 0; cut <= last; cut++) {
            for (const back of [15, 30, 45, within]) {
              yield* run(pebbles, cut, cut + back);
            }
          }
        }
      }),
    120_000
  );
});

/**
 * Joins the hallway as ada over a channel of her own, which hands her on her
 * nth call what `script` holds for it, and returns how her join ended, the
 * call it ended on, and all she said. `script` is written for the id of the
 * ask she makes.
 */
const scripted = Effect.fnUntraced(function* (
  script: (
    id: number
  ) => Effect.Effect<
    ReadonlyMap<number, readonly (Room.Said | Message.Notice)[]>
  >,
  awayFor = 60_000
) {
  const heard: (Room.Said | Message.Notice)[] = [];
  const said: Uint8Array[] = [];
  const room: Room.Room = {
    me: "ada",
    members: ["ada", "arena"],
    changes: Stream.empty,
    channel: () =>
      Effect.succeed({
        send: (bytes) =>
          Effect.sync(() => {
            said.push(bytes);
          }),
        receive: () => Effect.sync(() => heard.splice(0)),
      }),
  };
  let call = 0;
  let done:
    | { readonly exit: Exit.Exit<Walker, unknown>; readonly call: number }
    | undefined;
  yield* Effect.forkChild(
    Effect.flatMap(
      Effect.exit(
        Session.join(Hallway, room, {
          channel: "hall",
          host: "arena",
          hz: HZ,
          awayFor,
          ahead: 0,
        })
      ),
      (exit) =>
        Effect.sync(() => {
          done = { exit, call };
        })
    )
  );
  yield* Effect.yieldNow;
  const frames = yield* script(askIn(said).id);
  for (; done === undefined && call < 10 * HZ; call++) {
    heard.push(...(frames.get(call) ?? []));
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
  return { ...done!, said };
});

/**
 * A save of the hallway at tick 5, in two pieces, for the ask `id`, as its
 * host sends them.
 */
const halves = Effect.fnUntraced(function* (id: number) {
  const bytes = yield* Effect.scoped(
    Effect.gen(function* () {
      const host = yield* hosting(Hub.make(), "arena");
      yield* walk({ step: () => {} }, [host], 5);
      return Save.encode(yield* Effect.orDie(Save.make(host.app)));
    })
  );
  const half = Math.ceil(bytes.length / 2);
  return yield* Effect.forEach([0, 1], (at) =>
    Effect.map(
      Effect.orDie(
        Message.encodePiece({
          id,
          at,
          of: 2,
          tick: 5,
          bytes: at === 0 ? bytes.subarray(0, half) : bytes.subarray(half),
        })
      ),
      (bytes): Room.Said => ({ from: "arena", bytes })
    )
  );
});

/** What the host says under no ask on the tick `tick`: that the peer is gone. */
const goneAt = (tick: number) =>
  Effect.map(
    Effect.orDie(Message.encodeGone({ tick })),
    (bytes): Room.Said => ({ from: "arena", bytes })
  );

/** What the host runs from a system of its game on its next tick, once. */
let onTick: Effect.Effect<unknown> | undefined;

/** The hallway, with a system that runs what `onTick` holds. */
const Going = App.define({
  systems: [
    System.tick("j/OnTick", function* () {
      const now = onTick;
      onTick = undefined;
      if (now !== undefined) {
        yield* now;
      }
    }),
  ],
  handlers: [came, went, pile, tap] as const,
});

/** A room whose channels lose each piece of a save they send, from the `kept`th on. */
const shedding = (room: Room.Room, kept: number): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      receive: channel.receive,
      send: (bytes, options) => {
        const piece = Message.decodePiece(bytes);
        return Exit.isSuccess(piece) && piece.value.at >= kept
          ? Effect.void
          : channel.send(bytes, options);
      },
    })),
});

/** How a host goes as a peer comes in: it leaves on one of its ticks, between two, or closes. */
type Goes = "leaves on a tick" | "leaves between ticks" | "closes";

/**
 * When the host goes: so many ticks after the one it counts the peer on,
 * with a save of a frame; or the tick after, with a save of several, none of
 * whose pieces reach the peer, or the first alone.
 */
type When = 0 | 1 | 2 | "before its first piece" | "between its pieces";

/**
 * Joins the hallway as ada, seated as `seat` says, over a hub of `seed`
 * that holds each frame 0 to 2 steps, as its host goes as `goes` and `when`
 * say, and returns what ended her, by her join or her tick, and on which
 * step after her host went: nothing in 5 seconds.
 */
const comesAsHostGoes = (
  goes: Goes,
  when: When,
  seed: number,
  seat: { readonly ahead?: number; readonly watch?: boolean }
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const awayFor = 1500;
      const hub = Hub.make({ delay: { min: 0, max: 2 }, seed });
      const room = yield* hub.join("arena");
      const host = yield* Session.host(
        Going,
        typeof when === "number"
          ? room
          : shedding(room, when === "between its pieces" ? 1 : 0),
        { channel: "hall", hz: HZ, hashEvery: 1, awayFor }
      ).pipe(Seed.withSeed(5));
      if (typeof when !== "number") {
        yield* host.app.enqueue(Pile, { count: 20_000 });
      }
      yield* walk(hub, [host], 5);
      let done: Exit.Exit<Walker, unknown> | undefined;
      yield* Effect.forkChild(
        Effect.flatMap(
          Effect.exit(
            Session.join(Going, yield* hub.join("ada"), {
              channel: "hall",
              host: "arena",
              hz: HZ,
              hashEvery: 1,
              awayFor,
              ahead: seat.ahead ?? 0,
              ...(seat.watch === undefined ? {} : { watch: seat.watch }),
            })
          ),
          (exit) =>
            Effect.sync(() => {
              done = exit;
            })
        )
      );
      yield* Effect.yieldNow;
      // The tick it counts her on, then so many more.
      const after = typeof when === "number" ? when : 0;
      for (let counted = -1, step = 0; counted < after; step++) {
        if (step === 200) {
          return yield* Effect.die(new Error("ada was never counted"));
        }
        hub.step();
        yield* Effect.orDie(host.tick());
        if (counted >= 0 || host.stats.saves > 0) {
          counted++;
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      if (goes === "closes") {
        yield* host.close;
      } else if (goes === "leaves between ticks") {
        expect(yield* host.leave).toBe(true);
      } else {
        onTick = host.leave;
      }
      let ada: Walker | undefined;
      for (let step = 0; step < 5 * HZ; step++) {
        hub.step();
        // One that left ticks on, and answers who speaks to it.
        if (goes !== "closes") {
          yield* Effect.orDie(host.tick());
        }
        if (ada === undefined && done !== undefined) {
          if (Exit.isFailure(done)) {
            return { ended: failure(done), by: "join", step };
          }
          ada = done.value;
        }
        if (ada !== undefined) {
          const ticked = yield* Effect.exit(ada.tick());
          if (Exit.isFailure(ticked)) {
            return { ended: failure(ticked), by: "tick", step };
          }
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      return { ended: undefined, by: undefined, step: 5 * HZ };
    })
  );

describe("a peer that comes in as its host goes", () => {
  it.effect(
    "fails its join with Session.Dropped once it has a piece of its save, when its host said under no ask that it is gone, from the save's tick on, before its first piece, between its pieces or with its last, and takes a word of a tick before the save's for another's",
    () =>
      Effect.gen(function* () {
        /** What the host says: the pieces at `pieces`, and Gone of each tick at its call. */
        const saying =
          (pieces: readonly number[], gone: readonly (readonly number[])[]) =>
          (id: number) =>
            Effect.gen(function* () {
              const both = yield* halves(id);
              const frames = new Map<number, Room.Said[]>();
              for (const [call, ticks] of gone.entries()) {
                for (const tick of ticks) {
                  frames.set(call, [
                    ...(frames.get(call) ?? []),
                    yield* goneAt(tick),
                  ]);
                }
              }
              for (const [at, call] of pieces.entries()) {
                frames.set(call, [...(frames.get(call) ?? []), both[at]!]);
              }
              return frames;
            });
        const ends = yield* Effect.forEach(
          [
            // Its host left as its save was on its way, at its tick and
            // later, and the word came before the save, between its pieces,
            // and after its last as it came.
            saying([2, 2], [[5]]),
            saying([0, 2], [[], [9]]),
            saying([0, 1], [[], [5]]),
            // A word of a tick before the save's, to an earlier one of its
            // name: after its host's farewell, and alone.
            saying([1, 1], [[6, 4]]),
            saying([1, 1], [[4]]),
          ],
          (script) =>
            Effect.map(scripted(script), ({ call, exit }) => ({
              call,
              failed: failure(exit),
            }))
        );
        const dropped = new Session.Dropped({ peer: "ada", host: "arena" });
        expect(ends).toEqual([
          { call: 2, failed: dropped },
          { call: 1, failed: dropped },
          { call: 1, failed: dropped },
          { call: 1, failed: dropped },
          { call: 1, failed: undefined },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "comes in when its host hears a word of the one of its name before it on the call it lets it in on, which its host answers to no one",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        yield* walk(hub, [host], 5);
        // The last word of a game ada was in, which her host forgot, goes
        // out with her ask, and reaches her host on the same step.
        const played = yield* Effect.orDie(
          Message.encodePlayed({ first: 0, actions: [], heard: 0 })
        );
        const late = (room: Room.Room): Room.Room => ({
          me: room.me,
          get members() {
            return room.members;
          },
          changes: room.changes,
          channel: (name) =>
            Effect.map(room.channel(name), (channel) => {
              let asked = false;
              return {
                receive: channel.receive,
                send: (bytes, options) =>
                  Effect.suspend(() => {
                    const first =
                      !asked && Exit.isSuccess(Message.decodeAsk(bytes));
                    asked ||= first;
                    return first
                      ? Effect.andThen(
                          channel.send(played, options),
                          channel.send(bytes, options)
                        )
                      : channel.send(bytes, options);
                  }),
              };
            }),
        });
        const [ada] = yield* until(
          hub,
          [host],
          [
            joining(
              { join: (name) => Effect.map(hub.join(name), late) },
              "ada",
              "arena"
            ),
          ]
        );
        expect(failure(ada!.exit)).toBeUndefined();
      }).pipe(Effect.scoped)
  );

  it.effect(
    "waits for its host when the channel says it went as its last piece comes, and succeeds once it is back, saying then that it has its save, or fails its join with Session.AwayTooLong its awayFor after",
    () =>
      Effect.gen(function* () {
        const ends = yield* Effect.forEach(
          [undefined, 10, "grace", "grace comes"] as const,
          (back) =>
            Effect.map(
              scripted(
                (id) =>
                  Effect.map(halves(id), ([first, last]) => {
                    const frames = new Map<
                      number,
                      (Room.Said | Message.Notice)[]
                    >([
                      [0, [first!]],
                      [
                        1,
                        [last!, { left: back === "grace" ? "grace" : "arena" }],
                      ],
                    ]);
                    if (back === 10) {
                      frames.set(10, [{ joined: "arena" }]);
                    }
                    if (back === "grace comes") {
                      frames.set(5, [{ joined: "grace" }]);
                    }
                    return frames;
                  }),
                1000
              ),
              ({ call, exit, said }) => ({
                call,
                failed: failure(exit),
                // What it says it has once it has all of its save.
                whole: said
                  .map((bytes) => Message.decodeHave(bytes))
                  .filter(Exit.isSuccess)
                  .filter(({ value }) => value.heard !== undefined).length,
              })
            )
        );
        expect(ends).toEqual([
          {
            call: 1 + HZ,
            failed: new Session.AwayTooLong({
              peers: ["arena"],
              awayFor: 1000,
            }),
            whole: 0,
          },
          { call: 10, failed: undefined, whole: 1 },
          // Another went: its host is there.
          { call: 1, failed: undefined, whole: 1 },
          // Another came since its host went: its host is away all the same.
          {
            call: 1 + HZ,
            failed: new Session.AwayTooLong({
              peers: ["arena"],
              awayFor: 1000,
            }),
            whole: 0,
          },
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "hears from its host that left, as it speaks to it, that it no longer counts it, to it alone, under the ask it names: once a second at most, however often it speaks, and nothing for what is no word of a peer, which takes none of that second",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* hosting(hub, "arena");
        yield* walk(hub, [host], 5);
        expect(yield* host.leave).toBe(true);
        const ended = host.app.time.tick;
        // Ada comes to the channel after her host left, and says a word of
        // each kind on every step for a second, each after two that are no
        // word. Bo comes too, and says nothing.
        const ada = yield* (yield* hub.join("ada")).channel("hall");
        const bo = yield* (yield* hub.join("bo")).channel("hall");
        const played = yield* Effect.orDie(
          Message.encodePlayed({ first: 0, actions: [], heard: 0 })
        );
        const words = [
          played,
          yield* Effect.orDie(Message.encodeHave({ id: 7, have: 0 })),
          yield* Effect.orDie(Message.encodeAsk({ id: 8, game: 1, hz: HZ })),
        ];
        const gone: [number, Message.Gone][] = [];
        for (let step = 0; step < words.length * HZ; step++) {
          for (const bytes of [
            new Uint8Array([1, 2, 3]),
            played.subarray(0, played.length - 1),
            words[Math.floor(step / HZ)]!,
          ]) {
            yield* ada.send(bytes, { to: "arena" });
          }
          yield* walk(hub, [host], 1);
          for (const said of yield* ada.receive()) {
            const decoded =
              "bytes" in said ? Message.decodeGone(said.bytes) : undefined;
            if (decoded !== undefined && Exit.isSuccess(decoded)) {
              gone.push([Math.floor(step / HZ), decoded.value]);
            }
          }
        }
        expect(gone).toEqual([
          [0, { tick: ended }],
          [1, { tick: ended, id: 7 }],
          [2, { tick: ended, id: 8 }],
        ]);
        expect((yield* bo.receive()).filter((said) => "bytes" in said)).toEqual(
          []
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps none of the names that spoke to it a second ago and more, as a host that left, however many speak to it",
    () =>
      Effect.gen(function* () {
        setFlagsFromString("--expose-gc");
        const gc = runInNewContext("gc") as () => void;
        // A room that vouches for any name, as a relay does for a socket's.
        const inbox: Room.Said[] = [];
        let answered = 0;
        const room: Room.Room = {
          me: "arena",
          members: ["arena"],
          changes: Stream.empty,
          channel: () =>
            Effect.succeed({
              send: () =>
                Effect.sync(() => {
                  answered++;
                }),
              receive: () => Effect.sync(() => inbox.splice(0)),
            }),
        };
        const host = yield* Session.host(Hallway, room, {
          channel: "hall",
          hz: HZ,
        }).pipe(Seed.withSeed(1));
        yield* host.tick();
        expect(yield* host.leave).toBe(true);
        const played = yield* Effect.orDie(
          Message.encodePlayed({ first: 0, actions: [], heard: 0 })
        );
        // 40 names a tick that never spoke before, a word each, for
        // `seconds`: each is answered, once.
        let names = 0;
        const flood = (seconds: number) =>
          Effect.gen(function* () {
            for (let tick = 0; tick < seconds * HZ; tick++) {
              for (let name = 0; name < 40; name++) {
                inbox.push({ from: `stranger-${names++}`, bytes: played });
              }
              yield* host.tick();
            }
          });
        yield* flood(2);
        gc();
        const before = process.memoryUsage().heapUsed;
        answered = 0;
        const since = names;
        yield* flood(60);
        gc();
        const grown = process.memoryUsage().heapUsed - before;
        expect(answered).toBe(names - since);
        // A name kept would be 100 bytes or more: 7 MB for these 72,000.
        expect(grown).toBeLessThan(2 * 1024 * 1024);
      }).pipe(Effect.scoped)
  );

  for (const [peer, seat] of [
    ["runs nothing ahead", {}],
    ["runs ahead", { ahead: 8 }],
    ["watches", { watch: true }],
  ] as const) {
    it.effect(
      `ends, as one that ${peer}, with Session.Dropped within a trip and a tick of its host leaving, on a tick or between two, or of the answer to its next ask when no piece of its save reached it, and with Session.AwayTooLong within its awayFor and a trip of its host closing, from its join or its tick, whenever its host goes as it comes in, over hubs that hold each frame 0 to 2 steps`,
      () =>
        Effect.gen(function* () {
          const odd: string[] = [];
          for (const goes of [
            "leaves on a tick",
            "leaves between ticks",
            "closes",
          ] as const) {
            for (const when of [
              0,
              1,
              2,
              "before its first piece",
              "between its pieces",
            ] as const) {
              for (let seed = 1; seed <= 20; seed++) {
                const { by, ended, step } = yield* comesAsHostGoes(
                  goes,
                  when,
                  seed,
                  seat
                );
                const right =
                  goes === "closes"
                    ? ended instanceof Session.AwayTooLong &&
                      ended.peers.join() === "arena" &&
                      ended.awayFor === 1500
                    : ended instanceof Session.Dropped &&
                      ended.peer === "ada" &&
                      ended.host === "arena";
                // A trip takes 2 steps at most, and the peer hears what
                // came on its next call.
                const within =
                  goes === "closes"
                    ? // Its awayFor, from the channel's word that it went.
                      1.5 * HZ + 3
                    : when === "before its first piece"
                      ? // Its next ask, a second after the last at most,
                        // and the answer: two trips.
                        HZ + 5
                      : 3;
                if (!right || step > within) {
                  odd.push(
                    `${goes}, ${when}, seed ${seed}: ${by} ${String(ended)} on step ${step}`
                  );
                }
              }
            }
          }
          expect(odd).toEqual([]);
        }),
      60_000
    );
  }
});

/**
 * Joins the hallway as ada, seated as `seat` says, over a hub of `seed`
 * that holds each frame 0 to 2 steps, as its host shuts its game, from a
 * system of it or between two ticks, as `when` says, and goes on alone, and
 * returns what ended her, by her join or her tick, and on which step after
 * her host shut: nothing in 5 seconds.
 */
const comesAsHostShuts = (
  from: "a system" | "between ticks",
  when: When,
  seed: number,
  seat: { readonly ahead?: number; readonly watch?: boolean }
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const awayFor = 1500;
      const hub = Hub.make({ delay: { min: 0, max: 2 }, seed });
      const room = yield* hub.join("arena");
      const host = yield* Session.host(
        Going,
        typeof when === "number"
          ? room
          : shedding(room, when === "between its pieces" ? 1 : 0),
        { channel: "hall", hz: HZ, hashEvery: 1, awayFor }
      ).pipe(Seed.withSeed(5));
      if (typeof when !== "number") {
        yield* host.app.enqueue(Pile, { count: 20_000 });
      }
      yield* walk(hub, [host], 5);
      let done: Exit.Exit<Walker, unknown> | undefined;
      yield* Effect.forkChild(
        Effect.flatMap(
          Effect.exit(
            Session.join(Going, yield* hub.join("ada"), {
              channel: "hall",
              host: "arena",
              hz: HZ,
              hashEvery: 1,
              awayFor,
              ahead: seat.ahead ?? 0,
              ...(seat.watch === undefined ? {} : { watch: seat.watch }),
            })
          ),
          (exit) =>
            Effect.sync(() => {
              done = exit;
            })
        )
      );
      yield* Effect.yieldNow;
      // The tick it counts her on, then so many more.
      const after = typeof when === "number" ? when : 0;
      for (let counted = -1, step = 0; counted < after; step++) {
        if (step === 200) {
          return yield* Effect.die(new Error("ada was never counted"));
        }
        hub.step();
        yield* Effect.orDie(host.tick());
        if (counted >= 0 || host.stats.saves > 0) {
          counted++;
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      if (from === "a system") {
        onTick = host.shut;
      } else {
        yield* host.shut;
      }
      let ada: Walker | undefined;
      for (let step = 0; step < 5 * HZ; step++) {
        hub.step();
        // It goes on alone.
        yield* Effect.orDie(host.tick());
        if (ada === undefined && done !== undefined) {
          if (Exit.isFailure(done)) {
            return { ended: failure(done), by: "join", step };
          }
          ada = done.value;
        }
        if (ada !== undefined) {
          const ticked = yield* Effect.exit(ada.tick());
          if (Exit.isFailure(ticked)) {
            return { ended: failure(ticked), by: "tick", step };
          }
        }
        yield* TestClock.adjust(1000 / HZ);
        yield* Effect.yieldNow;
      }
      return { ended: undefined, by: undefined, step: 5 * HZ };
    })
  );

describe("a peer that comes in as its host shuts", () => {
  for (const [peer, seat] of [
    ["runs nothing ahead", {}],
    ["runs ahead", { ahead: 8 }],
    ["watches", { watch: true }],
  ] as const) {
    it.effect(
      `ends, as one that ${peer}, with Session.Dropped within a trip and a tick of its host shutting, or with Session.AwayTooLong within its awayFor and a trip, from its join or its tick, whenever its host shuts as it comes in, from a system or between two ticks, and goes on alone, over hubs that hold each frame 0 to 2 steps`,
      () =>
        Effect.gen(function* () {
          const odd: string[] = [];
          for (const from of ["a system", "between ticks"] as const) {
            for (const when of [
              0,
              1,
              2,
              "before its first piece",
              "between its pieces",
            ] as const) {
              for (let seed = 1; seed <= 20; seed++) {
                const { by, ended, step } = yield* comesAsHostShuts(
                  from,
                  when,
                  seed,
                  seat
                );
                // Its host's farewell, or the channel's word that its host
                // went, and its awayFor from then.
                const dropped =
                  ended instanceof Session.Dropped &&
                  ended.peer === "ada" &&
                  ended.host === "arena" &&
                  step <= 3;
                const away =
                  ended instanceof Session.AwayTooLong &&
                  ended.peers.join() === "arena" &&
                  ended.awayFor === 1500 &&
                  step <= 1.5 * HZ + 3;
                if (!dropped && !away) {
                  odd.push(
                    `${from}, ${when}, seed ${seed}: ${by} ${String(ended)} on step ${step}`
                  );
                }
              }
            }
          }
          expect(odd).toEqual([]);
        }),
      60_000
    );
  }
});
