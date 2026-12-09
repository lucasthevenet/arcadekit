/**
 * A game a host begins alone, with `Session.alone`, which its player plays
 * with nobody else, opens to others on a room later, and shuts again: the
 * same app throughout, and the same game.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Field,
  Input,
  Plugin,
  Query,
  Replay,
  Seed,
  Singleton,
  System,
  World,
} from "arcadekit";
import type { Save } from "arcadekit";
import { Context, Effect, Exit, Fiber, Layer, Scheduler, Schema } from "effect";
import type { Scope } from "effect";
import { TestClock } from "effect/testing";

import { thrown, unwrap } from "../../arcadekit/test/checks.ts";
import { Duo, placesOf } from "../../arcadekit/test/duo.ts";
import { withSource } from "../../arcadekit/test/platformer.ts";
import { Hub, Message, Room, Session } from "../src/index.ts";
import {
  HZ,
  Hall,
  Hallway,
  Pebble,
  Pile,
  Tap,
  Taps,
  beside,
  came,
  entered,
  expectAsHost,
  expectSureAsHost,
  kit,
  level,
  pile,
  sureBeside,
  tap,
  walk,
  went,
} from "./hallway.ts";
import type { Walker } from "./hallway.ts";
import { aside, failure, opening, saying, until } from "./hosts.ts";
import type { Rooms } from "./hosts.ts";

/** The name the host begins its game under, and joins its rooms as. */
const HOST = "arena";

/** The hallway begun alone by its host, seeded as its host is in a room. */
const begun = (options: { readonly plays?: boolean } = {}) =>
  Session.alone(Hallway, {
    me: HOST,
    hz: HZ,
    hashEvery: 1,
    ...(options.plays === undefined ? {} : { plays: options.plays }),
  }).pipe(Seed.withSeed(5));

/** The connection of the host of the hallway, begun alone. */
type Alone = Effect.Success<ReturnType<typeof begun>>;

/** The connection of the host of a game with the hallway's handlers, begun alone or on a room. */
type Host = Omit<Alone, "tick"> & {
  readonly tick: () => Effect.Effect<boolean, Save.Refused | Room.Closed>;
};

/** How a peer joins the hallway: on "hall", and as far ahead as a peer runs by default. */
interface Coming {
  readonly channel?: string;
  readonly ahead?: number;
  readonly awayFor?: number;
}

/** Joins the hallway its host orders as `name`, in `room` if given, or a room `rooms` joins. */
const coming = (
  rooms: Pick<Rooms, "join">,
  name: string,
  options: Coming = {},
  room?: Room.Room
) =>
  Effect.gen(function* () {
    return yield* Session.join(Hallway, room ?? (yield* rooms.join(name)), {
      channel: options.channel ?? "hall",
      host: HOST,
      hz: HZ,
      hashEvery: 1,
      ...(options.ahead === undefined ? {} : { ahead: options.ahead }),
      ...(options.awayFor === undefined ? {} : { awayFor: options.awayFor }),
    });
  });

/** The host, whose player taps once on each tick before it runs, as `until` ticks it. */
const tapping = (host: Host) => ({
  tick: () => Effect.andThen(host.app.enqueue(Tap, { value: 1 }), host.tick()),
});

/**
 * Steps `rooms`, then ticks the host, its player tapping, then each of
 * `peers`, `steps` times, as the clock moves a tick's time.
 */
const stroll = Effect.fnUntraced(function* (
  rooms: Pick<Rooms, "step">,
  host: Host,
  peers: readonly Walker[],
  steps: number
) {
  for (let step = 0; step < steps; step++) {
    rooms.step();
    yield* Effect.orDie(tapping(host).tick());
    for (const peer of peers) {
      yield* Effect.orDie(peer.tick());
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
});

/** The kit's `Session.Left` from each peer, as a log has them, in its order. */
const leaving = (log: readonly Action.LogEntry[]) =>
  log.flatMap((entry) =>
    "name" in entry && entry.name === Session.Left.name
      ? [{ from: entry.from, ...(entry.payload as { vanished: boolean }) }]
      : []
  );

/** What the others on a channel are told of who comes to it and goes from it. */
const notices = (heard: readonly (Room.Said | Message.Notice)[]) =>
  heard.filter((one) => !("bytes" in one));

/** The hash of `walker`'s world, and of its recording's, played back alone. */
const playedBack = Effect.fnUntraced(function* (walker: Walker) {
  const alone = yield* Replay.verify(
    yield* Replay.record(walker.app),
    Hallway,
    {
      hashEvery: 1,
    }
  );
  return {
    played: (yield* walker.app.read(World)).hash(),
    alone: (yield* alone.read(World)).hash(),
  };
});

/** Polishes every pebble, whose value goes up by `by`. */
const Polish = Action.define("j/Polish", {
  payload: Schema.Struct({ by: Schema.Int }),
});
/** How many pebbles the garden's watch saw written, and their values then, added up. */
const Seen = Singleton.define(
  "j/Seen",
  { pebbles: Field.i32, shine: Field.i32 },
  { pebbles: 0, shine: 0 }
);
const Pebbles = Query.all(Pebble);
const Rubbed = Query.all(Pebble).pipe(Query.writes(Pebble));
const Shined = Query.all(Pebble).pipe(Query.changed(Pebble));
const polish = Action.handler(Polish, function* ({ by }) {
  (yield* Query.View(Rubbed)).each((pebble) => {
    pebble.value += by;
  });
});
/** Counts each pebble written since it last looked: a change query. */
const Watch = System.tick("j/Watch", function* () {
  const seen = yield* Singleton.Write(Seen);
  (yield* Query.View(Shined)).each((pebble) => {
    seen.pebbles += 1;
    seen.shine += pebble.value;
  });
});
/** The hallway with a watch on its pebbles, and a polish for them. */
const Garden = App.define({
  systems: [Watch],
  handlers: [came, went, pile, tap, polish] as const,
});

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

/** A game of two heroes, each marching as its player's keys say. */
const Marching = App.define({ plugins: [Duo] });

/**
 * A game whose plugin notes when its app acquires what it holds, and releases
 * it; when `stalls`, its app is never done being made after it acquires.
 */
const holding = (stalls = false) => {
  const log: string[] = [];
  const Held = Plugin.make("j/Held", {
    layer: Layer.effectDiscard(
      Effect.andThen(
        Effect.acquireRelease(
          Effect.sync(() => log.push("acquired")),
          () => Effect.sync(() => log.push("released"))
        ),
        stalls ? Effect.never : Effect.void
      )
    ),
  });
  return { Holding: App.define({ plugins: [Held] }), log };
};

/** What a room's socket fails with once it closed for good, in these tests. */
const CLOSED = new Room.Closed({
  url: "wss://relay.test/room",
  code: 1006,
  reason: "",
});

/** A room whose channels fail with `Room.Closed` once `socket` says it closed. */
const closing = (room: Room.Room, socket: { closed: boolean }): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => ({
      send: (bytes, options) =>
        Effect.suspend(() =>
          socket.closed ? Effect.fail(CLOSED) : channel.send(bytes, options)
        ),
      receive: () =>
        Effect.suspend(() =>
          socket.closed ? Effect.fail(CLOSED) : channel.receive()
        ),
    })),
});

/** A room whose channels take `turns` turns of the scheduler to let go of, as a socket's might. */
const slow = (room: Room.Room, turns: number): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.tap(room.channel(name), () =>
      Effect.addFinalizer(() =>
        Effect.repeat(Effect.yieldNow, { times: turns })
      )
    ),
});

/** What the host of a hall with tickets asks, and refuses with. */
const Ticket = Session.entry({
  hello: Schema.Struct({ ticket: Schema.String }),
  refusal: Schema.Struct({ full: Schema.Int }),
});

/** A matchmaker, which says whether a ticket is good. */
class Matchmaker extends Context.Service<
  Matchmaker,
  { readonly good: (ticket: string) => Effect.Effect<boolean> }
>()("test/Matchmaker") {}

/** Each frame the host said: a turn's tick and its actions, or its farewell. */
const heard = (said: readonly Uint8Array[]) =>
  said.map((bytes) =>
    Exit.isSuccess(Message.decodeGone(bytes))
      ? "gone"
      : Exit.match(Message.decodeTurn(bytes), {
          onFailure: () => "other",
          onSuccess: ({ actions, tick }) =>
            `${tick}: ${actions.map(({ name }) => name).join()}`,
        })
  );

/** What the next app to run `Call`'s handler, or `Calling`, runs there, once. */
const during: {
  handler: Effect.Effect<void> | undefined;
  system: Effect.Effect<void> | undefined;
} = { handler: undefined, system: undefined };
const Call = Action.define("j/Call");
const call = Action.handler(Call, function* () {
  const running = during.handler;
  during.handler = undefined;
  if (running !== undefined) {
    yield* running;
  }
});
const Calling = System.tick("j/Calling", function* () {
  const running = during.system;
  during.system = undefined;
  if (running !== undefined) {
    yield* running;
  }
});
/** The hallway, whose host shuts it or opens it from a handler or a system. */
const Party = App.define({
  systems: [Calling],
  handlers: [came, went, pile, tap, call] as const,
});

/** Joins the party its host orders as `name`, in `room` if given, at its tick. */
const partying = (
  rooms: Pick<Rooms, "join">,
  name: string,
  channel = "hall",
  room?: Room.Room
) =>
  Effect.gen(function* () {
    return yield* Session.join(Party, room ?? (yield* rooms.join(name)), {
      channel,
      host: HOST,
      hz: HZ,
      hashEvery: 1,
      ahead: 0,
      awayFor: 2000,
    });
  });

/** The party begun alone by its host, opened on "hall" of `room`, and ada in it. */
const party = Effect.fnUntraced(function* (hub: Hub.Hub, room?: Room.Room) {
  const host = yield* Session.alone(Party, {
    me: HOST,
    hz: HZ,
    hashEvery: 1,
  }).pipe(Seed.withSeed(5));
  yield* host.open(room ?? (yield* hub.join(HOST)), {
    channel: "hall",
    awayFor: 2000,
  });
  const [joined] = yield* until(hub, [tapping(host)], [partying(hub, "ada")]);
  const ada = unwrap(joined!.exit);
  yield* stroll(hub, host, [ada], 5);
  return { host, ada };
});

/** What `walker`'s tick fails with within `steps` steps of `rooms`, or undefined. */
const failing = Effect.fnUntraced(function* (
  rooms: Pick<Rooms, "step">,
  walker: Walker,
  steps: number
) {
  for (let step = 0; step < steps; step++) {
    rooms.step();
    const failed = failure(yield* Effect.exit(walker.tick()));
    if (failed !== undefined) {
      return failed;
    }
  }
  return undefined;
});

/** Joins grace to the party on `channel` of `rooms`, and checks she ends on its host's world. */
const graced = Effect.fnUntraced(function* (
  rooms: Rooms,
  host: Host,
  channel: string
) {
  const [joined] = yield* until(
    rooms,
    [tapping(host)],
    [partying(rooms, "grace", channel)]
  );
  const grace = unwrap(joined!.exit);
  const start = grace.app.time.tick;
  yield* stroll(rooms, host, [grace], HZ);
  yield* level(rooms, host, [grace]);
  expectAsHost(yield* beside(host, grace, start));
});

describe("a game a host begins alone", () => {
  it.effect(
    "is opened after 300 ticks to a peer that joins while the host's player taps on every tick, which ends on the host's world and log running ahead or not, and then to a third",
    () =>
      Effect.gen(function* () {
        for (const ahead of [0, undefined]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* begun();
              for (let tick = 0; tick < 300; tick++) {
                yield* host.app.enqueue(Tap, { value: (tick % 5) + 1 });
                if (tick % 100 === 0) {
                  yield* host.app.enqueue(Pile, { count: 3 });
                }
                expect(yield* host.tick()).toBe(true);
              }
              expect(host.app.time.tick).toBe(300);
              expect(host.room).toBeUndefined();
              const room = yield* hub.join(HOST);
              yield* host.open(room, { channel: "hall" });
              expect(host.room).toBe(room);
              const seat = ahead === undefined ? {} : { ahead };
              const [ada] = yield* until(
                hub,
                [tapping(host)],
                [coming(hub, "ada", seat)]
              );
              const early = unwrap(ada!.exit).app.time.tick;
              expect(early).toBeGreaterThan(300);
              yield* stroll(hub, host, [unwrap(ada!.exit)], HZ);
              const [edsger] = yield* until(
                hub,
                [tapping(host), unwrap(ada!.exit)],
                [coming(hub, "edsger", seat)]
              );
              const late = unwrap(edsger!.exit).app.time.tick;
              const peers = [unwrap(ada!.exit), unwrap(edsger!.exit)];
              for (let step = 0; step < 2 * HZ; step++) {
                if (step % 10 === 0) {
                  yield* peers[0]!.app.enqueue(Tap, { value: 100 });
                  yield* peers[1]!.app.enqueue(Pile, { count: 1 });
                }
                yield* stroll(hub, host, peers, 1);
              }
              yield* level(hub, host, peers);
              expectSureAsHost(sureBeside(host, peers[0]!, early));
              expectSureAsHost(sureBeside(host, peers[1]!, late));
              if (ahead === 0) {
                expectAsHost(yield* beside(host, peers[0]!, early));
                expectAsHost(yield* beside(host, peers[1]!, late));
              }
              expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
                HOST,
                "ada",
                "edsger",
              ]);
              const world = yield* host.app.read(World);
              expect(world.singleton(Hall)).toMatchObject({ in: 3, came: 3 });
              // The host's player's taps, one on each tick since it opened,
              // and ada's.
              expect(world.singleton(Taps).sum).toBe(
                (1 + 2 + 3 + 4 + 5) * 60 + (host.app.time.tick - 300) + 600
              );
            })
          );
        }
      }),
    60_000
  );

  it.effect(
    "opens no channel and says nothing while alone, and lets in a peer that asked since before as soon as it hears the channel open, three ticks after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        let channels = 0;
        const said: Uint8Array[] = [];
        const room = saying(
          opening(yield* hub.join(HOST), () => {
            channels++;
          }),
          said
        );
        const hall = yield* (yield* hub.join("spy")).channel("hall");
        const host = yield* begun();
        yield* stroll(hub, host, [], 100);
        expect({ channels, said, inFlight: hub.inFlight }).toEqual({
          channels: 0,
          said: [],
          inFlight: 0,
        });
        expect(yield* hall.receive()).toEqual([]);
        // Grace asks, and asks again each second: nobody is there to hear.
        let grace: Walker | undefined;
        yield* Effect.forkChild(
          Effect.tap(Effect.orDie(coming(hub, "grace", { ahead: 0 })), (in_) =>
            Effect.sync(() => {
              grace = in_;
            })
          )
        );
        yield* Effect.yieldNow;
        // Two and a half seconds: half a second since she last asked.
        yield* stroll(hub, host, [], 2.5 * HZ);
        expect({ channels, said }).toEqual({ channels: 0, said: [] });
        expect(yield* hall.receive()).toEqual([{ joined: "grace" }]);
        yield* host.open(room, { channel: "hall" });
        expect(channels).toBe(1);
        const opened = host.app.time.tick;
        while (grace === undefined && host.app.time.tick < opened + 3 * HZ) {
          yield* stroll(hub, host, [], 1);
        }
        // A hub tells grace at once that the host came to the channel, and
        // she asks at once. Her ask takes a step, the host lets her in on
        // the tick it hears it, and its save takes a step more.
        expect(host.app.time.tick - opened).toBe(3);
        expect(notices(yield* hall.receive())).toEqual([{ joined: HOST }]);
        const start = grace!.app.time.tick;
        yield* stroll(hub, host, [grace!], HZ);
        yield* level(hub, host, [grace!]);
        expectAsHost(yield* beside(host, grace!, start));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps one app, whose entities, change queries and handlers go on as a peer comes in",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.alone(Garden, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        const app = host.app;
        yield* app.enqueue(Pile, { count: 2 });
        yield* host.tick();
        const [first, second] = yield* app.read(
          Effect.map(Query.View(Pebbles), (view) => view.entities())
        );
        yield* app.enqueue(Polish, { by: 10 });
        yield* host.tick();
        expect((yield* app.read(World)).singleton(Seen)).toEqual({
          pebbles: 4,
          shine: 0 + 1 + 10 + 11,
        });
        yield* host.open(yield* hub.join(HOST), { channel: "garden" });
        const [joined] = yield* until(
          hub,
          [host],
          [
            Effect.gen(function* () {
              return yield* Session.join(Garden, yield* hub.join("grace"), {
                channel: "garden",
                host: HOST,
                hz: HZ,
                hashEvery: 1,
                ahead: 0,
              });
            }),
          ]
        );
        const grace = unwrap(joined!.exit);
        const start = grace.app.time.tick;
        yield* app.enqueue(Polish, { by: 100 });
        yield* grace.app.enqueue(Polish, { by: 1000 });
        for (let step = 0; step < HZ; step++) {
          hub.step();
          yield* host.tick();
          yield* grace.tick();
        }
        yield* level(hub, host, [grace]);
        expect(host.app).toBe(app);
        for (const walker of [host, grace]) {
          const world = yield* walker.app.read(World);
          expect(world.get(first!, Pebble)?.value).toBe(1110);
          expect(world.get(second!, Pebble)?.value).toBe(1111);
          expect(world.singleton(Seen)).toEqual({
            pebbles: 8,
            shine: 22 + 110 + 111 + 1110 + 1111,
          });
        }
        expectAsHost(yield* beside(host, grace, start));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "tells each peer it is gone before its host's leave returns, so that each is dropped though the host closes at once",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const { ada, host } = yield* party(hub);
        const [joined] = yield* until(
          hub,
          [tapping(host), ada],
          [partying(hub, "grace")]
        );
        const grace = unwrap(joined!.exit);
        expect(yield* host.leave).toBe(true);
        yield* host.close;
        for (const peer of [ada, grace]) {
          expect(yield* failing(hub, peer, 2)).toEqual(
            new Session.Dropped({ peer: peer.me, host: HOST })
          );
        }
      }).pipe(Effect.scoped)
  );
});

describe("a game a host shuts", () => {
  it.effect(
    "drops each peer in it, takes their players out, closes its channel and goes on alone, to be opened on another, and each recording plays back alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const hall = yield* (yield* hub.join("spy")).channel("hall");
        const host = yield* begun();
        yield* stroll(hub, host, [], HZ);
        const room = yield* hub.join(HOST);
        yield* host.open(room, { channel: "hall" });
        const [edsger, ada] = yield* entered(hub, [host], HOST, [
          "edsger",
          "ada",
        ]);
        yield* stroll(hub, host, [edsger!, ada!], HZ);
        yield* edsger!.app.enqueue(Tap, { value: 10 });
        const [left] = yield* until(
          hub,
          [tapping(host), ada!],
          [edsger!.leave]
        );
        expect(left!.exit).toEqual(Exit.succeed(true));
        yield* ada!.app.enqueue(Tap, { value: 20 });
        yield* stroll(hub, host, [ada!], HZ);
        yield* level(hub, host, [ada!]);
        yield* Effect.orDie(hall.receive());
        yield* host.shut;
        expect(host.room).toBeUndefined();
        expect(host.peers).toEqual([HOST]);
        const shut = host.app.time.tick;
        // The host goes on alone, and takes ada's player out on its next
        // tick.
        yield* stroll(hub, host, [], 2);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "edsger", vanished: false },
          { from: "ada", vanished: true },
        ]);
        expect(
          host.app.actionLog.find(
            (entry) =>
              "name" in entry &&
              entry.name === Session.Left.name &&
              entry.from === "ada"
          )?.tick
        ).toBe(shut);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 1,
          came: 3,
          went: 2,
          vanished: 1,
        });
        expect(host.stats.unheard).toBe(0);
        expect(host.away).toEqual([]);
        expect(failure(yield* Effect.exit(ada!.tick()))).toEqual(
          new Session.Dropped({ peer: "ada", host: HOST })
        );
        expect(notices(yield* Effect.orDie(hall.receive()))).toEqual([
          { left: HOST },
        ]);
        // Opened again, on another channel, to grace.
        yield* stroll(hub, host, [], HZ);
        yield* host.open(room, { channel: "porch" });
        const [joined] = yield* until(
          hub,
          [tapping(host)],
          [coming(hub, "grace", { channel: "porch", ahead: 0 })]
        );
        const latest = unwrap(joined!.exit);
        const start = latest.app.time.tick;
        yield* stroll(hub, host, [latest], HZ);
        yield* level(hub, host, [latest]);
        expectAsHost(yield* beside(host, latest, start));
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          HOST,
          "edsger",
          "ada",
          "grace",
        ]);
        for (const walker of [host, edsger!, ada!, latest]) {
          const { alone, played } = yield* playedBack(walker);
          expect(alone).toBe(played);
        }
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "refuses a peer it decides on with no reason, interrupts its admit, and lets the same peer in at once on its next opening",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const room = yield* hub.join(HOST);
        let began = 0;
        let interrupted = 0;
        yield* host.open(room, {
          channel: "hall",
          admit: () =>
            Effect.suspend(() => {
              began++;
              return Effect.never;
            }).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  interrupted++;
                })
              )
            ),
        });
        const graces = yield* hub.join("grace");
        const asking = yield* Effect.forkChild(
          Effect.exit(coming(hub, "grace", { ahead: 0 }, graces))
        );
        while (began === 0) {
          yield* stroll(hub, host, [], 1);
        }
        yield* stroll(hub, host, [], HZ);
        yield* host.shut;
        yield* stroll(hub, host, [], 2);
        expect(interrupted).toBe(1);
        expect(failure(yield* Fiber.join(asking))).toEqual(
          new Session.JoinRefused({ host: HOST, refusal: undefined })
        );
        yield* host.open(room, { channel: "porch" });
        const [again] = yield* until(
          hub,
          [tapping(host)],
          [coming(hub, "grace", { channel: "porch", ahead: 0 }, graces)]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
        expect(again!.step).toBeLessThanOrEqual(3);
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
          HOST,
          "grace",
        ]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "tells a peer that left, and waits for the turn that holds its going, that it is gone, runs its Session.Left alone, and sends it nothing of the game it shut on its next opening",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const room = yield* hub.join(HOST);
        yield* host.open(room, { channel: "hall" });
        const adas = yield* hub.join("ada");
        const [joined] = yield* until(
          hub,
          [host],
          [coming(hub, "ada", { ahead: 0 }, adas)]
        );
        const ada = unwrap(joined!.exit);
        yield* stroll(hub, host, [ada], 5);
        const going = yield* Effect.forkChild(ada.leave);
        // The host takes her last, and lets her go: the turn that holds
        // her going is the next.
        while (host.peers.includes("ada")) {
          yield* stroll(hub, host, [], 1);
        }
        yield* host.shut;
        const [left] = yield* until(hub, [tapping(host)], [Fiber.join(going)]);
        expect(left!.exit).toEqual(Exit.succeed(false));
        expect(left!.step).toBeLessThanOrEqual(2);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: false },
        ]);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 1,
          went: 1,
          vanished: 0,
        });
        // She comes to its next opening: the host tells her it let her go,
        // as it tells any it let go of, and sends her alone no turn.
        const aloneTo: { readonly to: string; readonly bytes: Uint8Array }[] =
          [];
        yield* host.open(aside(room, aloneTo), { channel: "porch" });
        yield* stroll(hub, host, [], 3);
        yield* adas.channel("porch");
        yield* stroll(hub, host, [], 3);
        const heard = aloneTo.flatMap(({ bytes, to }) =>
          to === "ada"
            ? [
                {
                  gone: Exit.isSuccess(Message.decodeGone(bytes)),
                  turn: Exit.isSuccess(Message.decodeTurn(bytes)),
                },
              ]
            : []
        );
        expect(heard).toEqual([{ gone: true, turn: false }]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "refuses a peer it let in that waits for room on a turn, which never comes in",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const room = yield* hub.join(HOST);
        // Seven names of 10,000 characters: a turn holds the Session.Joined
        // of six.
        const names = Array.from("abcdefg", (letter) =>
          letter.padEnd(10_000, "-")
        );
        const done = new Map<string, Exit.Exit<Walker, unknown>>();
        for (const name of names) {
          yield* Effect.forkChild(
            Effect.flatMap(
              Effect.exit(coming(hub, name, { ahead: 0 })),
              (exit) =>
                Effect.sync(() => {
                  done.set(name, exit);
                })
            )
          );
        }
        yield* stroll(hub, host, [], HZ / 2);
        yield* host.open(room, { channel: "hall" });
        while (host.peers.length === 1) {
          yield* stroll(hub, host, [], 1);
        }
        expect(host.peers).toHaveLength(7);
        yield* host.shut;
        while (done.size < names.length) {
          yield* stroll(hub, host, [], 1);
        }
        const refused = names.filter(
          (name) => failure(done.get(name)!) instanceof Session.JoinRefused
        );
        expect(refused).toHaveLength(1);
        expect(failure(done.get(refused[0]!)!)).toEqual(
          new Session.JoinRefused({ host: HOST, refusal: undefined })
        );
        for (const name of names.filter((one) => one !== refused[0])) {
          expect(failure(done.get(name)!)).toEqual(
            new Session.Dropped({ peer: name, host: HOST })
          );
        }
        expect(kit(host.app.actionLog, Session.Joined.name)).not.toContain(
          refused[0]
        );
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 1,
          came: 7,
          went: 6,
          vanished: 6,
        });
      }).pipe(Effect.scoped),
    60_000
  );

  it.effect(
    "puts what its player issued that waits for room on a turn on its next tick alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const host = yield* Session.alone(Talking, {
          me: HOST,
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        yield* host.tick();
        yield* host.open(yield* hub.join(HOST), { channel: "hall" });
        // Two of them fill a turn.
        for (let say = 0; say < 3; say++) {
          yield* host.app.enqueue(Say, { text: "s".repeat(30_000) });
        }
        yield* host.tick();
        expect(host.stats.held).toBe(1);
        yield* host.shut;
        yield* host.tick();
        expect(host.stats.held).toBe(0);
        expect(
          host.app.actionLog.flatMap((entry) =>
            "name" in entry && entry.name === Say.name ? [entry.tick] : []
          )
        ).toEqual([1, 1, 2]);
      }).pipe(Effect.scoped)
  );
});

describe("a game shut while its tick runs", () => {
  it.effect(
    "shuts as the tick ends when a handler or a system shuts it: the tick goes out whole, then the farewell, and the game goes on alone and opens again",
    () =>
      Effect.gen(function* () {
        for (const from of ["handler", "system"] as const) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const said: Uint8Array[] = [];
              const room = saying(yield* hub.join(HOST), said);
              const { ada, host } = yield* party(hub, room);
              const shutOn = host.app.time.tick;
              if (from === "handler") {
                during.handler = host.shut;
                yield* host.app.enqueue(Call);
              } else {
                during.system = host.shut;
              }
              yield* host.app.enqueue(Tap, { value: 7 });
              said.length = 0;
              expect(yield* host.tick()).toBe(true);
              expect(host.room).toBeUndefined();
              expect(host.peers).toEqual([HOST]);
              expect(heard(said)).toEqual([
                `${shutOn}: ${from === "handler" ? `${Call.name},` : ""}${Tap.name}`,
                "gone",
              ]);
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              yield* stroll(hub, host, [], 1);
              expect(leaving(host.app.actionLog)).toEqual([
                { from: "ada", vanished: true },
              ]);
              yield* host.open(room, { channel: "porch" });
              yield* graced(hub, host, "porch");
            })
          );
        }
      })
  );

  it.effect(
    "shuts as the tick ends, or at once between ticks, when another fiber shuts it at any point, and opens again after it on the same channel",
    () =>
      Effect.gen(function* () {
        const when = new Set<string>();
        // A tick yields some 70 times, each op its own.
        for (let yields = 0; yields < 90; yields++) {
          for (const again of [false, true]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: 1 });
                const room = yield* hub.join(HOST);
                const { ada, host } = yield* party(hub, room);
                let done = false;
                const other = yield* Effect.forkChild(
                  Effect.andThen(
                    Effect.repeat(Effect.yieldNow, { times: yields }),
                    Effect.andThen(
                      host.shut,
                      again
                        ? host.open(room, { channel: "hall" })
                        : Effect.sync(() => {
                            done = true;
                          })
                    )
                  ),
                  { startImmediately: false }
                );
                hub.step();
                expect(
                  yield* Effect.provideService(
                    host.tick(),
                    Scheduler.MaxOpsBeforeYield,
                    1
                  )
                ).toBe(true);
                // Shut before the tick began, as it ran, or after it.
                if (!again) {
                  when.add(
                    !done
                      ? "after"
                      : leaving(host.app.actionLog).length > 0
                        ? "before"
                        : "during"
                  );
                }
                yield* Fiber.join(other);
                expect(host.room).toBe(again ? room : undefined);
                expect(yield* failing(hub, ada, 2)).toEqual(
                  new Session.Dropped({ peer: "ada", host: HOST })
                );
                yield* stroll(hub, host, [], 1);
                expect(leaving(host.app.actionLog)).toEqual([
                  { from: "ada", vanished: true },
                ]);
                if (!again) {
                  yield* host.open(room, { channel: "hall" });
                }
                yield* graced(hub, host, "hall");
              })
            );
          }
        }
        expect(when).toEqual(new Set(["before", "during", "after"]));
      }),
    60_000
  );

  it.effect(
    "plays alone a tick that begins as another fiber shuts it between ticks, says nothing after its farewell, and opens again after it",
    () =>
      Effect.gen(function* () {
        const when = new Set<string>();
        // Its ops and the shut's take turns, one each.
        const turns = <A, E>(effect: Effect.Effect<A, E>) =>
          Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, 1);
        for (let lead = 0; lead < 60; lead++) {
          for (const again of [false, true]) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const hub = Hub.make({ delay: 1 });
                const said: Uint8Array[] = [];
                const room = saying(slow(yield* hub.join(HOST), 10), said);
                const { ada, host } = yield* party(hub, room);
                let shut = false;
                const other = yield* Effect.forkChild(
                  turns(
                    Effect.andThen(
                      host.shut,
                      Effect.suspend(() => {
                        shut = true;
                        return again
                          ? host.open(room, { channel: "hall" })
                          : Effect.void;
                      })
                    )
                  ),
                  { startImmediately: false }
                );
                hub.step();
                said.length = 0;
                expect(
                  yield* turns(
                    Effect.andThen(
                      Effect.repeat(Effect.yieldNow, { times: lead }),
                      Effect.suspend(() => {
                        // Whether the tick begins before the shut, as it
                        // shuts, or after.
                        when.add(
                          shut
                            ? "after"
                            : host.room === undefined
                              ? "shutting"
                              : "before"
                        );
                        return host.tick();
                      })
                    )
                  )
                ).toBe(true);
                yield* Fiber.join(other);
                if (!again) {
                  expect(heard(said).slice(-1)).toEqual(["gone"]);
                  expect(heard(said).filter((one) => one === "gone")).toEqual([
                    "gone",
                  ]);
                }
                expect(host.room).toBe(again ? room : undefined);
                expect(yield* failing(hub, ada, 2)).toEqual(
                  new Session.Dropped({ peer: "ada", host: HOST })
                );
                yield* stroll(hub, host, [], 1);
                expect(leaving(host.app.actionLog)).toEqual([
                  { from: "ada", vanished: true },
                ]);
                if (!again) {
                  yield* host.open(room, { channel: "hall" });
                }
                yield* graced(hub, host, "hall");
              })
            );
          }
        }
        // A tick that begins before the shut is the sweep's above.
        expect(when).toEqual(new Set(["shutting", "after"]));
      }),
    60_000
  );

  it.effect(
    "opens as the tick ends, after the shut, what a handler opens on the same room or another, says so in room at once, and undoes it on a second shut",
    () =>
      Effect.gen(function* () {
        for (const elsewhere of [false, true]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join(HOST);
              const { ada, host } = yield* party(hub, room);
              const rooms = elsewhere ? Hub.make({ delay: 1 }) : hub;
              const there = elsewhere ? yield* rooms.join(HOST) : room;
              const seen: (Room.Room | undefined)[] = [];
              during.handler = Effect.gen(function* () {
                yield* host.shut;
                seen.push(host.room);
                yield* host.open(there, { channel: "hall" });
                seen.push(host.room);
              });
              yield* host.app.enqueue(Call);
              expect(yield* host.tick()).toBe(true);
              expect(seen).toEqual([undefined, there]);
              expect(host.room).toBe(there);
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              yield* graced(rooms, host, "hall");
              // What it opened as the tick ended is shut as any opening is.
              yield* host.shut;
              expect(host.room).toBeUndefined();
            })
          );
        }
        // Shut, opened, and shut again: the game is alone, and the open
        // never opened its channel. A second open after the shut dies.
        const hub = Hub.make({ delay: 1 });
        const { host } = yield* party(hub);
        const elsewhere = Hub.make({ delay: 1 });
        const there = yield* elsewhere.join(HOST);
        const porch = yield* (yield* elsewhere.join("spy")).channel("porch");
        const seen: (Room.Room | undefined)[] = [];
        let twice: Exit.Exit<void> | undefined;
        during.handler = Effect.gen(function* () {
          yield* host.shut;
          yield* host.open(there, { channel: "porch" });
          twice = yield* Effect.exit(host.open(there, { channel: "patio" }));
          yield* host.shut;
          seen.push(host.room);
        });
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(yield* thrown(twice!)).toThrow(
          'is open to others already, on the channel "porch"'
        );
        expect(seen).toEqual([undefined]);
        expect(host.room).toBeUndefined();
        yield* stroll(elsewhere, host, [], 2);
        expect(yield* porch.receive()).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "opens and shuts at once from a handler of a tick played alone, which uses no channel",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const room = yield* hub.join(HOST);
        const hall = yield* (yield* hub.join("spy")).channel("hall");
        const host = yield* Session.alone(Party, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        yield* stroll(hub, host, [], 5);
        during.handler = Effect.andThen(
          host.open(room, { channel: "hall" }),
          host.shut
        );
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBeUndefined();
        hub.step();
        expect(notices(yield* hall.receive())).toEqual([
          { joined: HOST },
          { left: HOST },
        ]);
        during.handler = host.open(room, { channel: "hall" });
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBe(room);
        yield* graced(hub, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "shuts before its leave or after it, by which takes its turn first, when another fiber shuts it while it leaves, and each peer is dropped",
    () =>
      Effect.gen(function* () {
        const when = new Set<string>();
        for (let yields = 0; yields < 45; yields++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const aloneTo: { readonly to: string; readonly bytes: Uint8Array }[] =
                [];
              const { ada, host } = yield* party(
                hub,
                aside(yield* hub.join(HOST), aloneTo)
              );
              aloneTo.length = 0;
              const other = yield* Effect.forkChild(
                Effect.andThen(
                  Effect.repeat(Effect.yieldNow, { times: yields }),
                  host.shut
                ),
                { startImmediately: false }
              );
              expect(
                yield* Effect.provideService(
                  host.leave,
                  Scheduler.MaxOpsBeforeYield,
                  1
                )
              ).toBe(true);
              yield* Fiber.join(other);
              // A shut tells each peer it lets go of that it is gone, and a
              // leave tells every peer at once: after a leave, the shut lets
              // go of none.
              when.add(
                aloneTo.some(
                  ({ bytes, to }) =>
                    to === "ada" && Exit.isSuccess(Message.decodeGone(bytes))
                )
                  ? "before"
                  : "after"
              );
              expect(host.room).toBeUndefined();
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              expect(yield* host.tick()).toBe(false);
            })
          );
        }
        expect(when).toEqual(new Set(["before", "after"]));
      })
  );

  it.effect(
    "shuts and leaves in their turns, before a tick that uses its channel or after it, when another fiber shuts it and leaves as the tick runs",
    () =>
      Effect.gen(function* () {
        const when = new Set<string>();
        for (let yields = 0; yields < 80; yields++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const { ada, host } = yield* party(hub);
              let left: boolean | undefined;
              const other = yield* Effect.forkChild(
                Effect.andThen(
                  Effect.repeat(Effect.yieldNow, { times: yields }),
                  Effect.andThen(
                    host.shut,
                    Effect.map(host.leave, (done) => {
                      left = done;
                    })
                  )
                ),
                { startImmediately: false }
              );
              hub.step();
              // The tick runs nothing when the leave took its turn first.
              const ran = yield* Effect.provideService(
                host.tick(),
                Scheduler.MaxOpsBeforeYield,
                1
              );
              when.add(ran ? "after" : "before");
              yield* Fiber.join(other);
              expect(left).toBe(true);
              expect(host.room).toBeUndefined();
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              expect(yield* host.tick()).toBe(false);
            })
          );
        }
        expect(when).toEqual(new Set(["before", "after"]));
      })
  );

  it.effect(
    "dies on a tick a handler closes it in, shut and opened again or not, as any connection does, and is open on no room after",
    () =>
      Effect.gen(function* () {
        for (const again of [false, true]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join(HOST);
              const { host } = yield* party(hub, room);
              during.handler = Effect.andThen(
                again
                  ? Effect.andThen(
                      host.shut,
                      host.open(room, { channel: "porch" })
                    )
                  : host.shut,
                host.close
              );
              yield* host.app.enqueue(Call);
              expect(yield* thrown(host.tick())).toThrow("was used after");
              expect(host.room).toBeUndefined();
            })
          );
        }
      })
  );

  it.effect(
    "ends a tick a handler shuts, opens and leaves in, and opens nothing as it ends",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const room = yield* hub.join(HOST);
        const { ada, host } = yield* party(hub, room);
        const porch = yield* (yield* hub.join("spy")).channel("porch");
        let left: boolean | undefined;
        during.handler = Effect.gen(function* () {
          yield* host.shut;
          yield* host.open(room, { channel: "porch" });
          left = yield* host.leave;
        });
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(left).toBe(true);
        expect(host.room).toBeUndefined();
        expect(yield* failing(hub, ada, 2)).toEqual(
          new Session.Dropped({ peer: "ada", host: HOST })
        );
        expect(yield* host.tick()).toBe(false);
        expect(notices(yield* porch.receive())).toEqual([]);
      }).pipe(Effect.scoped)
  );
});

describe("a game whose room closes for good while it is open", () => {
  it.effect(
    "goes on alone when it was begun alone, lets go of its peers, and may be opened again on another room",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        yield* stroll(hub, host, [], 10);
        const socket = { closed: false };
        yield* host.open(closing(yield* hub.join(HOST), socket), {
          channel: "hall",
          awayFor: 2000,
        });
        const [ada] = yield* entered(hub, [host], HOST, ["ada"], {
          awayFor: 2000,
        });
        yield* stroll(hub, host, [ada!], 10);
        socket.closed = true;
        hub.disconnect(HOST);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBeUndefined();
        yield* stroll(hub, host, [], 1);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 1,
        });
        // Ada waits for her host, as long as she may.
        let away: unknown;
        for (let step = 0; step < 3 * HZ && away === undefined; step++) {
          yield* stroll(hub, host, [], 1);
          away = failure(yield* Effect.exit(ada!.tick()));
        }
        expect(away).toEqual(
          new Session.AwayTooLong({ peers: [HOST], awayFor: 2000 })
        );
        const elsewhere = Hub.make({ delay: 1 });
        yield* host.open(yield* elsewhere.join(HOST), { channel: "hall" });
        const [grace] = yield* entered(elsewhere, [host], HOST, ["grace"]);
        const start = grace!.app.time.tick;
        yield* stroll(elsewhere, host, [grace!], HZ);
        yield* level(elsewhere, host, [grace!]);
        expectAsHost(yield* beside(host, grace!, start));
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails the tick of a game Session.host made for its room with Room.Closed",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const socket = { closed: false };
        const host = yield* Session.host(
          Hallway,
          closing(yield* hub.join(HOST), socket),
          { channel: "hall", hz: HZ, hashEvery: 1 }
        ).pipe(Seed.withSeed(5));
        const [ada] = yield* entered(hub, [host], HOST, ["ada"]);
        yield* walk(hub, [host, ada!], 10);
        socket.closed = true;
        expect(failure(yield* Effect.exit(host.tick()))).toEqual(CLOSED);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "fails the tick of a game Session.host made with Room.Closed on each room it is opened on, and is played alone once shut",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.host(Hallway, yield* hub.join(HOST), {
          channel: "hall",
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        const [ada] = yield* entered(hub, [host], HOST, ["ada"]);
        yield* walk(hub, [host, ada!], 10);
        yield* host.shut;
        expect(host.room).toBeUndefined();
        expect(yield* failing(hub, ada!, 2)).toEqual(
          new Session.Dropped({ peer: "ada", host: HOST })
        );
        yield* stroll(hub, host, [], HZ);
        const elsewhere = Hub.make({ delay: 1 });
        const socket = { closed: false };
        const there = closing(yield* elsewhere.join(HOST), socket);
        yield* host.open(there, { channel: "hall" });
        expect(host.room).toBe(there);
        const [grace] = yield* entered(elsewhere, [host], HOST, ["grace"]);
        const start = grace!.app.time.tick;
        yield* stroll(elsewhere, host, [grace!], HZ);
        yield* level(elsewhere, host, [grace!]);
        expectAsHost(yield* beside(host, grace!, start));
        socket.closed = true;
        expect(failure(yield* Effect.exit(host.tick()))).toEqual(CLOSED);
        expect(host.room).toBe(there);
        yield* host.shut;
        expect(host.room).toBeUndefined();
        expect(yield* host.tick()).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "shuts once, as the tick that finds its room closed for good ends, when a handler shut it on that tick",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const socket = { closed: false };
        const { ada, host } = yield* party(
          hub,
          closing(yield* hub.join(HOST), socket)
        );
        socket.closed = true;
        hub.disconnect(HOST);
        during.handler = host.shut;
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBeUndefined();
        yield* stroll(hub, host, [], 1);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        expect(yield* failing(hub, ada, 3 * HZ)).toEqual(
          new Session.AwayTooLong({ peers: [HOST], awayFor: 2000 })
        );
        const elsewhere = Hub.make({ delay: 1 });
        yield* host.open(yield* elsewhere.join(HOST), { channel: "hall" });
        yield* graced(elsewhere, host, "hall");
      }).pipe(Effect.scoped)
  );
});

describe("a game played alone", () => {
  it.effect(
    "dies on an open under another name, twice, after its player left or its connection closed, and on a channel or an alike too long, and opens after any of them",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const host = yield* begun();
        const room = yield* hub.join(HOST);
        expect(
          yield* thrown(host.open(yield* hub.join("ada"), { channel: "hall" }))
        ).toThrow(
          'the game was begun as "arena", and the room knows this peer as "ada"'
        );
        expect(
          yield* thrown(host.open(room, { channel: "h".repeat(1025) }))
        ).toThrow('"hhhhhhhhhhhhhhhh…" takes 1025 bytes');
        expect(
          yield* thrown(
            host.open(room, { channel: "hall", alike: "x".repeat(70_000) })
          )
        ).toThrow("The game's alike takes 70000 bytes");
        // None of them opened the channel.
        yield* host.open(room, { channel: "hall" });
        expect(yield* thrown(host.open(room, { channel: "porch" }))).toThrow(
          'is open to others already, on the channel "hall"'
        );
        expect(yield* host.tick()).toBe(true);

        const left = yield* begun();
        expect(yield* left.leave).toBe(true);
        expect(yield* left.tick()).toBe(false);
        expect(
          yield* thrown(
            left.open(yield* Hub.make().join(HOST), { channel: "hall" })
          )
        ).toThrow("ended when its host left it with leave");

        const closed = yield* begun();
        yield* closed.open(yield* Hub.make().join(HOST), { channel: "hall" });
        yield* closed.close;
        expect(closed.room).toBeUndefined();
        for (const call of [
          closed.open(yield* Hub.make().join(HOST), { channel: "hall" }),
          closed.shut,
          closed.tick(),
        ]) {
          expect(yield* thrown(call)).toThrow("was used after it was closed");
        }
      }).pipe(Effect.scoped)
  );

  it.effect(
    "issues Session.Joined from its host on its first tick, alone, and drops what its player issues of the kit's, or all it issues when it doesn't play",
    () =>
      Effect.gen(function* () {
        const host = yield* begun();
        yield* host.app.enqueue(Session.Joined);
        yield* host.app.enqueue(Tap, { value: 1 });
        yield* host.tick();
        yield* host.tick();
        expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([HOST]);
        expect((yield* host.app.read(World)).singleton(Hall)).toMatchObject({
          in: 1,
          came: 1,
        });
        expect(host.peers).toEqual([HOST]);
        expect(host.confirmed).toBe(2);

        const server = yield* begun({ plays: false });
        yield* server.app.enqueue(Tap, { value: 1 });
        yield* server.tick();
        expect(server.app.actionLog.filter((entry) => "name" in entry)).toEqual(
          []
        );
        expect(server.peers).toEqual([]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "runs an action of any size alone, before it opens and after it shuts, and dies on one too large for a turn while it is open",
    () =>
      Effect.gen(function* () {
        const host = yield* Session.alone(Talking, {
          me: HOST,
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        const room = yield* Hub.make().join(HOST);
        const large = { text: "s".repeat(70_000) };
        yield* host.app.enqueue(Say, large);
        expect(yield* host.tick()).toBe(true);
        yield* host.open(room, { channel: "hall" });
        yield* host.shut;
        yield* host.app.enqueue(Say, large);
        expect(yield* host.tick()).toBe(true);
        expect(kit(host.app.actionLog, Say.name)).toEqual([HOST, HOST]);
        yield* host.open(room, { channel: "hall" });
        yield* host.app.enqueue(Say, large);
        expect(yield* thrown(host.tick())).toThrow(
          /An action of "j\/Say" that "arena" issued takes 7\d{4} bytes on a turn/u
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "reads its player's controls on each tick, alone as once it is open",
    () =>
      Effect.gen(function* () {
        const keys = Input.makeManualSource();
        const host = yield* Session.alone(Marching, { me: "ada", hz: HZ }).pipe(
          Seed.withSeed(1),
          withSource(keys)
        );
        keys.press("KeyD");
        for (let tick = 0; tick < 10; tick++) {
          yield* host.tick();
        }
        expect(yield* placesOf(host.app)).toEqual({ ada: 10, grace: 0 });
        yield* host.open(yield* Hub.make().join("ada"), { channel: "duo" });
        for (let tick = 0; tick < 10; tick++) {
          yield* host.tick();
        }
        expect(yield* placesOf(host.app)).toEqual({ ada: 20, grace: 0 });
      }).pipe(Effect.scoped)
  );

  it.effect(
    "closes the app Session.host made for a room that has its channel open already, as it dies",
    () =>
      Effect.gen(function* () {
        const { Holding, log } = holding();
        const room = yield* Hub.make().join(HOST);
        yield* room.channel("hall");
        expect(
          yield* thrown(
            Session.host(Holding, room, {
              channel: "hall",
              hz: HZ,
            }).pipe(Seed.withSeed(5))
          )
        ).toThrow('The room has a channel named "hall" open already');
        expect(log).toEqual(["acquired", "released"]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets go of what its app acquired when the fiber that begins it alone is interrupted as its app is made",
    () =>
      Effect.gen(function* () {
        const { Holding, log } = holding(true);
        const beginning = yield* Effect.forkChild(
          Effect.scoped(
            Session.alone(Holding, { me: HOST, hz: HZ }).pipe(Seed.withSeed(5))
          )
        );
        while (log.length === 0) {
          yield* Effect.yieldNow;
        }
        yield* Fiber.interrupt(beginning);
        expect(log).toEqual(["acquired", "released"]);
      })
  );

  it.effect(
    "closes the app of a peer that joined it as the peer's connection closes, and its own as its own does",
    () =>
      Effect.gen(function* () {
        const { Holding, log } = holding();
        const hub = Hub.make({ delay: 1 });
        const host = yield* Session.alone(Holding, { me: HOST, hz: HZ }).pipe(
          Seed.withSeed(5)
        );
        yield* host.open(yield* hub.join(HOST), { channel: "hall" });
        const [joined] = yield* until(
          hub,
          [host],
          [
            Effect.gen(function* () {
              return yield* Session.join(Holding, yield* hub.join("grace"), {
                channel: "hall",
                host: HOST,
                hz: HZ,
                ahead: 0,
              });
            }),
          ]
        );
        expect(log).toEqual(["acquired", "acquired"]);
        yield* unwrap(joined!.exit).close;
        expect(log).toEqual(["acquired", "acquired", "released"]);
        yield* host.close;
        expect(log).toEqual(["acquired", "acquired", "released", "released"]);
      }).pipe(Effect.scoped)
  );

  it("is typed as a host's game: its tick fails with its app's and a save's, its open needs what its admit needs, and hears and refuses what its entry describes", () => {
    const room = Effect.scoped(Hub.make().join(HOST));
    const live = Session.alone(Hallway, { me: HOST, hz: HZ });
    expectTypeOf<Effect.Error<typeof live>>().toEqualTypeOf<never>();
    expectTypeOf<
      Effect.Error<ReturnType<Effect.Success<typeof live>["tick"]>>
    >().toEqualTypeOf<Save.Refused>();
    // Session.host returns the same connection, made for its room.
    const made = Effect.flatMap(room, (on) =>
      Session.host(Hallway, on, { channel: "hall", hz: HZ })
    );
    expectTypeOf<
      Effect.Error<ReturnType<Effect.Success<typeof made>["tick"]>>
    >().toEqualTypeOf<Save.Refused | Room.Closed>();
    const label = <E, HU>(host: Session.Hosting<E, HU, Room.Closed>) =>
      host.room === undefined ? "Invite a friend" : "Close the party";
    const steps = <E, HU, X>(connected: Session.Connected<E, HU, X>) =>
      connected.tick();
    void Effect.map(Effect.all([live, made]), ([alone, hosted]) => [
      label(alone),
      label(hosted),
      steps(alone),
      steps(hosted),
    ]);
    const opened = Effect.flatMap(Effect.all([live, room]), ([host, on]) =>
      host.open(on, {
        channel: "hall",
        entry: Ticket,
        admit: ({ hello }) =>
          Effect.gen(function* () {
            expectTypeOf(hello).toEqualTypeOf<{ readonly ticket: string }>();
            if (!(yield* (yield* Matchmaker).good(hello.ticket))) {
              return yield* Effect.fail({ full: 8 });
            }
          }),
      })
    );
    expectTypeOf<Effect.Services<typeof opened>>().toEqualTypeOf<
      Matchmaker | Scope.Scope
    >();
    void Effect.flatMap(Effect.all([live, room]), ([host, on]) =>
      host.open(on, {
        channel: "hall",
        entry: Ticket,
        // @ts-expect-error: admit refuses with what the entry describes.
        admit: () => Effect.fail("full"),
      })
    );
    void Effect.flatMap(Effect.all([live, room]), ([host, on]) =>
      host.open(on, {
        channel: "hall",
        // @ts-expect-error: without an entry, admit can't refuse.
        admit: () => Effect.fail({ full: 8 }),
      })
    );
  });
});
