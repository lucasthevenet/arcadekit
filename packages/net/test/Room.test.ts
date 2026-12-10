import {
  afterEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from "@effect/vitest";
import {
  App,
  Driver,
  Input,
  Plugin,
  Replay,
  Save,
  Seed,
  World,
} from "arcadekit";
import { Effect, Exit, Fiber, Layer, Result, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";

import { thrown } from "../../arcadekit/test/checks.ts";
import {
  CoinGame,
  DELTA,
  Drop,
  HZ,
  NoSuchCoin,
  moves,
  setGlitch,
} from "../../arcadekit/test/coinGame.ts";
import { Drift, Hub, Message, Room, Session } from "../src/index.ts";
import { FRAME } from "../src/Session/frame.ts";
import { players } from "./peers.ts";
import type { Peer } from "./peers.ts";

const message = (from: string, tick: number, value = 0): Message.Message => ({
  from,
  tick,
  actions:
    value === 0 ? [] : [{ name: "ls/Drop", payload: { by: from, value } }],
});

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

/** What a peer said on a channel, as the channel hands it on. */
const said = (from: string, ...values: number[]): Room.Said => ({
  from,
  bytes: bytes(...values),
});

/** The messages among what arrived on a channel, without its notices. */
const messagesIn = (
  arrived: readonly (Room.Said | Message.Notice)[]
): Message.Message[] =>
  arrived.flatMap((one) => {
    if (!("bytes" in one)) {
      return [];
    }
    const decoded = Message.decode(one.bytes);
    return Exit.isSuccess(decoded) ? [decoded.value] : [];
  });

/** A peer whose session is connected to a channel of its room, which steps it. */
interface Seat extends Peer {
  readonly connected: Peer["session"] extends Session.Session<infer E, infer HU>
    ? Session.Connected<E, HU>
    : never;
}

/**
 * Peers of the game, each in the room `join` gives it, playing on the
 * room's channel `"game"`.
 */
const seated = (
  names: readonly string[],
  join: (name: string) => Effect.Effect<Room.Room, never, Scope.Scope>,
  ahead: number | undefined,
  options?: Omit<Session.ConnectOptions, "channel">,
  playing: readonly string[] = names
) =>
  Effect.gen(function* () {
    const seats: Seat[] = [];
    for (const name of names) {
      const source = Input.makeManualSource();
      const session = yield* Session.make(CoinGame, {
        hashEvery: 1,
        me: name,
        others: playing.filter((other) => other !== name),
        hz: HZ,
        ahead: ahead ?? 0,
      }).pipe(Seed.withSeed(5), Effect.provide(Input.layer(source)));
      // Held in the scope of the program, which closes it.
      const connected = yield* Session.connect(session, yield* join(name), {
        ...options,
        channel: "game",
      });
      seats.push({
        name,
        app: session.app,
        world: yield* session.app.read(World),
        session,
        hashes: [],
        source,
        connected,
      });
    }
    return seats;
  });

/** Steps every seat to the same tick, the ones behind first. */
const evened = Effect.fnUntraced(function* (
  hub: Hub.Hub,
  seats: readonly Seat[]
) {
  for (
    let i = 0;
    i < 100 && new Set(seats.map((seat) => seat.app.time.tick)).size > 1;
    i++
  ) {
    hub.step();
    const furthest = Math.max(...seats.map((seat) => seat.app.time.tick));
    for (const seat of seats) {
      if (seat.app.time.tick < furthest) {
        yield* seat.connected.tick();
      }
    }
  }
});

describe("a hub, the network in memory", () => {
  it.effect(
    "carries what a peer says on a channel to every other peer with it open, and not back",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const rooms = yield* Effect.forEach(
          ["ada", "grace", "edsger"],
          (name) => hub.join(name)
        );
        const [ada, grace, edsger] = (yield* Effect.forEach(rooms, (room) =>
          room.channel("duel")
        )) as [Room.Channel, Room.Channel, Room.Channel];
        // Each hears who has the channel open, whichever opened it first.
        expect(yield* ada.receive()).toEqual([
          { joined: "grace" },
          { joined: "edsger" },
        ]);
        expect(yield* grace.receive()).toEqual([
          { joined: "ada" },
          { joined: "edsger" },
        ]);
        expect(yield* edsger.receive()).toEqual([
          { joined: "ada" },
          { joined: "grace" },
        ]);
        expect(rooms[0]!.members).toEqual(["ada", "edsger", "grace"]);
        yield* ada.send(bytes(3, 1));
        yield* ada.send(bytes(4));
        expect(yield* grace.receive()).toEqual([
          said("ada", 3, 1),
          said("ada", 4),
        ]);
        // Taken: asked again, there is nothing.
        expect(yield* grace.receive()).toEqual([]);
        expect(yield* edsger.receive()).toEqual([
          said("ada", 3, 1),
          said("ada", 4),
        ]);
        expect(yield* ada.receive()).toEqual([]);
        expect(hub.inFlight).toBe(0);
      })
  );

  it.effect(
    "keeps what is said on one channel from another, and drops what arrives for a channel a peer doesn't have open",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const ada = yield* hub.join("ada");
        const grace = yield* hub.join("grace");
        const adaDuel = yield* ada.channel("duel");
        const adaChat = yield* ada.channel("chat");
        // Nobody has it open, and nobody hears it.
        yield* adaDuel.send(bytes(1));
        const graceDuel = yield* grace.channel("duel");
        yield* adaDuel.send(bytes(2));
        yield* adaChat.send(bytes(9));
        expect(yield* graceDuel.receive()).toEqual([
          { joined: "ada" },
          said("ada", 2),
        ]);
        const graceChat = yield* grace.channel("chat");
        yield* adaChat.send(bytes(10));
        expect(yield* graceChat.receive()).toEqual([
          { joined: "ada" },
          said("ada", 10),
        ]);
        expect(yield* graceDuel.receive()).toEqual([]);
        expect(yield* adaDuel.receive()).toEqual([{ joined: "grace" }]);
        expect(yield* adaChat.receive()).toEqual([{ joined: "grace" }]);
      })
  );

  it.effect(
    "tells the others when a peer closes a channel, opens it again, and leaves the room",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const ada = yield* hub.join("ada");
        const duel = yield* ada.channel("duel");
        const stay = yield* Scope.make();
        const grace = yield* hub.join("grace").pipe(Scope.provide(stay));
        const first = yield* Scope.make();
        yield* grace.channel("duel").pipe(Scope.provide(first));
        hub.step();
        hub.step();
        expect(yield* duel.receive()).toEqual([{ joined: "grace" }]);
        yield* Scope.close(first, Exit.void);
        hub.step();
        expect(yield* duel.receive()).toEqual([{ left: "grace" }]);
        // The same name is the same conversation, which she comes back to.
        const again = yield* grace.channel("duel").pipe(Scope.provide(stay));
        yield* again.send(bytes(5));
        hub.step();
        expect(yield* duel.receive()).toEqual([
          { joined: "grace" },
          said("grace", 5),
        ]);
        expect(ada.members).toEqual(["ada", "grace"]);
        // Leaving the room leaves the channel, which hears it once.
        yield* Scope.close(stay, Exit.void);
        hub.step();
        expect(yield* duel.receive()).toEqual([{ left: "grace" }]);
        expect(ada.members).toEqual(["ada"]);
      })
  );

  it.effect(
    "opens a channel once per name, and dies when one is used after its scope",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const ada = yield* hub.join("ada");
        yield* ada.channel("duel");
        expect(yield* thrown(ada.channel("duel"))).toThrow(
          /The room has a channel named "duel" open already/u
        );
        const gone = yield* Effect.scoped(ada.channel("chat"));
        expect(yield* thrown(gone.receive())).toThrow(
          /The channel "chat" was used after the scope it was opened in had ended/u
        );
        expect(yield* thrown(gone.send(bytes(1)))).toThrow(
          /The channel "chat" was used after the scope it was opened in had ended/u
        );
        expect(yield* thrown(hub.join("ada"))).toThrow(
          /A peer named "ada" is in the hub's room already/u
        );
      })
  );

  it.effect(
    "gives a name back the moment the peer that had it lets its room go, so it can join again under it at once",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const grace = yield* hub.join("grace");
        for (let i = 0; i < 3; i++) {
          yield* Effect.scoped(hub.join("ada"));
        }
        const ada = yield* hub.join("ada");
        expect(ada.members).toEqual(["ada", "grace"]);
        expect(grace.members).toEqual(["ada", "grace"]);
      })
  );

  it.effect(
    "says who is in the room, and each time that changes, until the room is let go",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const seen: (readonly string[])[] = [];
        const stay = yield* Scope.make();
        const ada = yield* hub.join("ada").pipe(Scope.provide(stay));
        const reading = yield* Effect.forkChild(
          Stream.runForEach(ada.changes, (members) =>
            Effect.sync(() => {
              seen.push(members);
            })
          ),
          { startImmediately: true }
        );
        yield* Effect.yieldNow;
        const visit = yield* Scope.make();
        yield* hub.join("grace").pipe(Scope.provide(visit));
        yield* Effect.yieldNow;
        yield* Scope.close(visit, Exit.void);
        yield* Effect.yieldNow;
        yield* Scope.close(stay, Exit.void);
        yield* Fiber.join(reading);
        expect(seen).toEqual([["ada"], ["ada", "grace"], ["ada"]]);
      })
  );

  it.effect("reaches a peer only from the moment it opens the channel", () =>
    Effect.gen(function* () {
      const hub = Hub.make();
      const ada = yield* (yield* hub.join("ada")).channel("duel");
      yield* ada.send(bytes(0));
      const grace = yield* (yield* hub.join("grace")).channel("duel");
      yield* ada.send(bytes(1));
      expect(yield* grace.receive()).toEqual([
        { joined: "ada" },
        said("ada", 1),
      ]);
    })
  );

  it.effect(
    "keeps what is said on its way for as many steps as its delay",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 2 });
        const ada = yield* (yield* hub.join("ada")).channel("duel");
        const grace = yield* (yield* hub.join("grace")).channel("duel");
        // A step for each to hear the other came, and one for the answers.
        for (let i = 0; i < 4; i++) {
          hub.step();
        }
        expect(yield* grace.receive()).toEqual([{ joined: "ada" }]);
        expect(hub.inFlight).toBe(0);
        yield* ada.send(bytes(0));
        expect(yield* grace.receive()).toEqual([]);
        hub.step();
        yield* ada.send(bytes(1));
        expect(yield* grace.receive()).toEqual([]);
        hub.step();
        expect(yield* grace.receive()).toEqual([said("ada", 0)]);
        expect(hub.inFlight).toBe(1);
        hub.step();
        expect(yield* grace.receive()).toEqual([said("ada", 1)]);
      })
  );

  it.effect(
    "lets what is said overtake what was said before when the delay is a range, the same way for the same seed",
    () =>
      Effect.gen(function* () {
        const run = (seed: number) =>
          Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: { min: 0, max: 6 }, seed });
              const ada = yield* (yield* hub.join("ada")).channel("duel");
              const grace = yield* (yield* hub.join("grace")).channel("duel");
              const order: number[] = [];
              const heard = Effect.map(grace.receive(), (arrived) => {
                for (const one of arrived) {
                  if ("bytes" in one) {
                    order.push(one.bytes[0]!);
                  }
                }
              });
              for (let tick = 0; tick < 40; tick++) {
                yield* ada.send(bytes(tick));
                hub.step();
                yield* heard;
              }
              for (let i = 0; i < 6; i++) {
                hub.step();
                yield* heard;
              }
              return order;
            })
          );
        const order = yield* run(1);
        // Every one arrived, once, and not in the order they were sent.
        expect(order.toSorted((a, b) => a - b)).toEqual(
          Array.from({ length: 40 }, (_, tick) => tick)
        );
        expect(order).not.toEqual(order.toSorted((a, b) => a - b));
        expect(yield* run(1)).toEqual(order);
        expect(yield* run(2)).not.toEqual(order);
      })
  );

  it.effect(
    "brings the others all a peer said before its room was let go, frames a save's pieces fill too, and then that it left",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: { min: 0, max: 4 }, seed: 3 });
        const grace = yield* (yield* hub.join("grace")).channel("duel");
        const leaving = yield* Scope.make();
        const room = yield* hub.join("ada").pipe(Scope.provide(leaving));
        const ada = yield* room.channel("duel");
        for (let i = 0; i < 8; i++) {
          hub.step();
        }
        expect(yield* grace.receive()).toEqual([{ joined: "ada" }]);
        const sent = Array.from({ length: 20 }, (_, i) =>
          new Uint8Array(i % 2 === 0 ? 1 : FRAME).fill(i)
        );
        for (const one of sent) {
          yield* ada.send(one);
        }
        // Let go at once, with all of it on its way.
        yield* Scope.close(leaving, Exit.void);
        const heard: (Room.Said | Message.Notice)[] = [];
        for (let i = 0; i < 6; i++) {
          hub.step();
          heard.push(...(yield* grace.receive()));
        }
        expect(hub.inFlight).toBe(0);
        expect(heard.at(-1)).toEqual({ left: "ada" });
        expect(
          heard
            .slice(0, -1)
            .map((one) => ("bytes" in one ? one.bytes : one))
            .toSorted((a, b) => (a as Uint8Array)[0]! - (b as Uint8Array)[0]!)
        ).toEqual(sent);
      })
  );

  it.effect(
    "loses what is on its way to and from a peer it cuts off, and tells the others, until it comes back",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const [ada, grace, edsger] = (yield* Effect.forEach(
          ["ada", "grace", "edsger"],
          (name) =>
            Effect.flatMap(hub.join(name), (room) => room.channel("duel"))
        )) as [Room.Channel, Room.Channel, Room.Channel];
        for (let i = 0; i < 3; i++) {
          hub.step();
        }
        for (const channel of [ada, grace, edsger]) {
          yield* channel.receive();
        }
        yield* ada.send(bytes(0));
        yield* grace.send(bytes(10));
        hub.disconnect("grace");
        // Gone: ada's words to grace, and grace's to everyone.
        expect(hub.inFlight).toBe(1);
        yield* grace.send(bytes(11));
        yield* ada.send(bytes(1));
        hub.step();
        expect(yield* grace.receive()).toEqual([]);
        expect(yield* ada.receive()).toEqual([{ left: "grace" }]);
        expect(yield* edsger.receive()).toEqual([
          { left: "grace" },
          said("ada", 0),
          said("ada", 1),
        ]);
        hub.reconnect("grace");
        hub.step();
        hub.step();
        // She hears that she lost the others, and that they are on the
        // channel, as they hear she is.
        expect(yield* grace.receive()).toEqual([
          { left: "ada" },
          { left: "edsger" },
          { joined: "ada" },
          { joined: "edsger" },
        ]);
        expect(yield* ada.receive()).toEqual([{ joined: "grace" }]);
        expect(yield* edsger.receive()).toEqual([{ joined: "grace" }]);
        yield* grace.send(bytes(12));
        hub.step();
        expect(yield* ada.receive()).toEqual([said("grace", 12)]);
        // Twice is once, and a peer that never joined is no peer of it.
        hub.reconnect("grace");
        hub.step();
        expect(yield* ada.receive()).toEqual([]);
        expect(() => hub.disconnect("linus")).toThrow(
          /No peer named "linus" is in the hub's room/u
        );
      })
  );

  it.effect(
    "carries what is said to one peer to that peer alone, and a channel answers a peer that came to it alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        const [ada, grace] = (yield* Effect.forEach(["ada", "grace"], (name) =>
          Effect.flatMap(hub.join(name), (room) => room.channel("duel"))
        )) as [Room.Channel, Room.Channel];
        const edsgerRoom = yield* hub.join("edsger");
        for (let i = 0; i < 3; i++) {
          hub.step();
        }
        yield* ada.receive();
        yield* grace.receive();
        expect(hub.inFlight).toBe(0);
        // Edsger opens the channel: ada and grace hear it, and each answers
        // him alone, not the other.
        const edsger = yield* edsgerRoom.channel("duel");
        expect(hub.inFlight).toBe(2);
        hub.step();
        expect(hub.inFlight).toBe(2);
        // He hears them, and answers each of them alone in turn.
        hub.step();
        expect(hub.inFlight).toBe(2);
        hub.step();
        expect(hub.inFlight).toBe(0);
        expect(yield* edsger.receive()).toEqual([
          { joined: "ada" },
          { joined: "grace" },
        ]);
        expect(yield* ada.receive()).toEqual([{ joined: "edsger" }]);
        expect(yield* grace.receive()).toEqual([{ joined: "edsger" }]);
        yield* ada.send(bytes(5), { to: "grace" });
        yield* ada.send(bytes(6));
        // One to grace, and one to each of the others.
        expect(hub.inFlight).toBe(3);
        hub.step();
        expect(yield* grace.receive()).toEqual([
          said("ada", 5),
          said("ada", 6),
        ]);
        expect(yield* edsger.receive()).toEqual([said("ada", 6)]);
        // To a peer who isn't in the room: to nobody.
        yield* ada.send(bytes(7), { to: "linus" });
        expect(hub.inFlight).toBe(0);
      })
  );

  it("refuses a delay that is no number of steps", () => {
    for (const delay of [-1, 1.5, { min: 3, max: 2 }, { min: -1, max: 2 }]) {
      expect(() => Hub.make({ delay })).toThrow(
        /A hub's delay is a whole number of steps/u
      );
    }
  });
});

describe("a room over a wire", () => {
  it.effect(
    "sends what its channels say in envelopes, as bytes, and reads the envelopes for a channel it has open and the text that is a notice",
    () =>
      Effect.gen(function* () {
        const sent: Uint8Array[] = [];
        let deliver: (data: string | Uint8Array) => void = () => {};
        let listening = 0;
        const wire: Room.Wire = {
          send: (sending) => {
            sent.push(sending);
          },
          listen(onData) {
            deliver = onData;
            listening++;
            return () => {
              listening--;
            };
          },
        };
        const opened = yield* Message.encodeEnvelope({
          from: "ada",
          channel: "duel",
          toggles: 1,
        });
        // A wire is listened to in a scope, and no longer once it closes.
        const duel = yield* Effect.scoped(
          Effect.gen(function* () {
            const room = yield* Room.fromWire(wire, { me: "ada" });
            expect(listening).toBe(1);
            const channel = yield* room.channel("duel");
            // Opening it is said to the room.
            expect(sent).toEqual([opened]);
            yield* channel.send(bytes(7));
            expect(sent.at(-1)).toEqual(
              yield* Message.encodeEnvelope({
                from: "ada",
                channel: "duel",
                toggles: 1,
                bytes: bytes(7),
              })
            );
            deliver(
              yield* Message.encodeEnvelope({
                from: "grace",
                channel: "duel",
                toggles: 1,
                bytes: bytes(1),
              })
            );
            // Grace came to the channel, and she alone hears that ada is on it.
            expect(sent).toHaveLength(3);
            expect(sent.at(-1)).toEqual(
              yield* Message.encodeEnvelope({
                from: "ada",
                to: "grace",
                channel: "duel",
                toggles: 1,
              })
            );
            deliver(Message.encodeNotice({ joined: "edsger" }));
            deliver("not a notice");
            deliver(JSON.stringify(message("grace", 2)));
            deliver(bytes(1, 2, 3));
            // A message that is in no envelope, one for a channel ada
            // doesn't have open, and one that says it is her own.
            deliver(yield* Message.encode(message("grace", 0)));
            deliver(
              yield* Message.encodeEnvelope({
                from: "grace",
                channel: "chat",
                toggles: 1,
                bytes: bytes(9),
              })
            );
            deliver(
              yield* Message.encodeEnvelope({
                from: "ada",
                channel: "duel",
                toggles: 1,
                bytes: bytes(8),
              })
            );
            deliver(
              yield* Message.encodeEnvelope({
                from: "grace",
                channel: "duel",
                toggles: 1,
                bytes: bytes(2),
              })
            );
            deliver(Message.encodeNotice({ left: "grace" }));
            // What is none of those is dropped.
            expect(yield* channel.receive()).toEqual([
              { joined: "grace" },
              said("grace", 1),
              said("grace", 2),
              { left: "grace" },
            ]);
            expect(yield* channel.receive()).toEqual([]);
            expect(room.members).toEqual(["ada", "edsger"]);
            return channel;
          })
        );
        expect(listening).toBe(0);
        // The last it said is that ada went from the channel.
        expect(sent.at(-1)).toEqual(
          yield* Message.encodeEnvelope({
            from: "ada",
            channel: "duel",
            toggles: 2,
          })
        );
        // Closed, it says so, in place of a game that waits for ever.
        expect(yield* thrown(duel.receive())).toThrow(
          /The channel "duel" was used after the scope it was opened in had ended/u
        );
        expect(yield* thrown(duel.send(bytes(4)))).toThrow(
          /used after the scope it was opened in had ended/u
        );
      })
  );

  it.effect(
    "drops what a peer said on a channel before it closed it and opened it again, when that arrives last",
    () =>
      Effect.gen(function* () {
        let deliver: (data: string | Uint8Array) => void = () => {};
        const wire: Room.Wire = {
          send: () => {},
          listen(onData) {
            deliver = onData;
            return () => {};
          },
        };
        const room = yield* Room.fromWire(wire, { me: "ada" });
        const duel = yield* room.channel("duel");
        const grace = (toggles: number, ...values: number[]) =>
          Message.encodeEnvelope({
            from: "grace",
            channel: "duel",
            toggles,
            ...(values.length === 0 ? {} : { bytes: bytes(...values) }),
          });
        // Grace opens the channel and says 1, closes it, opens it again and
        // says 2. Her 1 is late, and arrives last.
        deliver(yield* grace(1));
        deliver(yield* grace(2));
        deliver(yield* grace(3, 2));
        deliver(yield* grace(1, 1));
        expect(yield* duel.receive()).toEqual([
          { joined: "grace" },
          { left: "grace" },
          { joined: "grace" },
          said("grace", 2),
        ]);
      })
  );

  it.effect(
    "drops on arrival what was said to another peer, as a wire that reaches every peer brings it",
    () =>
      Effect.gen(function* () {
        let deliver: (data: string | Uint8Array) => void = () => {};
        const wire: Room.Wire = {
          send: () => {},
          listen(onData) {
            deliver = onData;
            return () => {};
          },
        };
        const room = yield* Room.fromWire(wire, { me: "ada" });
        const duel = yield* room.channel("duel");
        const grace = (to: string, value: number) =>
          Message.encodeEnvelope({
            from: "grace",
            to,
            channel: "duel",
            toggles: 1,
            bytes: bytes(value),
          });
        deliver(yield* grace("ada", 1));
        deliver(yield* grace("edsger", 2));
        deliver(yield* grace("ada", 3));
        expect(yield* duel.receive()).toEqual([
          { joined: "grace" },
          said("grace", 1),
          said("grace", 3),
        ]);
      })
  );

  it.effect("dies when a channel is used after its room was let go", () =>
    Effect.gen(function* () {
      const wire: Room.Wire = { send: () => {}, listen: () => () => {} };
      const stay = yield* Scope.make();
      const room = yield* Room.fromWire(wire, { me: "ada" }).pipe(
        Scope.provide(stay)
      );
      const duel = yield* room.channel("duel");
      yield* Scope.close(stay, Exit.void);
      expect(yield* thrown(duel.receive())).toThrow(
        /The channel "duel" was used after its room, a room over a wire, was let go/u
      );
    })
  );
});

describe("a session connected to a channel", () => {
  afterEach(() => {
    setGlitch(undefined);
  });

  it.effect("is handed what arrived, steps, and sends what it has to say", () =>
    Effect.gen(function* () {
      const hub = Hub.make();
      const grace = yield* (yield* hub.join("grace")).channel("game");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [ada] = (yield* seated(
            ["ada"],
            (name) => hub.join(name),
            undefined,
            undefined,
            ["ada", "grace"]
          )) as [Seat];
          yield* ada.app.enqueue(Drop, { by: "ada", value: 4 });
          // It waits for grace, and has said its piece all the same.
          expect(yield* ada.connected.tick()).toBe(false);
          expect(
            messagesIn(yield* grace.receive()).map((sent) => sent.tick)
          ).toEqual([0, 1, 2]);
          for (let tick = 0; tick <= 2; tick++) {
            yield* grace.send(yield* Message.encode(message("grace", tick)));
          }
          expect(yield* ada.connected.tick()).toBe(true);
          expect(yield* ada.connected.tick()).toBe(true);
          expect(yield* ada.connected.tick()).toBe(true);
          expect(ada.app.time.tick).toBe(3);
          expect(moves(ada.app.actionLog)).toHaveLength(1);
          expect(
            messagesIn(yield* grace.receive()).map((sent) => sent.tick)
          ).toEqual([3, 4]);
        })
      );
    })
  );

  it.effect(
    "drops a message that names another player than the one the room vouches for",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        const grace = yield* (yield* hub.join("grace")).channel("game");
        const edsger = yield* hub.join("edsger");
        const [ada] = (yield* seated(
          ["ada"],
          (name) => hub.join(name),
          undefined,
          undefined,
          ["ada", "edsger", "grace"]
        )) as [Seat];
        // Grace speaks for herself, and for edsger, a player who says nothing.
        for (let tick = 0; tick <= 2; tick++) {
          yield* grace.send(yield* Message.encode(message("grace", tick)));
          yield* grace.send(yield* Message.encode(message("edsger", tick)));
        }
        for (let i = 0; i < 3; i++) {
          expect(yield* ada.connected.tick()).toBe(false);
        }
        expect(ada.session.waitingFor).toEqual(["edsger"]);
        // Edsger speaks for himself.
        const game = yield* edsger.channel("game");
        for (let tick = 0; tick <= 2; tick++) {
          yield* game.send(yield* Message.encode(message("edsger", tick)));
        }
        expect(yield* ada.connected.tick()).toBe(true);
      })
  );

  it.effect(
    "keeps peers the same game under a driver, with lockstep and with rollback",
    () =>
      Effect.gen(function* () {
        for (const ahead of [undefined, 8]) {
          const hub = Hub.make({ delay: { min: 0, max: 4 }, seed: 7 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seats = yield* seated(
                ["ada", "grace"],
                (name) => hub.join(name),
                ahead
              );
              const steps = seats.map((seat) =>
                Driver.fixedStep(seat.connected)
              );
              const act = players(11);
              const frame = Effect.fnUntraced(function* (acting: boolean) {
                hub.step();
                for (const [index, seat] of seats.entries()) {
                  if (acting) {
                    yield* act(seat);
                  }
                  yield* steps[index]!(DELTA);
                }
              });
              for (let i = 0; i < 200; i++) {
                yield* frame(true);
              }
              // To rest, and then to the same tick.
              for (let i = 0; i < 30; i++) {
                yield* frame(false);
              }
              const [ada, grace] = seats as [Seat, Seat];
              yield* evened(hub, seats);
              expect(ada.app.time.tick).toBe(grace.app.time.tick);
              expect(ada.app.time.tick).toBeGreaterThan(
                ahead === undefined ? 60 : 200
              );
              expect(ada.world.hash()).toBe(grace.world.hash());
              expect(ada.app.actionLog).toEqual(grace.app.actionLog);
              expect(moves(ada.app.actionLog).length).toBeGreaterThan(30);
              expect(ada.session.drifted).toBeUndefined();
              // Only a game played with rollback goes back.
              expect(ada.session.stats.rewinds > 0).toBe(ahead !== undefined);
              const whole = yield* Replay.record(ada.app);
              const alone = yield* Replay.verify(whole, CoinGame, {
                hashEvery: 1,
              });
              expect((yield* alone.read(World)).hash()).toBe(ada.world.hash());
            })
          );
        }
      })
  );

  it.effect(
    "plays one game with a peer that opens its channel some steps after the other began",
    () =>
      Effect.gen(function* () {
        for (const ahead of [undefined, 8]) {
          const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 4 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              // Grace is in the room, and doesn't have the game's channel
              // open yet.
              const graceRoom = yield* hub.join("grace");
              const [ada] = (yield* seated(
                ["ada"],
                (name) => hub.join(name),
                ahead,
                undefined,
                ["ada", "grace"]
              )) as [Seat];
              const act = players(23);
              for (let i = 0; i < 20; i++) {
                hub.step();
                yield* act(ada);
                yield* ada.connected.tick();
              }
              // Ada began without her, said what she had to, to no one, and
              // waits for her: with rollback, ticks ahead of her.
              expect(ada.app.time.tick > 0).toBe(ahead !== undefined);
              expect(ada.connected.waitingFor).toEqual(["grace"]);
              const [grace] = (yield* seated(
                ["grace"],
                () => Effect.succeed(graceRoom),
                ahead,
                undefined,
                ["ada", "grace"]
              )) as [Seat];
              const seats = [ada, grace];
              for (let i = 0; i < 90; i++) {
                hub.step();
                for (const seat of seats) {
                  if (i < 60) {
                    yield* act(seat);
                  }
                  yield* seat.connected.tick();
                }
              }
              yield* evened(hub, seats);
              expect(grace.app.time.tick).toBe(ada.app.time.tick);
              expect(ada.app.time.tick).toBeGreaterThan(60);
              expect(grace.world.hash()).toBe(ada.world.hash());
              expect(grace.app.actionLog).toEqual(ada.app.actionLog);
              expect(grace.session.drifted).toBeUndefined();
              // What ada did before grace came is in grace's game too.
              const early = moves(grace.app.actionLog).filter(
                (entry) => entry.from === "ada" && entry.tick < 5
              );
              expect(early.length).toBeGreaterThan(0);
            })
          );
        }
      })
  );

  // Two games of a fixed number of frames over a hub in memory, which wait
  // on nothing the test does not step itself. The limit is there to end a
  // hang, not to time the games, which take over 40 s on a busy machine.
  it.effect(
    "plays on to the same game when a peer is cut off and comes back, with what was lost sent again",
    () =>
      Effect.gen(function* () {
        for (const ahead of [undefined, 8]) {
          const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 9 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seats = yield* seated(
                ["ada", "edsger", "grace"],
                (name) => hub.join(name),
                ahead
              );
              const [ada, edsger, grace] = seats as [Seat, Seat, Seat];
              const act = players(13);
              const frame = Effect.fnUntraced(function* (acting: boolean) {
                hub.step();
                for (const seat of seats) {
                  if (acting) {
                    yield* act(seat);
                  }
                  yield* seat.connected.tick();
                }
              });
              for (let i = 0; i < 60; i++) {
                yield* frame(true);
              }
              // Grace's socket drops, with what was on its way to and from it.
              hub.disconnect("grace");
              for (let i = 0; i < 40; i++) {
                yield* frame(true);
              }
              expect(ada.connected.away).toEqual(["grace"]);
              expect(edsger.connected.away).toEqual(["grace"]);
              expect(grace.connected.away).toEqual([]);
              // The others went no further than grace's word allows.
              expect(ada.session.waitingFor).toEqual(["grace"]);
              hub.reconnect("grace");
              for (let i = 0; i < 100; i++) {
                yield* frame(true);
              }
              expect(ada.connected.away).toEqual([]);
              expect(grace.connected.away).toEqual([]);
              for (let i = 0; i < 30; i++) {
                yield* frame(false);
              }
              yield* evened(hub, seats);
              expect(edsger.app.time.tick).toBe(ada.app.time.tick);
              expect(grace.app.time.tick).toBe(ada.app.time.tick);
              expect(ada.app.time.tick).toBeGreaterThan(100);
              for (const seat of [edsger, grace]) {
                expect(seat.world.hash()).toBe(ada.world.hash());
                expect(seat.app.actionLog).toEqual(ada.app.actionLog);
                expect(seat.session.drifted).toBeUndefined();
              }
              expect(moves(ada.app.actionLog).length).toBeGreaterThan(30);
              // Grace's moves are in the game from before, during and after.
              const hers = moves(ada.app.actionLog).filter(
                (entry) => entry.from === "grace"
              );
              expect(hers.length).toBeGreaterThan(10);
              // Once every peer has heard it, nothing is kept.
              for (let i = 0; i < 10; i++) {
                yield* frame(false);
              }
              for (const seat of seats) {
                expect(seat.session.stats.unheard).toBeLessThanOrEqual(
                  seat.session.delay + (ahead ?? 0) + 6
                );
              }
            })
          );
        }
      }),
    { timeout: 600_000 }
  );

  it.effect(
    "fails the tick with the peers that stayed away longer than awayFor",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [ada, grace] = (yield* seated(
              ["ada", "grace"],
              (name) => hub.join(name),
              undefined,
              { awayFor: 1000 }
            )) as [Seat, Seat];
            const frame = Effect.fnUntraced(function* () {
              hub.step();
              yield* ada.connected.tick();
              yield* grace.connected.tick();
            });
            for (let i = 0; i < 10; i++) {
              yield* frame();
            }
            // Back before a second has passed: the wait starts over.
            hub.disconnect("grace");
            for (let i = 0; i < 20; i++) {
              yield* frame();
            }
            hub.reconnect("grace");
            for (let i = 0; i < 40; i++) {
              yield* frame();
            }
            expect(ada.connected.away).toEqual([]);
            hub.disconnect("grace");
            // A second is 30 ticks of 1 / 30: the tick that hears she left,
            // and 29 more.
            for (let i = 0; i < 30; i++) {
              hub.step();
              yield* ada.connected.tick();
            }
            expect(ada.connected.away).toEqual(["grace"]);
            const ticked = yield* Effect.result(ada.connected.tick());
            const thrown = Result.isFailure(ticked)
              ? ticked.failure
              : "it did not throw";
            expect(thrown).toEqual(
              new Session.AwayTooLong({ peers: ["grace"], awayFor: 1000 })
            );
            expect(thrown).toBeInstanceOf(Session.AwayTooLong);
            expect(String(thrown)).toContain(
              "grace stayed away longer than 1000 ms, so the game cannot go on."
            );
          })
        );
      })
  );

  for (const ending of ["its close", "its scope"] as const) {
    it.effect(
      `closes its channel with ${ending}, so the others find a peer that stopped without leave away, then away too long`,
      () =>
        Effect.gen(function* () {
          const hub = Hub.make();
          const rooms: Room.Room[] = [];
          const [ada] = (yield* seated(
            ["ada"],
            (name) =>
              Effect.tap(hub.join(name), (room) =>
                Effect.sync(() => rooms.push(room))
              ),
            undefined,
            { awayFor: 1000 },
            ["ada", "grace"]
          )) as [Seat];
          // Grace stays in the room: only her game stops.
          rooms.push(yield* hub.join("grace"));
          const playing = yield* Scope.make();
          const session = yield* Session.make(CoinGame, {
            me: "grace",
            others: ["ada"],
            hz: HZ,
            ahead: 0,
          }).pipe(
            Seed.withSeed(5),
            Effect.provide(Input.layer(Input.makeManualSource()))
          );
          const grace = yield* Session.connect(session, rooms[1]!, {
            channel: "game",
            awayFor: 1000,
          }).pipe(Scope.provide(playing));
          for (let i = 0; i < 10; i++) {
            hub.step();
            yield* ada.connected.tick();
            yield* grace.tick();
          }
          expect(ada.app.time.tick).toBeGreaterThan(5);
          yield* ending === "its close"
            ? grace.close
            : Scope.close(playing, Exit.void);
          // A second is 30 ticks of 1 / 30: the tick that hears she went,
          // and 29 more.
          for (let i = 0; i < 30; i++) {
            hub.step();
            yield* ada.connected.tick();
          }
          expect(ada.connected.away).toEqual(["grace"]);
          const ticked = yield* Effect.result(ada.connected.tick());
          expect(
            Result.isFailure(ticked) ? ticked.failure : "it did not fail"
          ).toEqual(
            new Session.AwayTooLong({ peers: ["grace"], awayFor: 1000 })
          );
          expect(rooms.map((room) => room.members)).toEqual([
            ["ada", "grace"],
            ["ada", "grace"],
          ]);
          // What is closed says so, and names no channel its user never opened.
          expect(yield* thrown(grace.tick())).toThrow(
            /connection of "grace" was used after it was closed/
          );
          expect(yield* thrown(grace.leave)).toThrow(
            /connection of "grace" was used after it was closed/
          );
        })
    );
  }

  for (const driver of ["run", "start"] as const) {
    it.effect(
      `is closed when the run of Driver.${driver} that made it ends, so the others on its channel hear it went, and its room stays`,
      () =>
        Effect.gen(function* () {
          const hub = Hub.make();
          const display = Driver.makeManualDisplay();
          const grace = yield* (yield* hub.join("grace")).channel("game");
          const room = yield* hub.join("ada");
          // As a game's page makes it: the run's scope holds the connection.
          const making = Effect.gen(function* () {
            const session = yield* Session.make(CoinGame, {
              me: "ada",
              others: ["grace"],
              hz: HZ,
            }).pipe(Seed.withSeed(5));
            return yield* Session.connect(session, room, { channel: "game" });
          });
          const end =
            driver === "run"
              ? Fiber.interrupt(
                  yield* Effect.forkChild(
                    Driver.run(making).pipe(
                      Effect.provideService(Driver.Display, display)
                    ),
                    { startImmediately: true }
                  )
                )
              : (yield* Driver.start(making).pipe(
                  Effect.provideService(Driver.Display, display)
                )).stop;
          yield* TestClock.adjust(0);
          hub.step();
          expect(yield* grace.receive()).toEqual([{ joined: "ada" }]);
          yield* end;
          hub.step();
          expect(yield* grace.receive()).toEqual([{ left: "ada" }]);
          expect(room.members).toEqual(["ada", "grace"]);
        })
    );
  }

  it.effect(
    "sends a stopped session's last word, so that every peer stops",
    () =>
      Effect.gen(function* () {
        // With no delay the second peer finds the difference in the very tick
        // it would have said its own hash in: unless that tick sends as it
        // fails, the first never hears it, and waits.
        for (const delay of [0, { min: 0, max: 3 }]) {
          const hub = Hub.make({ delay, seed: 3 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seats = yield* seated(
                ["ada", "grace"],
                (name) => hub.join(name),
                undefined
              );
              setGlitch({ tick: 9, apps: "all" });
              yield* seats[0]!.app.enqueue(Drop, { by: "ada", value: 1 });
              const stopped = new Map<string, unknown>();
              for (let i = 0; i < 200 && stopped.size < 2; i++) {
                hub.step();
                for (const seat of seats) {
                  const ticked = yield* Effect.result(seat.connected.tick());
                  if (Result.isFailure(ticked)) {
                    stopped.set(seat.name, ticked.failure);
                  }
                }
              }
              // Both, and with the same report.
              expect(stopped.get("ada")).toBeInstanceOf(Drift.Drifted);
              expect(stopped.get("grace")).toBeInstanceOf(Drift.Drifted);
              expect((stopped.get("ada") as Drift.Drifted).hashes).toEqual(
                (stopped.get("grace") as Drift.Drifted).hashes
              );
              setGlitch(undefined);
            })
          );
        }
      })
  );

  // Two games of a fixed number of frames, as above: the limit only ends a
  // hang.
  it.effect(
    "slows the peer whose clock runs fast, so that it neither waits for the other nor runs far ahead",
    () =>
      Effect.gen(function* () {
        const play = (slowed: boolean) =>
          Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make({ delay: 1 });
              const [ada, grace] = (yield* seated(
                ["ada", "grace"],
                (name) => hub.join(name),
                8
              )) as [Seat, Seat];
              // Ada's driver is handed her connection, or one that hides
              // how far ahead she is.
              const fast = Driver.fixedStep(
                slowed
                  ? ada.connected
                  : {
                      hz: ada.connected.hz,
                      tick: ada.connected.tick,
                      frame: ada.connected.frame,
                    }
              );
              const slow = Driver.fixedStep(grace.connected);
              const act = players(17);
              let furthest = 0;
              let waited = 0;
              let lead = 0;
              for (let i = 0; i < 400; i++) {
                hub.step();
                if (i < 350) {
                  yield* act(ada);
                  yield* act(grace);
                }
                // Her clock runs a quarter faster than grace's.
                yield* fast(DELTA * 1.25);
                yield* slow(DELTA);
                if (i >= 100) {
                  furthest = Math.max(
                    furthest,
                    ada.app.time.tick - grace.app.time.tick
                  );
                  lead = Math.max(lead, ada.connected.lead);
                  if (ada.connected.waitingFor.length > 0) {
                    waited++;
                  }
                }
              }
              // Grace finds herself behind as much as ada finds herself ahead.
              expect(grace.connected.lead).toBeLessThanOrEqual(0);
              // To rest, and then to the same tick.
              for (let i = 0; i < 30; i++) {
                hub.step();
                yield* ada.connected.tick();
                yield* grace.connected.tick();
              }
              yield* evened(hub, [ada, grace]);
              expect(ada.app.time.tick).toBe(grace.app.time.tick);
              expect(ada.world.hash()).toBe(grace.world.hash());
              expect(ada.app.actionLog).toEqual(grace.app.actionLog);
              expect(moves(ada.app.actionLog).length).toBeGreaterThan(50);
              return {
                furthest,
                waited,
                lead,
                resimulated: ada.session.stats.resimulated,
              };
            })
          );
        const free = yield* play(false);
        const slowed = yield* play(true);
        // Left to run, ada goes as far ahead as she may, and waits there:
        // 8 ticks past what grace has sent, which is a tick on its way.
        expect(free.lead).toBeGreaterThanOrEqual(4);
        expect(free.furthest).toBeGreaterThanOrEqual(7);
        expect(free.waited).toBeGreaterThan(50);
        // Slowed, she keeps within a few ticks, and never waits.
        expect(slowed.lead).toBeLessThan(3);
        expect(slowed.furthest).toBeLessThanOrEqual(3);
        expect(slowed.waited).toBe(0);
        // And what she runs again when grace's moves come in is less.
        expect(slowed.resimulated).toBeLessThan(free.resimulated);
      }),
    { timeout: 600_000 }
  );

  it.effect(
    "is handed to Driver.run's ready, which reads whom the game waits for, and the run fails by tag with a peer that stayed away or a drift",
    () =>
      Effect.gen(function* () {
        const play = (ending: "away" | "drifted") =>
          Effect.scoped(
            Effect.gen(function* () {
              const hub = Hub.make();
              const display = Driver.makeManualDisplay();
              const [grace] = (yield* seated(
                ["grace"],
                (name) => hub.join(name),
                0,
                { awayFor: 1000 },
                ["ada", "grace"]
              )) as [Seat];
              let online: Seat["connected"] | undefined;
              const fiber = yield* Effect.forkChild(
                Effect.scoped(
                  Effect.gen(function* () {
                    const room = yield* hub.join("ada");
                    const run = yield* Driver.start(
                      Effect.flatMap(
                        Session.make(CoinGame, {
                          hashEvery: 1,
                          me: "ada",
                          others: ["grace"],
                          hz: HZ,
                          ahead: 0,
                        }).pipe(Seed.withSeed(5)),
                        (session) =>
                          Session.connect(session, room, {
                            channel: "game",
                            awayFor: 1000,
                          })
                      )
                    ).pipe(Seed.withSeed(0));
                    online = run.app;
                    return yield* run.join;
                  })
                ).pipe(
                  Effect.catchTags({
                    SessionAwayTooLong: (away) =>
                      Effect.succeed(`${away.peers.join(", ")} stayed away`),
                    DriftDrifted: (drifted) =>
                      Effect.succeed(`drifted at tick ${drifted.tick}`),
                  }),
                  Effect.provideService(Driver.Display, display)
                ),
                { startImmediately: true }
              );
              let now = 0;
              const frame = Effect.fnUntraced(function* (both: boolean) {
                hub.step();
                display.frame(now);
                now += 1000 / HZ;
                if (both) {
                  yield* grace.connected.tick();
                }
              });
              for (let i = 0; i < 10; i++) {
                yield* frame(true);
              }
              expect(online!.app.time.tick).toBeGreaterThan(5);
              expect(online!.waitingFor).toEqual([]);
              if (ending === "drifted") {
                setGlitch({ tick: 15, apps: "all" });
                yield* online!.app.enqueue(Drop, { by: "ada", value: 1 });
                for (let i = 0; i < 20; i++) {
                  yield* Effect.ignore(frame(true));
                }
                setGlitch(undefined);
              } else {
                // Grace says nothing more, and ada waits for her.
                for (let i = 0; i < 5; i++) {
                  yield* frame(false);
                }
                expect(online!.waitingFor).toEqual(["grace"]);
                expect(online!.away).toEqual([]);
                hub.disconnect("grace");
                for (let i = 0; i < 40; i++) {
                  yield* frame(false);
                }
              }
              return yield* Fiber.join(fiber);
            })
          );
        expect(yield* play("away")).toBe("grace stayed away");
        expect(yield* play("drifted")).toMatch(/^drifted at tick \d+$/u);
      })
  );

  it.effect(
    "lets a peer leave: its last message is sent again to a peer whose socket dropped, and the others play on past awayFor",
    () =>
      Effect.gen(function* () {
        for (const ahead of [undefined, 8]) {
          const hub = Hub.make({ delay: { min: 0, max: 3 }, seed: 5 });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const seats = yield* seated(
                ["ada", "edsger", "grace"],
                (name) => hub.join(name),
                ahead,
                { awayFor: 1000 }
              );
              const [ada, edsger, grace] = seats as [Seat, Seat, Seat];
              const act = players(19);
              // A frame of each driver, and of the clock that grace's leave
              // waits on.
              const frame = Effect.fnUntraced(function* (
                stepped: readonly Seat[],
                acting: boolean
              ) {
                hub.step();
                for (const seat of stepped) {
                  if (acting && seat !== grace) {
                    yield* act(seat);
                  }
                  yield* seat.connected.tick();
                }
                yield* TestClock.adjust(1000 / HZ);
              });
              for (let i = 0; i < 40; i++) {
                yield* frame(seats, true);
              }

              // Edsger's socket drops as grace leaves: her last message is
              // lost on its way to him.
              hub.disconnect("edsger");
              yield* grace.app.enqueue(Drop, { by: "grace", value: 77 });
              const leaving = yield* Effect.forkChild(grace.connected.leave, {
                startImmediately: true,
              });
              // Her driver is stopped: what she hears, she hears as she
              // leaves.
              for (let i = 0; i < 10; i++) {
                yield* frame([ada], true);
              }
              // Ada has every message of hers, and edsger none of the last.
              expect(ada.connected.left).toEqual(["grace"]);
              expect(edsger.connected.left).toEqual([]);
              expect(grace.connected.stats.unheard).toBeGreaterThan(0);
              hub.reconnect("edsger");
              // Done once he has heard them, well within awayFor.
              let waited = 10;
              while (leaving.pollUnsafe() === undefined && waited < 30) {
                yield* frame([ada, edsger], true);
                waited++;
              }
              expect(waited).toBeLessThan(20);
              expect(yield* Fiber.join(leaving)).toBe(true);
              expect(edsger.connected.left).toEqual(["grace"]);
              // Her connection closes, and her socket: the relay says she
              // left.
              yield* grace.connected.close;
              hub.disconnect("grace");
              // Four times as long as a peer may be away.
              for (let i = 0; i < 120; i++) {
                yield* frame([ada, edsger], true);
              }
              for (const seat of [ada, edsger]) {
                expect(seat.connected.away).toEqual([]);
                expect(seat.connected.left).toEqual(["grace"]);
              }

              // To rest, and then to the same tick.
              for (let i = 0; i < 30; i++) {
                yield* frame([ada, edsger], false);
              }
              yield* evened(hub, [ada, edsger]);
              expect(edsger.app.time.tick).toBe(ada.app.time.tick);
              expect(edsger.world.hash()).toBe(ada.world.hash());
              expect(edsger.app.actionLog).toEqual(ada.app.actionLog);
              expect(ada.session.drifted).toBeUndefined();
              const parting = moves(ada.app.actionLog).filter(
                (entry) => entry.from === "grace"
              );
              expect(parting.at(-1)).toMatchObject({
                name: "ls/Drop",
                payload: { by: "grace", value: 77 },
              });
              expect(ada.app.time.tick).toBeGreaterThan(
                parting.at(-1)!.tick + 100
              );
            })
          );
        }
      })
  );

  it.effect(
    "lets a peer leave a game of two, and the other plays on alone",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make({ delay: 1 });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [ada, grace] = (yield* seated(
              ["ada", "grace"],
              (name) => hub.join(name),
              undefined,
              { awayFor: 1000 }
            )) as [Seat, Seat];
            const frame = Effect.fnUntraced(function* (
              stepped: readonly Seat[]
            ) {
              hub.step();
              for (const seat of stepped) {
                yield* seat.connected.tick();
              }
              yield* TestClock.adjust(1000 / HZ);
            });
            for (let i = 0; i < 10; i++) {
              yield* frame([ada, grace]);
            }
            const leaving = yield* Effect.forkChild(grace.connected.leave, {
              startImmediately: true,
            });
            // Ada, alone, still says how far she has heard.
            let waited = 0;
            while (leaving.pollUnsafe() === undefined && waited < 30) {
              yield* frame([ada]);
              waited++;
            }
            expect(yield* Fiber.join(leaving)).toBe(true);
            expect(waited).toBeLessThan(10);
            yield* grace.connected.close;
            hub.disconnect("grace");
            const at = ada.app.time.tick;
            for (let i = 0; i < 60; i++) {
              yield* frame([ada]);
            }
            expect(ada.app.time.tick).toBe(at + 60);
            expect(ada.connected.left).toEqual(["grace"]);
            expect(ada.connected.waitingFor).toEqual([]);
            expect(ada.connected.away).toEqual([]);
          })
        );
      })
  );

  it.effect(
    "stops waiting for a peer that does not come back within awayFor, which then waits for the one that left",
    () =>
      Effect.gen(function* () {
        const hub = Hub.make();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const [ada, grace] = (yield* seated(
              ["ada", "grace"],
              (name) => hub.join(name),
              undefined,
              { awayFor: 1000 }
            )) as [Seat, Seat];
            const frame = Effect.fnUntraced(function* (
              stepped: readonly Seat[]
            ) {
              hub.step();
              for (const seat of stepped) {
                yield* seat.connected.tick();
              }
              yield* TestClock.adjust(1000 / HZ);
            });
            for (let i = 0; i < 10; i++) {
              yield* frame([ada, grace]);
            }
            hub.disconnect("ada");
            const leaving = yield* Effect.forkChild(grace.connected.leave, {
              startImmediately: true,
            });
            // Ada is away longer than awayFor, and grace's ticks don't fail
            // for it: she has left.
            for (let i = 0; i < 40; i++) {
              yield* frame([grace]);
            }
            expect(yield* Fiber.join(leaving)).toBe(false);
            expect(grace.connected.away).toEqual(["ada"]);
            // Ada is back once grace is gone, and never heard her last
            // message: she waits for her, as for a peer that went away.
            yield* grace.connected.close;
            hub.reconnect("ada");
            hub.disconnect("grace");
            const ended = new Map<number, unknown>();
            for (let i = 0; i < 40 && ended.size === 0; i++) {
              hub.step();
              const ticked = yield* Effect.result(ada.connected.tick());
              if (Result.isFailure(ticked)) {
                ended.set(i, ticked.failure);
              }
            }
            expect(ada.connected.left).toEqual([]);
            expect([...ended.values()]).toEqual([
              new Session.AwayTooLong({ peers: ["grace"], awayFor: 1000 }),
            ]);
          })
        );
      })
  );

  it.effect("draws the game through the session", () =>
    Effect.gen(function* () {
      const hub = Hub.make();
      const session = yield* Session.make(CoinGame, {
        hashEvery: 1,
        me: "ada",
        others: [],
        hz: HZ,
        ahead: 0,
      }).pipe(Seed.withSeed(5));
      let drawn = 0;
      const connected = yield* Session.connect(
        {
          ...session,
          frame: () =>
            Effect.sync(() => {
              drawn++;
            }),
        },
        yield* hub.join("ada"),
        { channel: "game" }
      );
      yield* Driver.fixedStep(connected)(DELTA);
      expect(drawn).toBe(1);
      expect(session.app.time.tick).toBe(1);
    })
  );

  it.effect(
    "asks for no service, and for the scope it closes its channel in",
    () =>
      Effect.gen(function* () {
        expectTypeOf<
          Effect.Services<ReturnType<typeof Session.connect>>
        >().toEqualTypeOf<Scope.Scope>();
        const hub = Hub.make();
        const room = yield* hub.join("ada");
        const session = yield* Session.make(CoinGame, {
          hashEvery: 1,
          me: "ada",
          others: [],
          hz: HZ,
          ahead: 0,
        }).pipe(Seed.withSeed(5));
        const made = yield* Session.connect(session, room, { channel: "game" });
        expect(yield* made.tick()).toBe(true);
        // A name is one conversation: the session has it open.
        expect(yield* thrown(room.channel("game"))).toThrow(
          /The room has a channel named "game" open already/u
        );
        expect(
          yield* thrown(Session.connect(session, room, { channel: "game" }))
        ).toThrow(/The room has a channel named "game" open already/u);
      })
  );
});

/** A turn of the event loop or two: a channel delivers in its own time. */
const later = (ms = 5): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Waits, a few milliseconds at a time, until something holds. */
const until = async (holds: () => boolean, what: string): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (holds()) {
      return;
    }
    await later(5);
  }
  throw new Error(`timed out waiting until ${what}`);
};

/** Waits, a few milliseconds at a time, until what `holds` runs says it does. */
const waitUntil = <E>(
  holds: Effect.Effect<boolean, E>,
  what: string
): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (let i = 0; i < 400; i++) {
      if (yield* Effect.orDie(holds)) {
        return;
      }
      yield* Effect.promise(() => later(5));
    }
    return yield* Effect.die(new Error(`timed out waiting until ${what}`));
  });

/** A session connected to a channel, whose game's systems fail with `NoSuchCoin`, as a type. */
declare const failing: Session.Connected<NoSuchCoin>;
declare const room: Room.Room;

describe("a session connected to a channel, as a type", () => {
  it("is run by Driver.run, which fails with what its tick fails with, each by its tag", () => {
    const run = () =>
      Driver.run(Effect.succeed(failing)).pipe(Seed.withSeed(0));
    expectTypeOf<Effect.Error<ReturnType<typeof run>>>().toEqualTypeOf<
      | NoSuchCoin
      | Drift.Unlike
      | Drift.Drifted
      | Save.Refused
      | Session.AwayTooLong
      | Room.Closed
    >();
  });

  it("is run by Driver.run, which carries in its error type every way a game of several peers ends", () => {
    const online = () =>
      Driver.run(
        Effect.flatMap(
          Session.make(CoinGame, {
            me: "ada",
            others: ["grace"],
            hz: HZ,
          }).pipe(Seed.withSeed(5)),
          (session) => Session.connect(session, room, { channel: "game" })
        )
      ).pipe(Seed.withSeed(0));
    expectTypeOf<Effect.Error<ReturnType<typeof online>>>().toEqualTypeOf<
      | Drift.Unlike
      | Drift.Drifted
      | Save.Refused
      | Session.AwayTooLong
      | Room.Closed
    >();
  });
});

describe("the room of the tabs, a BroadcastChannel", () => {
  const nextRoom = (): string => `arcadekit-test/${crypto.randomUUID()}`;

  it.effect("stops waiting to be heard once its connection is closed", () =>
    Effect.gen(function* () {
      const session = yield* Session.make(CoinGame, {
        me: "grace",
        others: ["ada"],
        hz: HZ,
      }).pipe(Seed.withSeed(5));
      const room = yield* Room.joinBroadcastChannel(nextRoom(), {
        me: "grace",
      });
      const connected = yield* Session.connect(session, room, {
        channel: "game",
      });
      // Nobody hears her, and her connection closes while she waits.
      const leaving = yield* Effect.forkChild(connected.leave, {
        startImmediately: true,
      });
      yield* TestClock.adjust(1000 / HZ);
      yield* connected.close;
      yield* TestClock.adjust(1000 / HZ);
      expect(yield* Fiber.join(leaving)).toBe(false);
    })
  );

  it.effect(
    "carries what is said to whoever joined the same name and has the channel open, and closes with its scope",
    () =>
      Effect.gen(function* () {
        const name = nextRoom();
        const stranger = new BroadcastChannel(name);
        const heard: unknown[] = [];
        stranger.onmessage = (event: MessageEvent<unknown>) => {
          heard.push(event.data);
        };
        yield* Effect.scoped(
          Effect.gen(function* () {
            const adaRoom = yield* Room.joinBroadcastChannel(name, {
              me: "ada",
            });
            const graceRoom = yield* Room.joinBroadcastChannel(name, {
              me: "grace",
            });
            const ada = yield* adaRoom.channel("duel");
            const grace = yield* graceRoom.channel("duel");
            yield* ada.send(bytes(7));
            yield* grace.send(bytes(0));
            // Whatever else is posted under the name is not said.
            stranger.postMessage({ not: "an envelope" });
            stranger.postMessage("nor is this");
            yield* Effect.promise(() => later(20));
            expect(yield* grace.receive()).toEqual([
              { joined: "ada" },
              said("ada", 7),
            ]);
            expect(yield* ada.receive()).toEqual([
              { joined: "grace" },
              said("grace", 0),
            ]);
            expect(yield* grace.receive()).toEqual([]);
            expect(adaRoom.members).toEqual(["ada", "grace"]);
            expect(graceRoom.members).toEqual(["ada", "grace"]);
          })
        );
        yield* Effect.promise(() => later(20));
        // Envelopes as bytes and notices as text, as any wire would carry
        // them. Each says it joined, and says it again to each peer new to
        // it.
        expect(heard.filter((one) => typeof one === "string")).toEqual([
          Message.encodeNotice({ joined: "ada" }),
          Message.encodeNotice({ joined: "grace" }),
          Message.encodeNotice({ joined: "ada" }),
          Message.encodeNotice({ joined: "grace" }),
          Message.encodeNotice({ left: "grace" }),
          Message.encodeNotice({ left: "ada" }),
        ]);
        expect(
          heard.every(
            (one) => typeof one === "string" || one instanceof Uint8Array
          )
        ).toBe(true);
        stranger.close();
      })
  );

  it.effect(
    "closes its channel, and stops listening to it, when its scope closes",
    () =>
      Effect.gen(function* () {
        // A stand-in for the page's own, which notes what is done to it.
        const made: {
          name: string;
          closed: boolean;
          onmessage: unknown;
          posted: unknown[];
        }[] = [];
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            readonly record;
            constructor(name: string) {
              this.record = {
                name,
                closed: false,
                onmessage: null as unknown,
                posted: [] as unknown[],
              };
              made.push(this.record);
            }
            set onmessage(listener: unknown) {
              this.record.onmessage = listener;
            }
            postMessage(data: unknown): void {
              this.record.posted.push(data);
            }
            close(): void {
              this.record.closed = true;
            }
          }
        );
        yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* Effect.scoped(
              Effect.gen(function* () {
                const room = yield* Room.joinBroadcastChannel("game/room", {
                  me: "ada",
                });
                expect(made).toHaveLength(1);
                expect(made[0]!.name).toBe("game/room");
                expect(typeof made[0]!.onmessage).toBe("function");
                expect(made[0]!.closed).toBe(false);
                const duel = yield* room.channel("duel");
                yield* duel.send(bytes(3));
                expect(made[0]!.posted).toEqual([
                  Message.encodeNotice({ joined: "ada" }),
                  yield* Message.encodeEnvelope({
                    from: "ada",
                    channel: "duel",
                    toggles: 1,
                  }),
                  yield* Message.encodeEnvelope({
                    from: "ada",
                    channel: "duel",
                    toggles: 1,
                    bytes: bytes(3),
                  }),
                ]);
              })
            );
            expect(made[0]!.posted.slice(-2)).toEqual([
              yield* Message.encodeEnvelope({
                from: "ada",
                channel: "duel",
                toggles: 2,
              }),
              Message.encodeNotice({ left: "ada" }),
            ]);
            expect(made[0]!.closed).toBe(true);
            expect(made[0]!.onmessage).toBeNull();
          }),
          Effect.sync(() => vi.unstubAllGlobals())
        );
      })
  );

  it.effect(
    "closes the session it connected and its channel, and leaves the room open",
    () =>
      Effect.gen(function* () {
        const name = nextRoom();
        const outside = new BroadcastChannel(name);
        const heard: unknown[] = [];
        outside.onmessage = (event: MessageEvent<unknown>) => {
          heard.push(event.data);
        };
        const log: string[] = [];
        const Held = Plugin.make("tr/Held", {
          layer: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => log.push("acquired")),
              () => Effect.sync(() => log.push("released"))
            )
          ),
        });
        const room = yield* Room.joinBroadcastChannel(name, { me: "ada" });
        const session = yield* Session.make(App.define({ plugins: [Held] }), {
          me: "ada",
          others: ["grace"],
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        const connected = yield* Session.connect(session, room, {
          channel: "game",
        });
        expect(yield* connected.tick()).toBe(true);
        yield* Effect.promise(() =>
          until(
            () => heard.length > 2,
            "the notice that ada joined, her channel, and her first message, were heard"
          )
        );
        expect(log).toEqual(["acquired"]);
        yield* connected.close;
        expect(log).toEqual(["acquired", "released"]);
        // The others hear that ada went from the channel.
        const gone = yield* Message.encodeEnvelope({
          from: "ada",
          channel: "game",
          toggles: 2,
        });
        yield* Effect.promise(() =>
          until(
            () => heard.some((one) => String(one) === String(gone)),
            "ada's channel closed"
          )
        );
        expect(heard.at(-1)).toEqual(gone);
        // Closing it again does nothing.
        yield* connected.close;
        expect(log).toEqual(["acquired", "released"]);
        // The room is open for whatever the program does next, and so is the
        // channel's name.
        const before = heard.length;
        const channel = yield* room.channel("game");
        yield* channel.send(bytes(1));
        yield* Effect.promise(() =>
          until(() => heard.length > before, "ada's word was heard")
        );
        expect(room.members).toEqual(["ada"]);
        // A room joined in a scope that has closed says so when its channel
        // is used.
        const kept = yield* Effect.scoped(
          Effect.flatMap(
            Room.joinBroadcastChannel(nextRoom(), { me: "ada" }),
            (gone) => gone.channel("game")
          )
        );
        expect(yield* thrown(kept.send(bytes(0)))).toThrow(
          /The channel "game" was used after the scope it was opened in had ended/u
        );
        outside.close();
      })
  );

  it.effect(
    "says a peer went when its room closes, and came when it joins again",
    () =>
      Effect.gen(function* () {
        const name = nextRoom();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const stay = yield* Scope.make();
            const [ada] = (yield* seated(
              ["ada", "grace"],
              (peer) =>
                peer === "grace"
                  ? Room.joinBroadcastChannel(name, { me: peer }).pipe(
                      Scope.provide(stay)
                    )
                  : Room.joinBroadcastChannel(name, { me: peer }),
              8
            )) as [Seat, Seat];
            yield* ada.connected.tick();
            yield* Scope.close(stay, Exit.void);
            yield* waitUntil(
              Effect.gen(function* () {
                yield* ada.connected.tick();
                return ada.connected.away.length > 0;
              }),
              "ada heard that grace went"
            );
            expect(ada.connected.away).toEqual(["grace"]);
            const back = yield* Room.joinBroadcastChannel(name, {
              me: "grace",
            });
            yield* back.channel("game");
            yield* waitUntil(
              Effect.gen(function* () {
                yield* ada.connected.tick();
                return ada.connected.away.length === 0;
              }),
              "ada heard that grace came back"
            );
          })
        );
      })
  );

  it.effect(
    "fails the tick once a peer whose tab closed stays away longer than awayFor",
    () =>
      Effect.gen(function* () {
        const name = nextRoom();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const stay = yield* Scope.make();
            const [ada] = (yield* seated(
              ["ada", "grace"],
              (peer) =>
                peer === "grace"
                  ? Room.joinBroadcastChannel(name, { me: peer }).pipe(
                      Scope.provide(stay)
                    )
                  : Room.joinBroadcastChannel(name, { me: peer }),
              8,
              { awayFor: 0 }
            )) as [Seat, Seat];
            yield* ada.connected.tick();
            yield* Scope.close(stay, Exit.void);
            let thrown: unknown;
            yield* waitUntil(
              Effect.gen(function* () {
                const ticked = yield* Effect.result(ada.connected.tick());
                thrown = Result.isFailure(ticked) ? ticked.failure : undefined;
                return thrown !== undefined;
              }),
              "ada's tick failed"
            );
            expect(thrown).toEqual(
              new Session.AwayTooLong({ peers: ["grace"], awayFor: 0 })
            );
          })
        );
      })
  );

  it.effect("keeps two peers the same game, each ticking in its own time", () =>
    Effect.gen(function* () {
      const name = nextRoom();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const seats = yield* seated(
            ["ada", "grace"],
            (peer) => Room.joinBroadcastChannel(name, { me: peer }),
            8
          );
          const act = players(21);
          const [ada, grace] = seats as [Seat, Seat];
          for (let i = 0; i < 60; i++) {
            for (const seat of seats) {
              if (i < 40) {
                yield* act(seat);
              }
              yield* seat.connected.tick();
              // The other end hears in its own time, not in this loop's.
              yield* Effect.promise(() => later(1));
            }
          }
          for (
            let i = 0;
            i < 200 &&
            (ada.app.time.tick !== grace.app.time.tick ||
              ada.session.confirmed < ada.app.time.tick - 1);
            i++
          ) {
            yield* Effect.promise(() => later(2));
            yield* (
              ada.app.time.tick <= grace.app.time.tick ? ada : grace
            ).connected.tick();
          }
          expect(ada.app.time.tick).toBe(grace.app.time.tick);
          expect(ada.app.time.tick).toBeGreaterThan(40);
          expect(moves(ada.app.actionLog).length).toBeGreaterThan(10);
          expect(ada.world.hash()).toBe(grace.world.hash());
          expect(ada.app.actionLog).toEqual(grace.app.actionLog);
          expect(ada.session.drifted).toBeUndefined();
          expect(grace.session.drifted).toBeUndefined();
        })
      );
    })
  );
});
