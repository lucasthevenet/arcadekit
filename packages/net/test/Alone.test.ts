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
import { Rng } from "arcadekit/Ecs";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Scheduler,
  Schema,
  Scope,
} from "effect";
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
  where,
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

/** A room that counts in `tries.n` each channel asked of it, opened or not. */
const trying = (room: Room.Room, tries: { n: number }): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.suspend(() => {
      tries.n++;
      return room.channel(name);
    }),
});

/** How many channels are open on the rooms that count them, and the most at once. */
interface Tally {
  open: number;
  most: number;
}

/** A room that counts in `tally` each channel open on it, until it closes. */
const counted = (room: Room.Room, tally: Tally): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.tap(room.channel(name), () =>
      Effect.andThen(
        Effect.sync(() => {
          tally.open++;
          tally.most = Math.max(tally.most, tally.open);
        }),
        Effect.addFinalizer(() =>
          Effect.sync(() => {
            tally.open--;
          })
        )
      )
    ),
});

/**
 * A room whose channels take `turns` turns of the scheduler to open, as a
 * socket's might, with `opening.now` true meanwhile.
 */
const tardy = (
  room: Room.Room,
  turns: number,
  opening: { now: boolean }
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.andThen(
      Effect.andThen(
        Effect.sync(() => {
          opening.now = true;
        }),
        Effect.repeat(Effect.yieldNow, { times: turns })
      ),
      Effect.ensuring(
        room.channel(name),
        Effect.sync(() => {
          opening.now = false;
        })
      )
    ),
});

/** Runs `effect` one op at a time, each followed by a turn of the scheduler. */
const opByOp = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.provideService(effect, Scheduler.MaxOpsBeforeYield, 1);

/**
 * A room whose channels open once `opens` is open, and close once `closes`
 * is, as a socket may take its time to.
 */
const gated = (
  room: Room.Room,
  opens: Latch.Latch,
  closes: Latch.Latch
): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.andThen(
      opens.await,
      Effect.tap(room.channel(name), () =>
        Effect.addFinalizer(() => closes.await)
      )
    ),
});

/** Lets the fibers forked so far run as far as they can. */
const aWhile = Effect.repeat(Effect.yieldNow, { times: 20 });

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
  frame: Effect.Effect<void> | undefined;
} = { handler: undefined, system: undefined, frame: undefined };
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
const Drawing = System.frame("j/Drawing", function* () {
  const running = during.frame;
  during.frame = undefined;
  if (running !== undefined) {
    yield* running;
  }
});
/** The hallway, whose host shuts it or opens it from a handler or a system. */
const Party = App.define({
  systems: [Calling, Drawing],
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

/** The party begun alone by its host. */
const partyAlone = () =>
  Session.alone(Party, { me: HOST, hz: HZ, hashEvery: 1 }).pipe(
    Seed.withSeed(5)
  );

/** The connection of the host of the party, begun alone or on a room. */
type PartyHost = Omit<Effect.Success<ReturnType<typeof partyAlone>>, "tick"> &
  Pick<Host, "tick">;

/** The party begun alone by its host, opened on "hall" of `room`, and ada in it. */
const party = Effect.fnUntraced(function* (hub: Hub.Hub, room?: Room.Room) {
  const host = yield* partyAlone();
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
    "opens nothing when a handler of a tick played alone opens it and shuts it, and opens before its next tick runs what a handler opens, which room says at once",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const tally: Tally = { open: 0, most: 0 };
        const room = counted(yield* hub.join(HOST), tally);
        const hall = yield* (yield* hub.join("spy")).channel("hall");
        const host = yield* Session.alone(Party, {
          me: HOST,
          hz: HZ,
          hashEvery: 1,
        }).pipe(Seed.withSeed(5));
        yield* stroll(hub, host, [], 5);
        const said: (Room.Room | undefined)[] = [];
        const saying = Effect.sync(() => said.push(host.room));
        during.handler = Effect.andThen(
          Effect.andThen(host.open(room, { channel: "hall" }), saying),
          Effect.andThen(host.shut, saying)
        );
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(said).toEqual([room, undefined]);
        expect(yield* host.tick()).toBe(true);
        expect(tally.most).toBe(0);
        hub.step();
        expect(yield* hall.receive()).toEqual([]);
        during.handler = Effect.andThen(
          host.open(room, { channel: "hall" }),
          saying
        );
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(said).toEqual([room, undefined, room]);
        // The tick the handler ran on used no channel, and opened none.
        expect(tally.open).toBe(0);
        const opened: number[] = [];
        during.system = Effect.sync(() => opened.push(tally.open));
        expect(yield* host.tick()).toBe(true);
        expect(opened).toEqual([1]);
        expect(host.room).toBe(room);
        hub.step();
        expect(notices(yield* hall.receive())).toEqual([{ joined: HOST }]);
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
              const aloneTo: {
                readonly to: string;
                readonly bytes: Uint8Array;
              }[] = [];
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
    "ends the tick a handler closes it in when it is played alone, and dies on each tick after, or dies on that tick too when a frame opened it before",
    () =>
      Effect.gen(function* () {
        for (const toBe of [false, true]) {
          const hub = Hub.make({ delay: 1 });
          const host = yield* partyAlone();
          yield* host.tick();
          if (toBe) {
            during.frame = host.open(yield* hub.join(HOST), {
              channel: "hall",
            });
            yield* host.app.frame();
          }
          during.handler = host.close;
          yield* host.app.enqueue(Call);
          const closing = yield* Effect.exit(host.tick());
          expect(Exit.isSuccess(closing)).toBe(!toBe);
          expect(host.room).toBeUndefined();
          for (let after = 0; after < 2; after++) {
            expect(yield* thrown(yield* Effect.exit(host.tick()))).toThrow(
              'The connection of "arena" was used after it was closed'
            );
          }
        }
      }).pipe(Effect.scoped)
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

describe("a game opened, shut, left and let go by calls that take turns", () => {
  it.effect(
    "shuts in its turn when another fiber shuts it and lets its room go at any point of a tick, which runs whole, and opens again on another room",
    () =>
      Effect.gen(function* () {
        const when = new Set<string>();
        // A tick yields some 70 times, each op its own.
        for (let yields = 0; yields < 90; yields++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const held = yield* Scope.make();
              const { ada, host } = yield* party(
                hub,
                yield* Scope.provide(hub.join(HOST), held)
              );
              // The party's scope, as the guide sketches it: shut, then
              // let the room go.
              const other = yield* Effect.forkChild(
                Effect.andThen(
                  Effect.repeat(Effect.yieldNow, { times: yields }),
                  Effect.andThen(host.shut, Scope.close(held, Exit.void))
                ),
                { startImmediately: false }
              );
              hub.step();
              expect(yield* opByOp(host.tick())).toBe(true);
              // A tick after the shut runs alone, and takes ada's player out.
              when.add(
                leaving(host.app.actionLog).length > 0 ? "before" : "after"
              );
              yield* Fiber.join(other);
              expect(host.room).toBeUndefined();
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              yield* stroll(hub, host, [], 2);
              const elsewhere = Hub.make({ delay: 1 });
              yield* host.open(yield* elsewhere.join(HOST), {
                channel: "hall",
              });
              yield* graced(elsewhere, host, "hall");
            })
          );
        }
        expect(when).toEqual(new Set(["before", "after"]));
      }),
    60_000
  );

  it.effect(
    "lets go of its peers when shut after its room was let go, and opens again on another room",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const held = yield* Scope.make();
        const { host } = yield* party(
          hub,
          yield* Scope.provide(hub.join(HOST), held)
        );
        yield* Scope.close(held, Exit.void);
        yield* host.shut;
        expect(host.room).toBeUndefined();
        expect(host.peers).toEqual([HOST]);
        yield* stroll(hub, host, [], 1);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        const elsewhere = Hub.make({ delay: 1 });
        yield* host.open(yield* elsewhere.join(HOST), { channel: "hall" });
        yield* graced(elsewhere, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "dies on the tick a handler shuts it and lets its room go in, as any channel used after its room is let go does, and is opened, shut and opened again after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const held = yield* Scope.make();
        const { host } = yield* party(
          hub,
          yield* Scope.provide(hub.join(HOST), held)
        );
        during.handler = Effect.andThen(
          host.shut,
          Scope.close(held, Exit.void)
        );
        yield* host.app.enqueue(Call);
        hub.step();
        expect(yield* thrown(host.tick())).toThrow(
          'The channel "hall" was used after its room'
        );
        expect(host.room).toBeUndefined();
        expect(host.peers).toEqual([HOST]);
        yield* stroll(hub, host, [], 2);
        yield* host.shut;
        const second = Hub.make({ delay: 1 });
        yield* host.open(yield* second.join(HOST), { channel: "hall" });
        yield* graced(second, host, "hall");
        expect(
          yield* thrown(
            host.open(yield* Hub.make().join(HOST), { channel: "porch" })
          )
        ).toThrow("is open to others already");
        yield* host.shut;
        expect(host.room).toBeUndefined();
        const third = Hub.make({ delay: 1 });
        yield* host.open(yield* third.join(HOST), { channel: "hall" });
        yield* graced(third, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "opens one channel when two fibers open it at once, on two rooms or on two channels of one, and the other open dies as it is open already",
    () =>
      Effect.gen(function* () {
        const first = new Set<number>();
        for (const rooms of [1, 2]) {
          // The first waits `lead` turns, and the second 20.
          for (let lead = 0; lead < 40; lead++) {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const tally: Tally = { open: 0, most: 0 };
                const host = yield* begun();
                yield* host.tick();
                const one = counted(
                  yield* Hub.make({ delay: 1 }).join(HOST),
                  tally
                );
                const two =
                  rooms === 1
                    ? one
                    : counted(yield* Hub.make({ delay: 1 }).join(HOST), tally);
                const asked = [
                  { room: one, channel: "hall", waits: lead },
                  { room: two, channel: "porch", waits: 20 },
                ];
                const opens = yield* Effect.forEach(
                  asked,
                  ({ channel, room, waits }) =>
                    Effect.forkChild(
                      Effect.exit(
                        opByOp(
                          Effect.andThen(
                            Effect.repeat(Effect.yieldNow, { times: waits }),
                            host.open(room, { channel })
                          )
                        )
                      ),
                      { startImmediately: false }
                    )
                );
                const exits = yield* Effect.forEach(opens, Fiber.join);
                const opened = exits.findIndex(Exit.isSuccess);
                expect(exits.filter(Exit.isSuccess)).toHaveLength(1);
                expect(yield* thrown(exits[1 - opened]!)).toThrow(
                  `is open to others already, on the channel "${asked[opened]!.channel}"`
                );
                expect(host.room).toBe(asked[opened]!.room);
                expect(tally).toEqual({ open: 1, most: 1 });
                first.add(opened);
                yield* host.shut;
                expect(tally.open).toBe(0);
              })
            );
          }
        }
        expect(first).toEqual(new Set([0, 1]));
      })
  );

  it.effect(
    "is shut after both when another fiber shuts it as an open from another fiber opens its channel, and open or shut by which took its turn first otherwise",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 40; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const tally: Tally = { open: 0, most: 0 };
              const opening = { now: false };
              const host = yield* begun();
              yield* host.tick();
              const room = counted(
                tardy(yield* Hub.make({ delay: 1 }).join(HOST), 10, opening),
                tally
              );
              let asked = "";
              const opener = yield* Effect.forkChild(
                opByOp(host.open(room, { channel: "hall" })),
                { startImmediately: false }
              );
              const shutter = yield* Effect.forkChild(
                opByOp(
                  Effect.andThen(
                    Effect.repeat(Effect.yieldNow, { times: lead }),
                    Effect.suspend(() => {
                      // Before the open opened its channel, as it did, or after.
                      asked = opening.now
                        ? "as it opens"
                        : tally.open === 0
                          ? "before"
                          : "after";
                      return host.shut;
                    })
                  )
                ),
                { startImmediately: false }
              );
              yield* Fiber.join(opener);
              yield* Fiber.join(shutter);
              seen.add(asked);
              // A shut asked before the open opened anything takes its
              // turn before the open or after it.
              if (asked === "before") {
                expect(tally.open).toBe(host.room === room ? 1 : 0);
              } else {
                expect(host.room).toBeUndefined();
                expect(tally.open).toBe(0);
              }
              expect(tally.most).toBe(1);
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "as it opens", "after"]));
      })
  );

  it.effect(
    "opens once the shut has closed its channel when another fiber opens it as a shut from another closes it, and dies as it is open already before the shut",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        // Each of the first yields, where the shut takes its turn.
        for (let lead = 0; lead < 600; lead += lead < 24 ? 1 : 12) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              // Its count goes down once the channel is let go.
              const room = slow(counted(yield* hub.join(HOST), tally), 10);
              const { ada, host } = yield* party(hub, room);
              const shutter = yield* Effect.forkChild(
                opByOp(
                  Effect.andThen(
                    Effect.repeat(Effect.yieldNow, { times: 5 }),
                    host.shut
                  )
                ),
                { startImmediately: false }
              );
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              // Whether the shut has not begun, closes the channel, or is done.
              const asked =
                host.room !== undefined
                  ? "open"
                  : tally.open === 1
                    ? "closing"
                    : "shut";
              const opened = yield* Effect.exit(
                host.open(room, { channel: "hall" })
              );
              yield* Fiber.join(shutter);
              seen.add(asked);
              expect(tally.most).toBe(1);
              expect(yield* failing(hub, ada, 2)).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              if (asked === "open") {
                expect(yield* thrown(opened)).toThrow(
                  "is open to others already"
                );
                expect(host.room).toBeUndefined();
                expect(tally.open).toBe(0);
                return;
              }
              expect(Exit.isSuccess(opened)).toBe(true);
              expect(host.room).toBe(room);
              expect(tally.open).toBe(1);
              yield* graced(hub, host, "hall");
            })
          );
        }
        expect(seen).toEqual(new Set(["open", "closing", "shut"]));
      }),
    30_000
  );

  it.effect(
    "opens nothing after its leave when a handler shut it and asked to open it on another room as another fiber left",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 120; lead += 3) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join(HOST);
              const { host } = yield* party(hub, room);
              const tally: Tally = { open: 0, most: 0 };
              const events: string[] = [];
              const there = opening(
                counted(yield* Hub.make({ delay: 1 }).join(HOST), tally),
                () => events.push("opened")
              );
              during.handler = Effect.andThen(
                host.shut,
                host.open(there, { channel: "hall" })
              );
              yield* host.app.enqueue(Call);
              const leaver = yield* Effect.forkChild(
                Effect.andThen(
                  Effect.repeat(Effect.yieldNow, { times: lead }),
                  Effect.andThen(
                    host.leave,
                    Effect.sync(() => events.push("left"))
                  )
                ),
                { startImmediately: false }
              );
              hub.step();
              // A tick after the leave runs nothing, its handler included.
              const ran = yield* opByOp(host.tick());
              yield* Fiber.join(leaver);
              during.handler = undefined;
              seen.add(events.join());
              expect(events.at(-1)).toBe("left");
              expect(host.room).toBe(ran ? there : room);
              expect(tally.open).toBe(ran ? 1 : 0);
              expect(
                yield* thrown(host.open(there, { channel: "porch" }))
              ).toThrow("ended when its host left it with leave");
            })
          );
        }
        expect(seen).toEqual(new Set(["left", "opened,left"]));
      })
  );

  it.effect(
    "dies as the tick ends when a handler opens it on a room that has the channel open already, after the tick's farewell, and plays alone after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const { ada, host } = yield* party(hub);
        const elsewhere = Hub.make({ delay: 1 });
        const there = yield* elsewhere.join(HOST);
        yield* there.channel("hall");
        during.handler = Effect.andThen(
          host.shut,
          host.open(there, { channel: "hall" })
        );
        yield* host.app.enqueue(Call);
        expect(yield* thrown(host.tick())).toThrow(
          'The room has a channel named "hall" open already'
        );
        expect(host.room).toBeUndefined();
        expect(yield* failing(hub, ada, 2)).toEqual(
          new Session.Dropped({ peer: "ada", host: HOST })
        );
        yield* stroll(hub, host, [], 2);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        yield* host.open(there, { channel: "porch" });
        yield* graced(elsewhere, host, "porch");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "dies on the tick after the one a handler opens it in, on a room that has the channel open already, or stays shut when another fiber's shut has its turn between the two, and the shut returns",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 80; lead++) {
          // The next tick right after the handler's, or once the shut
          // returned.
          const next = lead % 2 === 1;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const host = yield* partyAlone();
              const elsewhere = Hub.make({ delay: 1 });
              const there = yield* elsewhere.join(HOST);
              yield* there.channel("hall");
              const tries = { n: 0 };
              yield* host.tick();
              const shutter = yield* Effect.forkChild(
                Effect.exit(opByOp(host.shut)),
                { startImmediately: false }
              );
              yield* Effect.repeat(Effect.yieldNow, { times: lead >> 1 });
              during.handler = host.open(trying(there, tries), {
                channel: "hall",
              });
              yield* host.app.enqueue(Call);
              // The handler's own tick opens nothing, and so dies of nothing.
              expect(yield* host.tick()).toBe(true);
              expect(tries.n).toBe(0);
              const after: Exit.Exit<boolean, unknown>[] = [];
              if (next) {
                after.push(yield* Effect.exit(host.tick()));
              }
              expect(Exit.isSuccess(yield* Fiber.join(shutter))).toBe(true);
              if (!next) {
                after.push(yield* Effect.exit(host.tick()));
              }
              const [tick] = after;
              // The shut's own change made after the open, or before it.
              seen.add(Exit.isSuccess(tick!) ? "none" : "next");
              if (Exit.isFailure(tick!)) {
                expect(yield* thrown(tick)).toThrow(
                  'The room has a channel named "hall" open already'
                );
              }
              // A tick dies of each opening tried, and no call does.
              expect(tries.n).toBe(Exit.isSuccess(tick!) ? 0 : 1);
              expect(host.room).toBeUndefined();
              expect(yield* host.tick()).toBe(true);
              expect(tries.n).toBeLessThan(2);
              yield* host.open(there, { channel: "porch" });
              yield* graced(elsewhere, host, "porch");
            })
          );
        }
        expect(seen).toEqual(new Set(["next", "none"]));
      }),
    30_000
  );

  it.effect(
    "is to be open once a handler that opens it and another fiber's shut have both returned, and opens before the tick after the handler's runs, or is shut when the shut's turn came after the open, wherever the shut is as the handler runs",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 120; lead++) {
          // The next tick right after the handler's, or none until both
          // have returned.
          const next = lead % 2 === 1;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const room = counted(yield* hub.join(HOST), tally);
              const host = yield* partyAlone();
              yield* host.tick();
              const shutter = yield* Effect.forkChild(opByOp(host.shut), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead >> 1 });
              during.handler = host.open(room, { channel: "hall" });
              yield* host.app.enqueue(Call);
              expect(yield* host.tick()).toBe(true);
              // The handler's own tick, played alone, opens nothing.
              expect(tally.most).toBe(0);
              const opened: number[] = [];
              if (next) {
                during.system = Effect.sync(() => opened.push(tally.open));
                // Waits for the shut's turn when the shut has it.
                expect(yield* host.tick()).toBe(true);
              }
              yield* Fiber.join(shutter);
              seen.add(host.room === undefined ? "shut" : "open");
              expect(tally.most).toBeLessThan(2);
              if (host.room === undefined) {
                expect(tally.open).toBe(0);
                yield* host.open(room, { channel: "hall" });
              } else {
                // Opened by the tick after the handler's, before it ran, and
                // by no turn of the shut's.
                expect(tally.open).toBe(next ? 1 : 0);
                expect(opened).toEqual(next ? [1] : []);
                expect(yield* host.tick()).toBe(true);
              }
              expect(tally.open).toBe(1);
              yield* graced(hub, host, "hall");
            })
          );
        }
        expect(seen).toEqual(new Set(["open", "shut"]));
      }),
    30_000
  );

  it.effect(
    "shuts as a tick open to others ends when a frame drawn on another fiber shuts it before the tick's turn ends, and before the tick after runs otherwise, and room says so at once",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        const by = new Set<string>();
        for (let lead = 0; !seen.has("after"); lead++) {
          expect(lead).toBeLessThan(5000);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const room = counted(yield* hub.join(HOST), tally);
              const host = yield* partyAlone();
              yield* host.open(room, { channel: "hall" });
              let ticked = false;
              const ticker = yield* Effect.forkChild(
                opByOp(
                  Effect.tap(
                    host.tick(),
                    Effect.sync(() => {
                      ticked = true;
                    })
                  )
                ),
                { startImmediately: false }
              );
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              const after = ticked;
              seen.add(after ? "after" : "while");
              // The tick runs its game whole, between two of the frame's.
              during.frame = host.shut;
              yield* host.app.frame();
              expect(host.room).toBeUndefined();
              // The frame, the game's own code, closes no channel itself.
              expect(tally.open).toBe(1);
              expect(yield* Fiber.join(ticker)).toBe(true);
              if (lead === 0) {
                expect(tally.open).toBe(0);
              }
              if (after) {
                expect(tally.open).toBe(1);
              }
              by.add(tally.open === 0 ? "the tick" : "the next");
              const ran: number[] = [];
              during.system = Effect.sync(() => ran.push(tally.open));
              expect(yield* host.tick()).toBe(true);
              // Shut before the tick after ran, at the latest.
              expect(ran).toEqual([0]);
              expect(tally.open).toBe(0);
              expect(host.room).toBeUndefined();
            })
          );
        }
        expect(seen).toEqual(new Set(["while", "after"]));
        expect(by).toEqual(new Set(["the tick", "the next"]));
      }),
    30_000
  );

  it.effect(
    "closes once the tick in flight has ended when another fiber closes it as a tick open to others runs, and the tick ends whole",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; !seen.has("after"); lead++) {
          expect(lead).toBeLessThan(5000);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const room = counted(yield* hub.join(HOST), tally);
              const host = yield* partyAlone();
              yield* host.open(room, { channel: "hall" });
              const ticker = yield* Effect.forkChild(opByOp(host.tick()), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              const done = ticker.pollUnsafe() !== undefined;
              yield* host.close;
              expect(tally.open).toBe(0);
              // The tick ends whole before the close, or dies as closed
              // after it, and never in the middle.
              const ticked = yield* Fiber.await(ticker);
              if (Exit.isSuccess(ticked)) {
                seen.add(done ? "after" : "while");
                expect(ticked.value).toBe(true);
                return;
              }
              seen.add("before");
              expect(yield* thrown(ticked)).toThrow(
                'The connection of "arena" was used after it was closed'
              );
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "while", "after"]));
      }),
    30_000
  );

  it.effect(
    "dies as closed on a tick open to others that waits for its turn as another fiber closes it, or ticks before the close",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; !seen.has("after"); lead++) {
          expect(lead).toBeLessThan(5000);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* partyAlone();
              yield* host.open(yield* hub.join(HOST), { channel: "hall" });
              const closer = yield* Effect.forkChild(opByOp(host.close), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              // The close lets go of the room as it closes the connection.
              const closed = host.room === undefined;
              const ticked = yield* Effect.exit(host.tick());
              yield* Fiber.join(closer);
              if (Exit.isSuccess(ticked)) {
                seen.add("before");
                return;
              }
              seen.add(closed ? "after" : "waited");
              expect(yield* thrown(ticked)).toThrow(
                'The connection of "arena" was used after it was closed'
              );
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "waited", "after"]));
      }),
    30_000
  );

  it.effect(
    "opens whole or not at all when the fiber that opens it is interrupted at any point, and opens again after",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 90; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const opening = { now: false };
              const room = counted(
                tardy(yield* hub.join(HOST), 10, opening),
                tally
              );
              const host = yield* partyAlone();
              yield* host.tick();
              const opener = yield* Effect.forkChild(
                opByOp(host.open(room, { channel: "hall" })),
                { startImmediately: false }
              );
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              seen.add(
                opening.now
                  ? "opening"
                  : host.room === undefined
                    ? "before"
                    : "opened"
              );
              yield* Fiber.interrupt(opener);
              expect(tally.open).toBe(host.room === room ? 1 : 0);
              if (host.room === undefined) {
                yield* host.open(room, { channel: "hall" });
              }
              yield* graced(hub, host, "hall");
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "opening", "opened"]));
      }),
    30_000
  );

  it.effect(
    "shuts when an admit shuts it, which the shut interrupts, and opens again after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const tally: Tally = { open: 0, most: 0 };
        const room = counted(yield* hub.join(HOST), tally);
        const host = yield* begun();
        let shut: Exit.Exit<void> | undefined;
        yield* host.open(room, {
          channel: "hall",
          admit: () =>
            Effect.andThen(
              Effect.onExit(host.shut, (exit) =>
                Effect.sync(() => {
                  shut = exit;
                })
              ),
              Effect.never
            ),
        });
        const asking = yield* Effect.forkChild(
          Effect.exit(coming(hub, "grace", { ahead: 0 }))
        );
        while (shut === undefined) {
          yield* stroll(hub, host, [], 1);
        }
        yield* stroll(hub, host, [], 2);
        expect(host.room).toBeUndefined();
        expect(tally.open).toBe(0);
        expect(failure(yield* Fiber.join(asking))).toEqual(
          new Session.JoinRefused({ host: HOST, refusal: undefined })
        );
        yield* host.open(room, { channel: "porch" });
        const [again] = yield* until(
          hub,
          [tapping(host)],
          [coming(hub, "ada", { channel: "porch", ahead: 0 })]
        );
        expect(Exit.isSuccess(again!.exit)).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "lets a call that waits for its turn go at once when it is interrupted, and passes the turn on as the call that has it ends",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const opens = Latch.makeUnsafe(false);
        const room = gated(
          yield* hub.join(HOST),
          opens,
          Latch.makeUnsafe(true)
        );
        // The open has its turn as its channel waits to open.
        const opening = yield* Effect.forkChild(
          host.open(room, { channel: "hall" })
        );
        yield* aWhile;
        const shutting = yield* Effect.forkChild(host.shut);
        yield* aWhile;
        // Interrupted as it waits for its turn, it goes, and shuts nothing.
        yield* Fiber.interrupt(shutting);
        const ticking = yield* Effect.forkChild(host.tick());
        yield* aWhile;
        expect(ticking.pollUnsafe()).toBeUndefined();
        yield* opens.open;
        yield* Fiber.join(opening);
        expect(yield* Fiber.join(ticking)).toBe(true);
        expect(host.room).toBe(room);
        yield* stroll(hub, host, [], 2);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "waits with a tick open to others for another fiber's close as its channel waits to close, and the tick dies as the connection is closed",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const closes = Latch.makeUnsafe(false);
        yield* host.open(
          gated(yield* hub.join(HOST), Latch.makeUnsafe(true), closes),
          { channel: "hall" }
        );
        yield* stroll(hub, host, [], 2);
        const closing = yield* Effect.forkChild(host.close);
        yield* aWhile;
        const ticking = yield* Effect.forkChild(Effect.exit(host.tick()));
        yield* aWhile;
        expect(ticking.pollUnsafe()).toBeUndefined();
        yield* closes.open;
        yield* Fiber.join(closing);
        expect(yield* thrown(yield* Fiber.join(ticking))).toThrow(
          "was used after it was closed"
        );
      }).pipe(Effect.scoped)
  );

  it.effect(
    "gives the turn to the call that waited for it first, and holds it for that call, so a tick that begins as the call's shut waits for its channel to close waits for it, and plays alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* begun();
        const opens = Latch.makeUnsafe(false);
        const closes = Latch.makeUnsafe(false);
        const opening = yield* Effect.forkChild(
          host.open(gated(yield* hub.join(HOST), opens, closes), {
            channel: "hall",
          })
        );
        yield* aWhile;
        const shutting = yield* Effect.forkChild(host.shut);
        yield* aWhile;
        yield* opens.open;
        yield* Fiber.join(opening);
        yield* aWhile;
        // The shut has its turn, and its channel waits to close.
        expect(shutting.pollUnsafe()).toBeUndefined();
        const ticking = yield* Effect.forkChild(host.tick());
        yield* aWhile;
        expect(ticking.pollUnsafe()).toBeUndefined();
        yield* closes.open;
        yield* Fiber.join(shutting);
        expect(yield* Fiber.join(ticking)).toBe(true);
        expect(host.room).toBeUndefined();
      }).pipe(Effect.scoped)
  );

  it.effect(
    "dies on a tick that waited for another fiber's shut as its channel waits to close, when a handler on that tick opens it on a room that has the channel open already",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const host = yield* partyAlone();
        const closes = Latch.makeUnsafe(false);
        yield* host.open(
          gated(yield* hub.join(HOST), Latch.makeUnsafe(true), closes),
          { channel: "hall" }
        );
        const elsewhere = Hub.make({ delay: 1 });
        const there = yield* elsewhere.join(HOST);
        yield* there.channel("patio");
        const shutting = yield* Effect.forkChild(host.shut);
        yield* aWhile;
        during.handler = host.open(there, { channel: "patio" });
        yield* host.app.enqueue(Call);
        const ticking = yield* Effect.forkChild(Effect.exit(host.tick()));
        yield* aWhile;
        expect(ticking.pollUnsafe()).toBeUndefined();
        yield* closes.open;
        yield* Fiber.join(shutting);
        expect(yield* thrown(yield* Fiber.join(ticking))).toThrow(
          'The room has a channel named "patio" open already'
        );
        expect(host.room).toBeUndefined();
        expect(yield* host.tick()).toBe(true);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "keeps the turn of a tick that runs as another tick that waits for it is interrupted, so a tick after waits for it too, and its peer hears each turn once",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 80; lead += 4) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const { host, ada } = yield* party(hub);
              // The first has its turn as it goes on one op at a time.
              const first = yield* Effect.forkChild(opByOp(host.tick()), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              const second = yield* Effect.forkChild(host.tick());
              yield* Effect.yieldNow;
              yield* Fiber.interrupt(second);
              const waited = Exit.isFailure(second.pollUnsafe()!);
              seen.add(waited ? "waited" : "ticked");
              const third = yield* Effect.forkChild(Effect.exit(host.tick()));
              expect(yield* Fiber.join(first)).toBe(true);
              expect(yield* Fiber.join(third)).toEqual(Exit.succeed(true));
              yield* stroll(hub, host, [ada], 2);
              yield* level(hub, host, [ada]);
              const { tick, hash } = yield* where(host);
              expect(yield* where(ada)).toMatchObject({
                tick,
                hash,
                drifted: undefined,
              });
            })
          );
        }
        expect(seen).toEqual(new Set(["waited", "ticked"]));
      }),
    30_000
  );

  it.effect(
    "passes the turn on to the next that waits when the call it wakes is interrupted, wherever that call is",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; lead < 40; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const host = yield* partyAlone();
              const opens = Latch.makeUnsafe(false);
              const room = gated(
                yield* hub.join(HOST),
                opens,
                Latch.makeUnsafe(true)
              );
              const opening = yield* Effect.forkChild(
                host.open(room, { channel: "hall" })
              );
              yield* aWhile;
              // Woken, the shut goes on one op at a time.
              const shutting = yield* Effect.forkChild(opByOp(host.shut));
              yield* aWhile;
              const ticking = yield* Effect.forkChild(host.tick());
              yield* aWhile;
              yield* opens.open;
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              yield* Fiber.interrupt(shutting);
              yield* Fiber.join(opening);
              expect(yield* Fiber.join(ticking)).toBe(true);
              seen.add(host.room === undefined ? "shut" : "open");
              expect([undefined, room]).toContain(host.room);
              if (host.room === undefined) {
                yield* host.open(room, { channel: "hall" });
              }
              yield* graced(hub, host, "hall");
            })
          );
        }
        expect(seen).toEqual(new Set(["open", "shut"]));
      }),
    30_000
  );

  it.effect(
    "opens before the tick after the one a handler, a system or a frame opens it in, on a room whose channels take turns of the scheduler to open and to close, and shuts, closes and ticks after, opened yet or not",
    () =>
      Effect.gen(function* () {
        for (const from of ["handler", "system", "frame"] as const) {
          for (const then of ["shut", "close", "tick"] as const) {
            for (const opened of [false, true]) {
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const hub = Hub.make({ delay: 1 });
                  const tally: Tally = { open: 0, most: 0 };
                  const asked = { now: false };
                  const room = slow(
                    tardy(counted(yield* hub.join(HOST), tally), 3, asked),
                    3
                  );
                  const host = yield* partyAlone();
                  yield* host.tick();
                  during[from] = host.open(room, { channel: "hall" });
                  if (from === "handler") {
                    yield* host.app.enqueue(Call);
                  }
                  if (from === "frame") {
                    yield* host.app.frame();
                  } else {
                    expect(yield* host.tick()).toBe(true);
                  }
                  // The game's own code ran, asked nothing of the room, and
                  // waited for nothing.
                  expect(during[from]).toBeUndefined();
                  expect(host.room).toBe(room);
                  expect(asked.now).toBe(false);
                  expect(tally.most).toBe(0);
                  if (opened) {
                    expect(yield* host.tick()).toBe(true);
                    expect(tally.open).toBe(1);
                  }
                  if (then === "close") {
                    yield* host.close;
                    expect(tally.open).toBe(0);
                    return;
                  }
                  if (then === "shut") {
                    yield* host.shut;
                    expect(host.room).toBeUndefined();
                    expect(tally.open).toBe(0);
                  }
                  expect(yield* host.tick()).toBe(true);
                  expect(tally.open).toBe(then === "shut" ? 0 : 1);
                  expect(tally.most).toBe(then === "shut" && !opened ? 0 : 1);
                  yield* host.shut;
                  expect(tally.open).toBe(0);
                  yield* host.open(room, { channel: "hall" });
                  yield* graced(hub, host, "hall");
                })
              );
            }
          }
        }
      }),
    30_000
  );

  it.effect(
    "leaves what a frame opens, as another fiber's shut closes its channel, to the next tick, which alone dies of it when the room has the channel open already, and the shut returns",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const tally: Tally = { open: 0, most: 0 };
        const room = slow(counted(yield* hub.join(HOST), tally), 10);
        const there = yield* Hub.make({ delay: 1 }).join(HOST);
        yield* there.channel("hall");
        const tries = { n: 0 };
        const taken = trying(there, tries);
        const host = yield* partyAlone();
        yield* host.open(room, { channel: "hall" });
        yield* host.tick();
        const shutting = yield* Effect.forkChild(Effect.exit(host.shut));
        yield* Effect.yieldNow;
        // The shut has its turn, and waits for its channel to close.
        expect(shutting.pollUnsafe()).toBeUndefined();
        expect(tally.open).toBe(1);
        during.frame = host.open(taken, { channel: "hall" });
        yield* host.app.frame();
        expect(host.room).toBe(taken);
        expect(Exit.isSuccess(yield* Fiber.join(shutting))).toBe(true);
        expect(tally.open).toBe(0);
        expect(tries.n).toBe(0);
        expect(host.room).toBe(taken);
        expect(yield* thrown(yield* Effect.exit(host.tick()))).toThrow(
          'The room has a channel named "hall" open already'
        );
        expect(tries.n).toBe(1);
        expect(host.room).toBeUndefined();
        expect(yield* host.tick()).toBe(true);
        expect(tries.n).toBe(1);
        yield* host.open(room, { channel: "hall" });
        yield* graced(hub, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "gives the turn to calls in the order they came for it: of an open that waits for a shut and another that comes at any point, as the shut closes its channel or once it has, the first opens the game and the other dies as it is open already",
    () =>
      Effect.gen(function* () {
        for (let lead = 0; lead < 60; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const host = yield* partyAlone();
              const closes = Latch.makeUnsafe(false);
              const first = gated(
                yield* Hub.make({ delay: 1 }).join(HOST),
                Latch.makeUnsafe(true),
                closes
              );
              const hub = Hub.make({ delay: 1 });
              const second = yield* hub.join(HOST);
              const third = yield* Hub.make({ delay: 1 }).join(HOST);
              yield* host.open(first, { channel: "hall" });
              const shutting = yield* Effect.forkChild(host.shut);
              yield* aWhile;
              // Woken, the first goes on one op at a time.
              const one = yield* Effect.forkChild(
                Effect.exit(opByOp(host.open(second, { channel: "hall" })))
              );
              yield* aWhile;
              yield* aWhile;
              // The other comes one op at a time: it waits behind the first
              // by the time the shut ends, or comes as the shut ends, with
              // the first woken and yet to take the turn, or after it.
              const other = yield* Effect.forkChild(
                Effect.exit(opByOp(host.open(third, { channel: "hall" }))),
                { startImmediately: false }
              );
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              yield* closes.open;
              yield* Fiber.join(shutting);
              expect(Exit.isSuccess(yield* Fiber.join(one))).toBe(true);
              expect(yield* thrown(yield* Fiber.join(other))).toThrow(
                "is open to others already"
              );
              expect(host.room).toBe(second);
              yield* graced(hub, host, "hall");
            })
          );
        }
      }),
    30_000
  );

  it.effect(
    "plays alone, after the shut that waited before it, a tick that comes at any point as the open the shut waits for ends",
    () =>
      Effect.gen(function* () {
        for (let lead = 0; lead < 60; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const opens = Latch.makeUnsafe(false);
              const room = gated(
                counted(yield* hub.join(HOST), tally),
                opens,
                Latch.makeUnsafe(true)
              );
              const host = yield* partyAlone();
              yield* host.tick();
              const opening = yield* Effect.forkChild(
                host.open(room, { channel: "hall" })
              );
              yield* aWhile;
              // Woken, the shut goes on one op at a time.
              const shutting = yield* Effect.forkChild(opByOp(host.shut));
              yield* aWhile;
              const ran: number[] = [];
              during.system = Effect.sync(() => ran.push(tally.open));
              const ticking = yield* Effect.forkChild(opByOp(host.tick()), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              yield* opens.open;
              yield* Fiber.join(opening);
              yield* Fiber.join(shutting);
              expect(yield* Fiber.join(ticking)).toBe(true);
              // The tick came after the shut, and ran after it.
              expect(ran).toEqual([0]);
              expect(tally.most).toBe(1);
              expect(host.room).toBeUndefined();
            })
          );
        }
      }),
    30_000
  );

  it.effect(
    "opens whole or not at all what a handler opened when the tick that opens it is interrupted at any point, and the tick after is open on it",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; !seen.has("opened"); lead++) {
          expect(lead).toBeLessThan(400);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const asked = { now: false };
              const room = counted(
                tardy(yield* hub.join(HOST), 10, asked),
                tally
              );
              const host = yield* partyAlone();
              yield* host.tick();
              during.handler = host.open(room, { channel: "hall" });
              yield* host.app.enqueue(Call);
              expect(yield* host.tick()).toBe(true);
              const ticking = yield* Effect.forkChild(opByOp(host.tick()), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              if (tally.open === 1) {
                seen.add("opened");
                expect(yield* Fiber.join(ticking)).toBe(true);
                return;
              }
              const opening = asked.now;
              seen.add(opening ? "opening" : "before");
              yield* Fiber.interrupt(ticking);
              // An opening begun is made whole; one not begun may be.
              expect(tally.open).toBeGreaterThanOrEqual(opening ? 1 : 0);
              expect(host.room).toBe(room);
              expect(yield* host.tick()).toBe(true);
              expect(tally.open).toBe(1);
              expect(tally.most).toBe(1);
              yield* graced(hub, host, "hall");
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "opening", "opened"]));
      }),
    30_000
  );

  it.effect(
    "lets go at once of what a room acquired for a channel it then fails to open, and opens on another room after",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const room = yield* hub.join(HOST);
        let acquired = 0;
        const failing: Room.Room = {
          me: room.me,
          get members() {
            return room.members;
          },
          changes: room.changes,
          channel: () =>
            Effect.andThen(
              Effect.acquireRelease(
                Effect.sync(() => acquired++),
                () => Effect.sync(() => acquired--)
              ),
              Effect.die(new Error("The socket of this room won't open"))
            ),
        };
        const host = yield* partyAlone();
        yield* host.tick();
        expect(
          yield* thrown(
            yield* Effect.exit(host.open(failing, { channel: "hall" }))
          )
        ).toThrow("The socket of this room won't open");
        expect(acquired).toBe(0);
        expect(host.room).toBeUndefined();
        during.handler = host.open(failing, { channel: "hall" });
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(yield* thrown(yield* Effect.exit(host.tick()))).toThrow(
          "The socket of this room won't open"
        );
        expect(acquired).toBe(0);
        expect(host.room).toBeUndefined();
        expect(yield* host.tick()).toBe(true);
        yield* host.open(room, { channel: "hall" });
        yield* graced(hub, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "leaves whole or not at all when the tick a handler leaves in is interrupted at any point",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; !seen.has("ticked"); lead++) {
          expect(lead).toBeLessThan(2000);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join(HOST);
              const { ada, host } = yield* party(hub, room);
              let left = false;
              during.handler = Effect.andThen(
                host.leave,
                Effect.sync(() => {
                  left = true;
                })
              );
              yield* host.app.enqueue(Call);
              const ticking = yield* Effect.forkChild(opByOp(host.tick()), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              const done = ticking.pollUnsafe() !== undefined;
              yield* Fiber.interrupt(ticking);
              during.handler = undefined;
              seen.add(done ? "ticked" : left ? "left" : "before");
              let gone: unknown;
              for (let step = 0; step < 3 * HZ && gone === undefined; step++) {
                hub.step();
                yield* Effect.orDie(host.tick());
                gone = failure(yield* Effect.exit(ada.tick()));
                yield* TestClock.adjust(1000 / HZ);
              }
              const again = yield* Effect.exit(
                Effect.andThen(host.shut, host.open(room, { channel: "porch" }))
              );
              if (left) {
                expect(gone).toEqual(
                  new Session.Dropped({ peer: "ada", host: HOST })
                );
                expect(yield* thrown(again)).toThrow(
                  "ended when its host left it with leave"
                );
                return;
              }
              expect(gone).toBeUndefined();
              expect(Exit.isSuccess(again)).toBe(true);
            })
          );
        }
        expect(seen).toEqual(new Set(["before", "left", "ticked"]));
      }),
    60_000
  );

  it.effect(
    "keeps what a frame opens elsewhere as another fiber's open fails on its room, and opens it before the next tick runs",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const room = yield* hub.join(HOST);
        const refused = yield* Hub.make({ delay: 1 }).join(HOST);
        const refusing: Room.Room = {
          me: refused.me,
          get members() {
            return refused.members;
          },
          changes: refused.changes,
          channel: () =>
            Effect.andThen(
              Effect.repeat(Effect.yieldNow, { times: 3 }),
              Effect.die(new Error("The socket of this room won't open"))
            ),
        };
        const host = yield* partyAlone();
        yield* host.tick();
        const opening = yield* Effect.forkChild(
          Effect.exit(host.open(refusing, { channel: "hall" }))
        );
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        // The open has its turn, and waits for its room.
        expect(opening.pollUnsafe()).toBeUndefined();
        expect(host.room).toBe(refusing);
        during.frame = Effect.andThen(
          host.shut,
          host.open(room, { channel: "hall" })
        );
        yield* host.app.frame();
        expect(host.room).toBe(room);
        expect(yield* thrown(yield* Fiber.join(opening))).toThrow(
          "The socket of this room won't open"
        );
        // The open that failed undoes its own asking, and no other.
        expect(host.room).toBe(room);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBe(room);
        yield* graced(hub, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "dies at once on an open of a game that is to be open, as another fiber's open waits for its room, and waits for no turn",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const opens = Latch.makeUnsafe(false);
        // An open that has its turn runs whole: the room opens for it as
        // the test ends, whatever it found.
        yield* Effect.addFinalizer(() => opens.open);
        const room = gated(
          yield* hub.join(HOST),
          opens,
          Latch.makeUnsafe(true)
        );
        const other = yield* Hub.make({ delay: 1 }).join(HOST);
        const host = yield* partyAlone();
        yield* host.tick();
        const opening = yield* Effect.forkChild(
          host.open(room, { channel: "hall" })
        );
        yield* aWhile;
        expect(opening.pollUnsafe()).toBeUndefined();
        const second = yield* Effect.forkChild(
          Effect.exit(host.open(other, { channel: "hall" }))
        );
        yield* aWhile;
        // The first still has the turn: the second didn't wait for it.
        expect(opening.pollUnsafe()).toBeUndefined();
        const died = second.pollUnsafe();
        expect(died).toBeDefined();
        expect(yield* thrown(yield* Fiber.join(second))).toThrow(
          "is open to others already"
        );
        yield* opens.open;
        yield* Fiber.join(opening);
        expect(host.room).toBe(room);
        yield* graced(hub, host, "hall");
      }).pipe(Effect.scoped)
  );

  it.effect(
    "holds the turn for the shut that has it when a call that waits behind another is interrupted at any point: the open that waits first opens once the shut has closed its channel, and never beside it",
    () =>
      Effect.gen(function* () {
        for (let lead = 0; lead < 12; lead++) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const tally: Tally = { open: 0, most: 0 };
              const host = yield* partyAlone();
              yield* host.open(
                slow(
                  counted(yield* Hub.make({ delay: 1 }).join(HOST), tally),
                  20
                ),
                { channel: "hall" }
              );
              const shutting = yield* Effect.forkChild(host.shut);
              yield* Effect.yieldNow;
              const room = counted(yield* hub.join(HOST), tally);
              const opening = yield* Effect.forkChild(
                Effect.exit(host.open(room, { channel: "porch" }))
              );
              yield* Effect.yieldNow;
              const behind = yield* Effect.forkChild(Effect.exit(host.shut));
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              yield* Fiber.interrupt(behind);
              yield* Fiber.join(shutting);
              expect(Exit.isSuccess(yield* Fiber.join(opening))).toBe(true);
              expect(tally.most).toBe(1);
              expect(tally.open).toBe(1);
              expect(host.room).toBe(room);
              yield* graced(hub, host, "porch");
            })
          );
        }
      }),
    30_000
  );

  it.effect(
    "leaves whole or not at all when the fiber that leaves is interrupted at any point: each peer is dropped and nothing opens after, or the game plays on and opens again",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        for (let lead = 0; !seen.has("left"); lead++) {
          expect(lead).toBeLessThan(400);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const room = yield* hub.join(HOST);
              const { ada, host } = yield* party(hub, room);
              const leaving = yield* Effect.forkChild(opByOp(host.leave), {
                startImmediately: false,
              });
              yield* Effect.repeat(Effect.yieldNow, { times: lead });
              const done = leaving.pollUnsafe() !== undefined;
              yield* Fiber.interrupt(leaving);
              const left = yield* Fiber.await(leaving);
              expect(Exit.isSuccess(left)).toBe(done);
              let gone: unknown;
              for (let step = 0; step < 3 * HZ && gone === undefined; step++) {
                hub.step();
                yield* Effect.orDie(host.tick());
                gone = failure(yield* Effect.exit(ada.tick()));
                yield* TestClock.adjust(1000 / HZ);
              }
              const again = yield* Effect.exit(
                Effect.andThen(host.shut, host.open(room, { channel: "porch" }))
              );
              if (gone === undefined) {
                // Not left: its peer plays on, and it opens again.
                seen.add("none");
                expect(done).toBe(false);
                expect(Exit.isSuccess(again)).toBe(true);
                yield* graced(hub, host, "porch");
                return;
              }
              // Left: its peer was told, and nobody comes into it after.
              seen.add(done ? "left" : "whole");
              expect(gone).toEqual(
                new Session.Dropped({ peer: "ada", host: HOST })
              );
              expect(yield* thrown(again)).toThrow(
                "ended when its host left it with leave"
              );
            })
          );
        }
        expect(seen).toEqual(new Set(["none", "whole", "left"]));
      }),
    60_000
  );
});

/** A room the fuzz opens the game on, on its channel, which it may let go or close for good. */
interface Place {
  readonly hub: Hub.Hub;
  readonly room: Room.Room;
  readonly channel: string;
  readonly held: Scope.Closeable;
  readonly socket: { closed: boolean };
  /** Let go or closed for good: nothing opens on it after. */
  over: boolean;
  /** The step the host's socket on it comes back at, once it dropped. */
  back: number | undefined;
}

/** A peer of the fuzz, once its join is done, and whether its game ended. */
interface Guest {
  joined: Exit.Exit<Walker, unknown> | undefined;
  out: boolean;
}

/** What a call dies with, in part, where its docs say it does. */
const ALREADY = "is open to others already";
const ENDED = "ended when its host left it with leave";
const LET_GO = "was used after its room";

/** What `exit` died or failed with, in a line, or undefined when it succeeded. */
const died = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }
  const squashed = Cause.squash(exit.cause);
  return squashed instanceof Error
    ? `${squashed.name}: ${squashed.message}`
    : String(squashed);
};

/**
 * Plays the party, its host begun alone or on a room, and asks at random for
 * an open, a shut, a leave, a close, a room let go or closed for good, a
 * socket that drops, from between ticks, from a handler or a system, or from
 * one or two other fibers as the tick yields after each op. Adds to
 * `problems` each time the host does what its docs say it doesn't: more than
 * one channel open, one open once shut or before the tick after the one its
 * own code opened it in, a `room` other than where the game is to be once each
 * call has returned, or a death they don't name. Peers come
 * to where the game is open, now and then, and each that goes is dropped or
 * away too long. Last, the game is shut, and opened to a peer that ends on
 * the host's world. Adds to `seen` what it asked, and what came of it.
 */
const fuzzed = Effect.fnUntraced(function* (
  seed: number,
  fibers: boolean,
  problems: string[],
  seen: Set<string>
) {
  const scope = yield* Effect.scope;
  const dice = new Rng(seed * 104_729 + (fibers ? 7 : 1));
  const tally: Tally = { open: 0, most: 0 };
  const places: Place[] = [];
  let step = 0;
  const problem = (what: string) =>
    problems.push(
      `seed ${seed}${fibers ? ", with fibers" : ""}, step ${step}: ${what}`
    );
  const place = Effect.fnUntraced(function* () {
    const hub = Hub.make({
      delay: { min: 0, max: 2 },
      seed: seed * 31 + places.length,
    });
    const held = yield* Scope.make();
    const socket = { closed: false };
    const made: Place = {
      hub,
      room: closing(
        counted(yield* Scope.provide(hub.join(HOST), held), tally),
        socket
      ),
      channel: places.length === 0 || dice.int(0, 1) === 0 ? "a" : "b",
      held,
      socket,
      over: false,
      back: undefined,
    };
    places.push(made);
    yield* Scope.addFinalizer(scope, Scope.close(held, Exit.void));
    return made;
  });
  const first = yield* place();
  const onRoom = dice.int(0, 3) === 0;
  const live: PartyHost = onRoom
    ? yield* Session.host(Party, first.room, {
        channel: first.channel,
        hz: HZ,
        hashEvery: 1,
        awayFor: 1000,
      }).pipe(Seed.withSeed(seed))
    : yield* Session.alone(Party, { me: HOST, hz: HZ, hashEvery: 1 }).pipe(
        Seed.withSeed(seed)
      );
  // Where the game is to be, as `room` says, where it is open, and whether
  // its host left: `want` and `at` are the same once each call returned,
  // but for what a handler or a system of a tick played alone opened, which
  // opens before the next tick runs.
  let want = onRoom ? first : undefined;
  let at = want;
  let ended = false;
  const which = (room: Room.Room | undefined) =>
    room === undefined
      ? "none"
      : `${places.findIndex((one) => one.room === room)}`;
  const check = (when: string) => {
    if (live.room !== want?.room) {
      problem(`${when}: room ${which(live.room)}, ${which(want?.room)} asked`);
    }
    if (tally.open !== (at === undefined ? 0 : 1) || tally.most > 1) {
      problem(
        `${when}: ${tally.open} channels open, ${tally.most} at once, on ${which(at?.room)}`
      );
    }
  };
  /** An open, and what it dies with: by the rule when `ruled`, which it then follows. */
  const anOpen = Effect.fnUntraced(function* (ruled: boolean) {
    const open = places.filter(({ over }) => !over);
    const to =
      open.length < 2 || dice.int(0, 4) === 0
        ? yield* place()
        : open[dice.int(0, open.length - 1)]!;
    const asked = { dies: undefined as string | undefined };
    return {
      asked,
      call: Effect.suspend(() => {
        if (ruled) {
          asked.dies = ended ? ENDED : want !== undefined ? ALREADY : undefined;
          want = asked.dies === undefined ? to : want;
        }
        return live.open(to.room, { channel: to.channel, awayFor: 1000 });
      }),
    };
  });
  const aShut = (ruled: boolean) =>
    Effect.suspend(() => {
      if (ruled) {
        want = undefined;
      }
      return live.shut;
    });
  const guests: Guest[] = [];
  for (const steps = dice.int(15, 40); step < steps; step++) {
    const kind = dice.int(0, 99);
    const where = ended
      ? "between"
      : (["between", "handler", "system", "fiber"] as const)[
          dice.int(0, fibers ? 3 : 2)
        ]!;
    const ruled = where !== "fiber";
    let call: Effect.Effect<unknown> | undefined;
    let asked: { dies: string | undefined } | undefined;
    let mayDie: string | undefined;
    let lost: Place | undefined;
    let left = false;
    let label = "";
    if (kind < 35) {
      label = "open";
      ({ asked, call } = yield* anOpen(ruled));
    } else if (kind < 60) {
      label = "shut";
      call = aShut(ruled);
    } else if (kind < 66 && at !== undefined) {
      label = "shut and let go";
      // The guide's sketch: shut, then let the room go.
      const gone = at;
      gone.over = true;
      call = Effect.andThen(aShut(ruled), Scope.close(gone.held, Exit.void));
      mayDie = ruled && where !== "between" ? LET_GO : undefined;
    } else if (kind < 70 && at !== undefined && !onRoom) {
      seen.add("closed for good");
      lost = at;
      lost.over = true;
      lost.socket.closed = true;
      lost.hub.disconnect(HOST);
    } else if (kind < 76 && at !== undefined && at.back === undefined) {
      seen.add("socket dropped");
      at.hub.disconnect(HOST);
      at.back = step + dice.int(1, 10);
    } else if (kind < 78) {
      label = "leave";
      call = Effect.andThen(
        live.leave,
        Effect.sync(() => {
          left = true;
          if (ruled) {
            ended = true;
            want = want === at ? want : undefined;
          }
        })
      );
    } else if (kind === 78) {
      seen.add("close");
      yield* live.close;
      if (tally.open !== 0 || live.room !== undefined) {
        problem(`closed, ${tally.open} channels open, on ${which(live.room)}`);
      }
      return;
    }
    if (call !== undefined) {
      seen.add(`${label} from ${where}`);
    }
    const others: Fiber.Fiber<Exit.Exit<unknown>>[] = [];
    if (call !== undefined && where === "between") {
      const death = died(yield* Effect.exit(call));
      if (
        death !== undefined &&
        !(asked?.dies !== undefined && death.includes(asked.dies))
      ) {
        problem(`a call between ticks died: ${death}`);
      } else if (death !== undefined) {
        seen.add(`${label} from between died as its docs say`);
      } else {
        // An open that dies opens nothing, not even what the game's own
        // code asked for: that is the next tick's to open.
        at = want;
      }
      check("between ticks");
    } else if (call !== undefined && where === "handler") {
      during.handler = Effect.asVoid(call);
      yield* live.app.enqueue(Call);
    } else if (call !== undefined && where === "system") {
      during.system = Effect.asVoid(call);
    } else if (call !== undefined) {
      const calls = [call];
      if (dice.int(0, 3) === 0) {
        calls.push(
          dice.int(0, 1) === 0 ? (yield* anOpen(false)).call : aShut(false)
        );
      }
      for (const one of calls) {
        others.push(
          yield* Effect.forkChild(
            Effect.exit(
              Effect.andThen(
                Effect.repeat(Effect.yieldNow, { times: dice.int(0, 120) }),
                one
              )
            ),
            { startImmediately: false }
          )
        );
      }
    }
    for (const one of places) {
      if (one.back !== undefined && one.back <= step) {
        if (!one.over) {
          one.hub.reconnect(HOST);
        }
        one.back = undefined;
      }
      one.hub.step();
    }
    yield* live.app.enqueue(Tap, { value: 1 });
    // A tick played alone with nothing asked uses no channel, and makes
    // nothing of what its own code asks. Any other first opens what the
    // game's own code asked for, and makes what it asks as it ends.
    const makes = at !== undefined || want !== undefined;
    at = want;
    const death = died(
      yield* Effect.exit(fibers ? opByOp(live.tick()) : live.tick())
    );
    // What the tick didn't run is run by no other.
    during.handler = undefined;
    during.system = undefined;
    if (
      death !== undefined &&
      !(asked?.dies !== undefined && death.includes(asked.dies)) &&
      !(mayDie !== undefined && death.includes(mayDie))
    ) {
      problem(`the tick died: ${death}`);
    } else if (death !== undefined) {
      seen.add(`${label} from ${where} died as its docs say`);
    }
    for (const other of others) {
      const otherDeath = died(yield* Fiber.join(other));
      if (
        otherDeath !== undefined &&
        !otherDeath.includes(ALREADY) &&
        !otherDeath.includes(ENDED)
      ) {
        problem(`another fiber's call died: ${otherDeath}`);
      } else if (otherDeath !== undefined) {
        seen.add("another fiber's call died as its docs say");
      }
    }
    if (others.length > 0) {
      // The call that had its turn last made the game what it is.
      want = places.find(({ room }) => room === live.room);
      ended ||= left;
    }
    if (lost !== undefined && want === lost) {
      want = undefined;
    }
    if (makes || others.length > 0) {
      at = want;
    } else if (want !== undefined) {
      seen.add(`${label} from ${where} left to the next tick`);
    }
    check("after the tick");
    if (at !== undefined && !at.over && dice.int(0, 2) === 0) {
      const guest: Guest = { joined: undefined, out: false };
      guests.push(guest);
      yield* Effect.forkIn(
        Effect.flatMap(
          Effect.exit(partying(at.hub, `p${guests.length}`, at.channel)),
          (joined) =>
            Effect.sync(() => {
              guest.joined = joined;
            })
        ),
        scope
      );
    }
    for (const guest of guests) {
      if (
        guest.out ||
        guest.joined === undefined ||
        Exit.isFailure(guest.joined)
      ) {
        continue;
      }
      seen.add("a peer came in");
      const ticked = yield* Effect.exit(guest.joined.value.tick());
      const gone = failure(ticked);
      if (gone !== undefined) {
        seen.add("a peer's game ended");
        guest.out = true;
        if (
          !(
            gone instanceof Session.Dropped ||
            gone instanceof Session.AwayTooLong
          )
        ) {
          problem(`a peer's game ended: ${died(ticked)}`);
        }
      }
    }
    yield* TestClock.adjust(1000 / HZ);
    yield* Effect.yieldNow;
  }
  yield* live.shut;
  const lastTick = died(yield* Effect.exit(live.tick()));
  if (lastTick !== undefined) {
    problem(`the tick after the last shut died: ${lastTick}`);
  }
  at = want = undefined;
  check("shut at last");
  const last = yield* place();
  const opened = yield* Effect.exit(
    Effect.andThen(
      live.open(last.room, { channel: last.channel }),
      graced(last.hub, live, last.channel)
    )
  );
  if (died(opened) !== undefined && !(ended && died(opened)!.includes(ENDED))) {
    problem(`opened at last: ${died(opened)}`);
  } else {
    seen.add(died(opened) === undefined ? "opened at last" : "ended at last");
  }
});

describe("a game opened, shut and left at random", () => {
  it.effect(
    "keeps at most one channel open, and none once shut, says in room where it is to be, dies only where its docs say, and opens to a peer after",
    () =>
      Effect.gen(function* () {
        const problems: string[] = [];
        const seen = new Set<string>();
        for (const fibers of [false, true]) {
          for (let seed = 1; seed <= 60; seed++) {
            yield* Effect.scoped(fuzzed(seed, fibers, problems, seen));
          }
        }
        expect(problems).toEqual([]);
        const asked = ["open", "shut", "shut and let go", "leave"].flatMap(
          (call) =>
            ["between", "handler", "system", "fiber"].map(
              (where) => `${call} from ${where}`
            )
        );
        expect(seen).toEqual(
          new Set([
            ...asked,
            "open from between died as its docs say",
            "open from handler died as its docs say",
            "open from system died as its docs say",
            "open from handler left to the next tick",
            "open from system left to the next tick",
            "shut and let go from handler died as its docs say",
            "shut and let go from system died as its docs say",
            "another fiber's call died as its docs say",
            "closed for good",
            "socket dropped",
            "close",
            "a peer came in",
            "a peer's game ended",
            "opened at last",
            "ended at last",
          ])
        );
      }),
    60_000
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

  it.effect(
    "opens on another room as the tick that finds its room closed for good ends, when a handler shut it and opened it there on that tick",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const socket = { closed: false };
        const { ada, host } = yield* party(
          hub,
          closing(yield* hub.join(HOST), socket)
        );
        const elsewhere = Hub.make({ delay: 1 });
        const there = yield* elsewhere.join(HOST);
        socket.closed = true;
        hub.disconnect(HOST);
        during.handler = Effect.andThen(
          host.shut,
          host.open(there, { channel: "hall" })
        );
        yield* host.app.enqueue(Call);
        expect(yield* host.tick()).toBe(true);
        expect(host.room).toBe(there);
        yield* stroll(elsewhere, host, [], 1);
        expect(leaving(host.app.actionLog)).toEqual([
          { from: "ada", vanished: true },
        ]);
        expect(yield* failing(hub, ada, 3 * HZ)).toEqual(
          new Session.AwayTooLong({ peers: [HOST], awayFor: 2000 })
        );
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
