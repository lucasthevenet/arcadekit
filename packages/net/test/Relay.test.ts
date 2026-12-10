import {
  afterEach,
  assert,
  describe,
  expect,
  expectTypeOf,
  it,
} from "@effect/vitest";
import { Action, App, Driver, Input, Seed, World } from "arcadekit";
import {
  Cause,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Scope,
  Stream,
} from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import { WebSocketServer } from "ws";

import { thrown } from "../../arcadekit/test/checks.ts";
import {
  CoinGame,
  HZ,
  Tip,
  moves,
  purseOf,
} from "../../arcadekit/test/coinGame.ts";
import { Message, Relay, Room, Session } from "../src/index.ts";
import { FRAME } from "../src/Session/frame.ts";
import { Tap, came, kit, tap, went } from "./hallway.ts";
import { aside, failure, hosting, opening } from "./hosts.ts";
import type { Coins } from "./hosts.ts";
import { players } from "./peers.ts";
import type { Peer } from "./peers.ts";

const message = (from: string, tick: number, value = 0): Message.Message => ({
  from,
  tick,
  actions: value === 0 ? [] : [{ name: "ls/Tip", payload: { amount: value } }],
});

/** An envelope on a room's channel "game", from `from`, that carries `said`. */
const sealed = (from: string, said?: Uint8Array) =>
  Message.encodeEnvelope({
    from,
    channel: "game",
    toggles: 1,
    ...(said === undefined ? {} : { bytes: said }),
  });

/** What a member sends the relay: an envelope that carries a message of the game. */
const bytes = (from: string, tick: number, value = 0) =>
  Effect.gen(function* () {
    return yield* sealed(
      from,
      yield* Message.encode(message(from, tick, value))
    );
  });
const notice = (told: Message.Notice): string => Message.encodeNotice(told);

/** What a peer said on a channel, as the channel hands it on. */
const said = (from: string, ...values: number[]): Room.Said => ({
  from,
  bytes: new Uint8Array(values),
});

/** A peer whose session is connected to a channel of its room, which steps it. */
interface Seat extends Peer {
  readonly connected: Session.Connected<
    Effect.Error<ReturnType<Peer["session"]["tick"]>>
  >;
}

/** A peer of the game, in the room "match" of the relay at `url`, playing on its channel "game". */
const seatAt = (url: string, name: string) =>
  Effect.gen(function* () {
    const source = Input.makeManualSource();
    const session = yield* Session.make(CoinGame, {
      hashEvery: 1,
      me: name,
      others: ["ada", "grace"].filter((other) => other !== name),
      hz: HZ,
    }).pipe(Seed.withSeed(5), Effect.provide(Input.layer(source)));
    const room = yield* Room.join({ relay: url, room: "match", me: name });
    const connected = yield* Session.connect(session, room, {
      channel: "game",
    });
    const seat: Seat = {
      name,
      app: session.app,
      world: yield* session.app.read(World),
      session,
      hashes: [],
      source,
      connected,
    };
    return seat;
  });

const refusal = <A>(exit: Exit.Exit<A, Relay.Refused>): Relay.Refused => {
  if (Exit.isSuccess(exit)) {
    throw new Error("it was let through");
  }
  return Option.getOrThrowWith(
    Exit.findErrorOption(exit),
    () => new Error("it failed with no refusal", { cause: exit.cause })
  );
};

const joined = <A>(exit: Exit.Exit<A, Relay.Refused>): A => {
  if (Exit.isFailure(exit)) {
    throw new Error("it was refused", { cause: Cause.squash(exit.cause) });
  }
  return exit.value;
};

const ada = { room: "blue", peer: "ada" };
const grace = { room: "blue", peer: "grace" };
const edsger = { room: "blue", peer: "edsger" };
const linus = { room: "red", peer: "linus" };

describe("a relay's address", () => {
  it("names the room and the peer, and is read back by join", () => {
    expect(Relay.address("wss://relay.example.com/rooms", ada)).toBe(
      "wss://relay.example.com/rooms/blue?peer=ada"
    );
    // A slash at the end of the relay's own address changes nothing.
    expect(Relay.address("ws://localhost:8787/", ada)).toBe(
      "ws://localhost:8787/blue?peer=ada"
    );
    for (const member of [
      ada,
      { room: "the blue room/7", peer: "ada & grace?" },
      { room: "部屋", peer: "エイダ" },
    ]) {
      expect(
        Relay.join(
          Relay.address("wss://r.example/rooms", member),
          Relay.anyone,
          []
        )
      ).toEqual(Exit.succeed(member));
    }
    // A host is often handed the path alone.
    expect(Relay.join("/rooms/blue?peer=ada", Relay.anyone, [])).toEqual(
      Exit.succeed(ada)
    );
  });
});

describe("a peer that asks to come in", () => {
  it("is let in beside whoever is there, under a name nobody has", () => {
    expect(Relay.join("/blue?peer=grace", Relay.anyone, [ada, linus])).toEqual(
      Exit.succeed(grace)
    );
    // The same name in another room is another peer.
    expect(Relay.join("/red?peer=ada", Relay.anyone, [ada, linus])).toEqual(
      Exit.succeed({ room: "red", peer: "ada" })
    );
  });

  it("is let in under the name the host proved it holds, and refused under any other", () => {
    expect(Relay.join("/blue?peer=ada", "ada", [grace])).toEqual(
      Exit.succeed(ada)
    );
    expect(refusal(Relay.join("/blue?peer=grace", "ada", []))).toEqual(
      new Relay.Refused({
        reason: "not your name",
        message:
          'The address asks for the name "grace", and the host has proven only that the peer asking is "ada".',
        status: 403,
        code: 1008,
      })
    );
    // A relay that keeps its rooms itself holds it to the same.
    const relay = Relay.make();
    expect(
      refusal(relay.connect("/blue?peer=grace", "ada", () => {})).reason
    ).toBe("not your name");
    expect(relay.members("blue")).toEqual([]);
    expect(
      joined(relay.connect("/blue?peer=ada", "ada", () => {})).member
    ).toEqual(ada);
  });

  it("is refused when its name is taken in that room", () => {
    const refused = refusal(
      Relay.join("/blue?peer=ada", Relay.anyone, [ada, grace])
    );
    expect(refused).toEqual(
      new Relay.Refused({
        reason: "name taken",
        message: 'A peer named "ada" is in the room "blue" already.',
        status: 409,
        code: 1008,
      })
    );
  });

  it("is refused with the error typed, so a host reads it without a cast", () => {
    const refused = Exit.findErrorOption(
      Relay.join("/blue?peer=ada", Relay.anyone, [ada])
    );
    expectTypeOf(refused).toEqualTypeOf<Option.Option<Relay.Refused>>();
    expect(Option.map(refused, ({ reason }) => reason)).toEqual(
      Option.some("name taken")
    );
  });

  it("is refused when the room is full", () => {
    expect(
      refusal(
        Relay.join("/blue?peer=edsger", Relay.anyone, [ada, grace], {
          maxPeers: 2,
        })
      )
    ).toEqual(
      new Relay.Refused({
        reason: "room full",
        message: 'The room "blue" has the 2 peers it takes.',
        status: 403,
        code: 1008,
      })
    );
    // Whoever is in another room does not count.
    expect(
      Exit.isSuccess(
        Relay.join("/blue?peer=grace", Relay.anyone, [ada, linus], {
          maxPeers: 2,
        })
      )
    ).toBe(true);
    // Eight, unless told.
    const eight = Array.from({ length: 8 }, (_, n) => ({
      room: "blue",
      peer: `p${n}`,
    }));
    expect(
      Exit.isSuccess(Relay.join("/blue?peer=x", Relay.anyone, eight.slice(1)))
    ).toBe(true);
    expect(
      refusal(Relay.join("/blue?peer=x", Relay.anyone, eight)).reason
    ).toBe("room full");
  });

  it("is refused when the room lets in only names it is not one of", () => {
    const options = { peers: ["ada", "grace"] };
    expect(
      Exit.isSuccess(
        Relay.join("/blue?peer=grace", Relay.anyone, [ada], options)
      )
    ).toBe(true);
    const refused = refusal(
      Relay.join("/blue?peer=mallory", Relay.anyone, [ada], options)
    );
    expect(refused.reason).toBe("not a peer");
    expect(refused.status).toBe(403);
    expect(refused.message).toBe(
      '"mallory" is not one of the peers the room "blue" lets in.'
    );
  });

  it("is refused at an address that names no room or no peer", () => {
    for (const url of [
      "/blue",
      "/blue?peer=",
      "/?peer=ada",
      "?peer=ada",
      "/blue?name=ada",
      `/${"r".repeat(65)}?peer=ada`,
      `/blue?peer=${"p".repeat(65)}`,
      "/%E0%A4%A?peer=ada",
      "http://[bad/blue?peer=ada",
    ]) {
      const refused = refusal(Relay.join(url, Relay.anyone, []));
      expect(refused.reason, url).toBe("not an address");
      expect(refused.status, url).toBe(400);
    }
    // As long as a name may be.
    expect(
      Exit.isSuccess(
        Relay.join(
          `/${"r".repeat(64)}?peer=${"p".repeat(64)}`,
          Relay.anyone,
          []
        )
      )
    ).toBe(true);
  });
});

describe("what a member sent", () => {
  it.effect(
    "is passed on to every other member of its room, and to nobody else",
    () =>
      Effect.gen(function* () {
        const sent = yield* bytes("ada", 3, 2);
        const deliveries = Relay.forward(ada, sent, [
          ada,
          grace,
          linus,
          edsger,
        ]);
        expect(deliveries).toEqual(
          Exit.succeed([
            { to: grace, data: sent },
            { to: edsger, data: sent },
          ])
        );
        // Alone in its room, to nobody.
        expect(
          Relay.forward(linus, yield* bytes("linus", 0), [ada, linus])
        ).toEqual(Exit.succeed([]));
      })
  );

  it.effect(
    "is passed on to the one member it is for alone, to nobody when that member isn't in its room, and refused in another's name",
    () =>
      Effect.gen(function* () {
        const to = (from: string, peer: string) =>
          Message.encodeEnvelope({
            from,
            to: peer,
            channel: "game",
            toggles: 1,
            bytes: new Uint8Array([7]),
          });
        const sent = yield* to("ada", "edsger");
        expect(Relay.forward(ada, sent, [ada, grace, linus, edsger])).toEqual(
          Exit.succeed([{ to: edsger, data: sent }])
        );
        // Linus is in another room, and ada is the one who sent it.
        for (const peer of ["linus", "ada", "cy"]) {
          expect(
            Relay.forward(ada, yield* to("ada", peer), [
              ada,
              grace,
              linus,
              edsger,
            ])
          ).toEqual(Exit.succeed([]));
        }
        expect(
          refusal(
            Relay.forward(ada, yield* to("grace", "edsger"), [ada, grace])
          ).reason
        ).toBe("speaks for another");
      })
  );

  it.effect(
    "is passed on as the bytes it came in, unchanged, whether in a buffer of their own or a view of a larger one",
    () =>
      Effect.gen(function* () {
        const sent = yield* sealed(
          "ada",
          yield* Message.encode({
            ...message("ada", 0, 3),
            hashChecks: [{ tick: 0, hash: 7 }],
            made: { game: 3, hz: HZ, peers: ["ada", "grace"], start: 0 },
            heard: 0,
          })
        );
        const kept = sent.slice();
        const framed = new Uint8Array(sent.byteLength + 8);
        framed.set(sent, 4);
        for (const [data, buffer, offset] of [
          [sent, sent.buffer, 0],
          [kept.buffer, kept.buffer, 0],
          [new DataView(framed.buffer, 4, sent.byteLength), framed.buffer, 4],
        ] as const) {
          const [first, second] = joined(
            Relay.forward(ada, data, [ada, grace, edsger])
          );
          assert(first?.data instanceof Uint8Array);
          expect(second?.data).toBe(first.data);
          expect(first.data).toEqual(kept);
          expect(first.data.buffer).toBe(buffer);
          expect(first.data.byteOffset).toBe(offset);
        }
        expect(sent).toEqual(kept);
      })
  );

  it.effect(
    "is refused when it says it is from anyone but the member that sent it",
    () =>
      Effect.gen(function* () {
        const refused = refusal(
          Relay.forward(ada, yield* bytes("grace", 3, 9), [ada, grace, edsger])
        );
        expect(refused).toEqual(
          new Relay.Refused({
            reason: "speaks for another",
            message:
              '"ada" sent an envelope that says it is from "grace". A peer speaks for itself.',
            status: 403,
            code: 1008,
          })
        );
      })
  );

  it.effect("is refused when it is not an envelope, text or bytes", () =>
    Effect.gen(function* () {
      const sent = yield* bytes("ada", 1);
      for (const [what, data] of [
        ["no text", ""],
        ["text", "hello"],
        ["a message as text", JSON.stringify(message("ada", 1))],
        ["no bytes", new Uint8Array()],
        ["noise", new Uint8Array([7, 7, 7, 7])],
        ["a message in no envelope", yield* Message.encode(message("ada", 1))],
        ["an envelope cut short", sent.subarray(0, -1)],
        ["an envelope padded", new Uint8Array([...sent, 0, 0])],
      ] as const) {
        const refused = refusal(Relay.forward(ada, data, [ada, grace]));
        expect(refused.reason, what).toBe("not a message");
        expect(refused.code, what).toBe(1007);
      }
    })
  );

  it.effect(
    "is passed on whatever its envelope carries, bytes that are no message or none, and refused in another's name",
    () =>
      Effect.gen(function* () {
        // What a channel says is the channel's: the relay reads the
        // envelope, and nothing in it.
        const noise = yield* sealed("ada", new Uint8Array([7, 7, 7]));
        expect(Exit.isFailure(Message.decode(new Uint8Array([7, 7, 7])))).toBe(
          true
        );
        const opened = yield* sealed("ada");
        for (const sent of [noise, opened]) {
          expect(Relay.forward(ada, sent, [ada, grace, linus])).toEqual(
            Exit.succeed([{ to: grace, data: sent }])
          );
        }
        expect(Message.decodeEnvelope(noise)).toEqual(
          Exit.succeed({
            from: "ada",
            channel: "game",
            toggles: 1,
            bytes: new Uint8Array([7, 7, 7]),
          })
        );
        // The same, in grace's name.
        const forged = yield* sealed("grace", new Uint8Array([7, 7, 7]));
        expect(refusal(Relay.forward(ada, forged, [ada, grace])).reason).toBe(
          "speaks for another"
        );
        expect(
          refusal(Relay.forward(ada, yield* sealed("grace"), [ada, grace]))
            .reason
        ).toBe("speaks for another");
      })
  );

  it.effect("is refused when it is longer than the relay takes, in bytes", () =>
    Effect.gen(function* () {
      const long = yield* sealed(
        "ada",
        yield* Message.encode({
          ...message("ada", 1),
          actions: [{ name: "ls/Tip", payload: "é".repeat(200) }],
        })
      );
      const most = { maxLength: long.byteLength };
      expect(Exit.isSuccess(Relay.forward(ada, long, [ada, grace], most))).toBe(
        true
      );
      expect(
        refusal(
          Relay.forward(ada, long, [ada, grace], {
            maxLength: long.byteLength - 1,
          })
        )
      ).toEqual(
        new Relay.Refused({
          reason: "too long",
          message: `"ada" sent ${long.byteLength} bytes, and the relay takes ${long.byteLength - 1} at most.`,
          status: 400,
          code: 1009,
        })
      );
      // 65,536 bytes, unless told.
      expect(Exit.isSuccess(Relay.forward(ada, long, [ada, grace]))).toBe(true);
      const huge = yield* sealed(
        "ada",
        yield* Message.encode({
          ...message("ada", 1),
          actions: [{ name: "ls/Tip", payload: "x".repeat(65_536) }],
        })
      );
      expect(refusal(Relay.forward(ada, huge, [ada, grace])).reason).toBe(
        "too long"
      );
    })
  );
});

describe("who joins a room and who leaves it", () => {
  it("is told to every other member of the room, and the one who joins is told it is in, then who is there", () => {
    expect(Relay.joined(edsger, [ada, grace, linus, edsger])).toEqual([
      { to: ada, data: notice({ joined: "edsger" }) },
      { to: grace, data: notice({ joined: "edsger" }) },
      { to: edsger, data: notice({ joined: "edsger" }) },
      { to: edsger, data: notice({ joined: "ada" }) },
      { to: edsger, data: notice({ joined: "grace" }) },
    ]);
    expect(Relay.left(edsger, [ada, grace, linus])).toEqual([
      { to: ada, data: notice({ left: "edsger" }) },
      { to: grace, data: notice({ left: "edsger" }) },
    ]);
    // Alone in the room, it is told only that it is in.
    expect(Relay.joined(linus, [ada, linus])).toEqual([
      { to: linus, data: notice({ joined: "linus" }) },
    ]);
    expect(Relay.left(linus, [ada])).toEqual([]);
  });

  it("can't be said by a member: a notice is not an envelope", () => {
    expect(
      refusal(Relay.forward(ada, notice({ left: "grace" }), [ada, grace]))
        .reason
    ).toBe("not a message");
  });

  it("goes to text and comes back, and a message is not one", () => {
    for (const told of [{ joined: "ada" }, { left: "grace" }] as const) {
      expect(Message.decodeNotice(Message.encodeNotice(told))).toEqual(
        Exit.succeed(told)
      );
    }
    for (const text of [
      JSON.stringify(message("ada", 0)),
      "{}",
      JSON.stringify({ joined: 1 }),
      "nothing",
    ]) {
      expect(Exit.isFailure(Message.decodeNotice(text)), text).toBe(true);
    }
  });
});

describe("a relay that keeps its rooms itself", () => {
  it.effect("sends what a peer sent to the others in its room", () =>
    Effect.gen(function* () {
      const relay = Relay.make();
      const got: Record<string, (string | Uint8Array)[]> = {
        ada: [],
        grace: [],
        linus: [],
      };
      const connect = (url: string, name: string) =>
        joined(
          relay.connect(url, Relay.anyone, (sent) => got[name]!.push(sent))
        );
      const first = connect("/blue?peer=ada", "ada");
      const second = connect("/blue?peer=grace", "grace");
      const third = connect("/red?peer=linus", "linus");
      expect(first.member).toEqual(ada);
      expect(relay.members("blue")).toEqual([ada, grace]);
      expect(relay.rooms).toBe(2);
      const fromAda = yield* bytes("ada", 0, 4);
      expect(first.receive(fromAda)).toEqual(Exit.void);
      expect(second.receive(yield* bytes("grace", 0))).toEqual(Exit.void);
      expect(third.receive(yield* bytes("linus", 0))).toEqual(Exit.void);
      expect(got).toEqual({
        ada: [
          notice({ joined: "ada" }),
          notice({ joined: "grace" }),
          yield* bytes("grace", 0),
        ],
        grace: [
          notice({ joined: "grace" }),
          notice({ joined: "ada" }),
          fromAda,
        ],
        linus: [notice({ joined: "linus" })],
      });
      const passed = got.grace![2];
      assert(passed instanceof Uint8Array);
      expect(passed.buffer).toBe(fromAda.buffer);
      // A refusal is the host's to act on: nothing is sent.
      expect(refusal(first.receive(yield* bytes("grace", 1))).reason).toBe(
        "speaks for another"
      );
      expect(got.grace).toHaveLength(3);
    })
  );

  it("tells the room who joins it and who leaves it, and nobody else", () => {
    const relay = Relay.make();
    const got: Record<string, (string | Uint8Array)[]> = {
      ada: [],
      grace: [],
      linus: [],
    };
    const connect = (url: string, name: string) =>
      joined(relay.connect(url, Relay.anyone, (sent) => got[name]!.push(sent)));
    const first = connect("/blue?peer=ada", "ada");
    connect("/red?peer=linus", "linus");
    connect("/blue?peer=grace", "grace");
    first.close();
    // Ada comes back: grace is told, and ada is told who is there.
    const again = connect("/blue?peer=ada", "ada");
    // The old connection's close, come late, says nothing of the new one.
    first.close();
    expect(got).toEqual({
      ada: [
        notice({ joined: "ada" }),
        notice({ joined: "grace" }),
        notice({ joined: "ada" }),
        notice({ joined: "grace" }),
      ],
      grace: [
        notice({ joined: "grace" }),
        notice({ joined: "ada" }),
        notice({ left: "ada" }),
        notice({ joined: "ada" }),
      ],
      linus: [notice({ joined: "linus" })],
    });
    again.close();
    expect(got.grace!.at(-1)).toBe(notice({ left: "ada" }));
  });

  it("refuses a name that is taken, and frees it when its peer has gone", () => {
    const relay = Relay.make({ maxPeers: 2 });
    const none = (): void => {};
    const first = joined(relay.connect("/blue?peer=ada", Relay.anyone, none));
    expect(
      refusal(relay.connect("/blue?peer=ada", Relay.anyone, none)).reason
    ).toBe("name taken");
    relay.connect("/blue?peer=grace", Relay.anyone, none);
    expect(
      refusal(relay.connect("/blue?peer=edsger", Relay.anyone, none)).reason
    ).toBe("room full");
    first.close();
    // Closing twice frees nobody else's name.
    first.close();
    expect(relay.members("blue")).toEqual([grace]);
    const again = relay.connect("/blue?peer=ada", Relay.anyone, none);
    expect(Exit.isSuccess(again)).toBe(true);
    // The first connection's close, come late, does not take the new one out.
    first.close();
    expect(relay.members("blue")).toEqual([grace, ada]);
  });

  it.effect("holds what its members send to the limits it was made with", () =>
    Effect.gen(function* () {
      const relay = Relay.make({
        maxLength: (yield* bytes("ada", 0)).byteLength,
        peers: ["ada", "grace"],
      });
      const sent: (string | Uint8Array)[] = [];
      const first = joined(
        relay.connect("/blue?peer=ada", Relay.anyone, () => {})
      );
      relay.connect("/blue?peer=grace", Relay.anyone, (arrived) =>
        sent.push(arrived)
      );
      expect(
        refusal(relay.connect("/blue?peer=edsger", Relay.anyone, () => {}))
          .reason
      ).toBe("not a peer");
      expect(first.receive(yield* bytes("ada", 0))).toEqual(Exit.void);
      expect(
        refusal(first.receive(yield* bytes("ada", 1, 123_456))).reason
      ).toBe("too long");
      expect(sent).toEqual([
        notice({ joined: "grace" }),
        notice({ joined: "ada" }),
        yield* bytes("ada", 0),
      ]);
    })
  );

  it("forgets a room when the last peer has left it", () => {
    const relay = Relay.make();
    const one = relay.connect("/blue?peer=ada", Relay.anyone, () => {});
    const two = relay.connect("/blue?peer=grace", Relay.anyone, () => {});
    expect(relay.rooms).toBe(1);
    joined(one).close();
    expect(relay.rooms).toBe(1);
    joined(two).close();
    expect(relay.rooms).toBe(0);
    expect(relay.members("blue")).toEqual([]);
  });
});

// --- over real sockets --------------------------------------------------------

/** A relay behind a WebSocket server on this machine, on a port of its own. */
const serve = async (options?: Relay.Options) => {
  const relay = Relay.make(options);
  const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => {
    server.on("listening", () => resolve());
  });
  const closes: { peer: string; code: number }[] = [];
  // Each peer's socket, as the server holds it, to cut.
  const sockets = new Map<string, { terminate: () => void }>();
  server.on("connection", (socket, request) => {
    const connection = relay.connect(request.url ?? "", Relay.anyone, (sent) =>
      socket.send(sent)
    );
    if (Exit.isFailure(connection)) {
      const refused = refusal(connection);
      socket.close(refused.code, refused.reason);
      return;
    }
    const { member } = connection.value;
    sockets.set(member.peer, socket);
    socket.on("message", (data, isBinary) => {
      // What ws hands over: a buffer, an ArrayBuffer, or its fragments.
      const bytes = Array.isArray(data)
        ? Buffer.concat(data)
        : new Uint8Array(data);
      const received = connection.value.receive(
        isBinary ? bytes : new TextDecoder().decode(bytes)
      );
      if (Exit.isFailure(received)) {
        const refused = refusal(received);
        closes.push({ peer: member.peer, code: refused.code });
        socket.close(refused.code, refused.reason);
      }
    });
    socket.on("close", () => connection.value.close());
  });
  const { port } = server.address() as { port: number };
  return {
    relay,
    closes,
    /** Cuts a peer's socket, as a network that fails does, with no close frame. */
    drop: (peer: string): void => {
      sockets.get(peer)?.terminate();
    },
    url: `ws://127.0.0.1:${port}/rooms`,
    stop: () =>
      new Promise<void>((resolve) => {
        for (const client of server.clients) {
          client.terminate();
        }
        server.close(() => resolve());
      }),
  };
};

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

/**
 * Ticks two peers that have stopped moving, the one behind first, until
 * each has every message for every tick a move was made on, and both stand
 * at one tick, at `least` or later. Returns the first tick no move was made
 * on: every tick from there is empty on every peer, so what a peer predicted
 * of one is what both ran, and their worlds are the same at every tick.
 * Until then, the tick a peer ran last may be a prediction without a move
 * that is still on its way to it.
 */
const settle = Effect.fnUntraced(function* (one: Seat, two: Seat, least = 0) {
  const still = Math.max(one.app.time.tick, two.app.time.tick);
  for (
    let i = 0;
    i < 400 &&
    (one.app.time.tick !== two.app.time.tick ||
      one.session.confirmed < still ||
      two.session.confirmed < still ||
      one.app.time.tick < least);
    i++
  ) {
    yield* Effect.promise(() => later(2));
    yield* (
      one.app.time.tick <= two.app.time.tick ? one : two
    ).connected.tick();
  }
  return still;
});

/** What a channel fails with once its room's socket has closed, or undefined while it is open. */
const closedOf = (channel: Room.Channel) =>
  Effect.match(channel.receive(), {
    onFailure: (closed) => closed,
    onSuccess: () => undefined,
  });

/** Waits until a channel's room has closed for good, and gives what it fails with. */
const whenClosed = (channel: Room.Channel, what: string) =>
  Effect.gen(function* () {
    yield* waitUntil(
      Effect.map(closedOf(channel), (closed) => closed !== undefined),
      what
    );
    return (yield* closedOf(channel))!;
  });

/** A room whose channels each add what they hear from a peer to an array of `heard` of their own. */
const listening = (room: Room.Room, heard: Room.Said[][]): Room.Room => ({
  me: room.me,
  get members() {
    return room.members;
  },
  changes: room.changes,
  channel: (name) =>
    Effect.map(room.channel(name), (channel) => {
      const mine: Room.Said[] = [];
      heard.push(mine);
      return {
        send: channel.send,
        receive: () =>
          Effect.tap(channel.receive(), (arrived) =>
            Effect.sync(() => {
              mine.push(
                ...arrived.filter((one): one is Room.Said => "bytes" in one)
              );
            })
          ),
      };
    }),
});

/** What the next app to run `Call`'s handler runs there, once. */
const during: { handler: Effect.Effect<void> | undefined } = {
  handler: undefined,
};
const Call = Action.define("r/Call");
/** A hall whose host shuts its game, or opens it, from a handler. */
const Doorway = App.define({
  handlers: [
    came,
    went,
    tap,
    Action.handler(Call, function* () {
      const running = during.handler;
      during.handler = undefined;
      if (running !== undefined) {
        yield* running;
      }
    }),
  ] as const,
});

/** Joins a member's room of the relay at `url`. */
const joinAt = (url: string, member: Relay.Member, reconnectFor?: number) =>
  Room.join({
    relay: url,
    room: member.room,
    me: member.peer,
    ...(reconnectFor === undefined ? {} : { reconnectFor }),
  });

describe("a room of a relay, over a WebSocket", () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });

  it.effect(
    "carries what a peer says on a channel to the others in its room with the channel open",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const one = yield* (yield* joinAt(served.url, ada)).channel("game");
            const two = yield* (yield* joinAt(served.url, grace)).channel(
              "game"
            );
            const elsewhere = yield* (yield* joinAt(served.url, linus)).channel(
              "game"
            );
            yield* one.send(new Uint8Array([0, 3]));
            yield* one.send(new Uint8Array([1]));
            yield* two.send(new Uint8Array([5]));
            const heard: Record<string, (Room.Said | Message.Notice)[]> = {
              ada: [],
              grace: [],
              linus: [],
            };
            const saidTo = (name: string) =>
              heard[name]!.filter((one) => "bytes" in one);
            yield* waitUntil(
              Effect.gen(function* () {
                heard.ada!.push(...(yield* one.receive()));
                heard.grace!.push(...(yield* two.receive()));
                heard.linus!.push(...(yield* elsewhere.receive()));
                return (
                  saidTo("grace").length === 2 && saidTo("ada").length === 1
                );
              }),
              "what they said arrived"
            );
            expect(heard).toEqual({
              ada: [{ joined: "grace" }, said("grace", 5)],
              grace: [{ joined: "ada" }, said("ada", 0, 3), said("ada", 1)],
              linus: [],
            });
            expect(served.relay.members("blue")).toEqual([ada, grace]);
          })
        );
        // Their scope closed, and their sockets with it: the room is empty.
        yield* Effect.promise(() =>
          until(() => served.relay.rooms === 0, "the relay saw them leave")
        );
      })
  );

  it.effect(
    "carries, in order, all a peer's channels said before its room was let go, frames a save's pieces fill too",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const two = yield* (yield* joinAt(served.url, grace)).channel(
              "game"
            );
            const leaving = yield* Scope.make();
            const one = yield* Effect.flatMap(joinAt(served.url, ada), (room) =>
              room.channel("game")
            ).pipe(Scope.provide(leaving));
            const heard: (Room.Said | Message.Notice)[] = [];
            const hearing = (what: string) =>
              waitUntil(
                Effect.map(two.receive(), (arrived) => {
                  heard.push(...arrived);
                  return heard.some((one) => what in one);
                }),
                `grace heard ada ${what}`
              );
            yield* hearing("joined");
            const sent = Array.from({ length: 40 }, (_, i) =>
              new Uint8Array(i % 2 === 0 ? 1 : FRAME).fill(i)
            );
            for (const bytes of sent) {
              yield* one.send(bytes);
            }
            // Let go at once, as a host that has just left lets its room go.
            yield* Scope.close(leaving, Exit.void);
            yield* hearing("left");
            expect(heard).toEqual([
              { joined: "ada" },
              ...sent.map((bytes) => ({ from: "ada", bytes })),
              { left: "ada" },
            ]);
          })
        );
      })
  );

  it.effect(
    "carries a host's farewell when it lets its room go right after it leaves, and each peer runs the turns it has and ends with Session.Dropped on its host's last tick, with its world, whether 0, 5 or 40 ticks behind",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        const rooms = {
          join: (peer: string) =>
            Effect.orDie(joinAt(served.url, { room: "blue", peer })),
        };
        // Far longer than the test: a peer that waits it out fails it.
        const awayFor = 600_000;
        const leaving = yield* Scope.make();
        const host = yield* hosting(rooms, "arena", { awayFor }).pipe(
          Scope.provide(leaving)
        );
        const tick = Effect.gen(function* () {
          yield* host.tick();
          yield* TestClock.adjust(1000 / HZ);
          yield* Effect.promise(() => later(2));
        });
        const seats = [
          ["ada", 0, 0],
          ["grace", 1, 5],
          ["edsger", undefined, 0],
          ["linus", 0, 40],
        ] as const;
        const peers: Coins[] = [];
        for (const [name, ahead] of seats) {
          const joining = yield* Effect.forkChild(
            Effect.flatMap(rooms.join(name), (room) =>
              Session.join(CoinGame, room, {
                channel: "arena",
                host: "arena",
                hz: HZ,
                hashEvery: 1,
                awayFor,
                ...(ahead === undefined ? {} : { ahead }),
              })
            ).pipe(Effect.provide(Input.layer(Input.makeManualSource())))
          );
          for (let i = 0; i < 400 && joining.pollUnsafe() === undefined; i++) {
            yield* tick;
          }
          peers.push(yield* Fiber.join(joining));
        }
        // Each stops ticking so many ticks before its host leaves.
        for (let i = 0; i < 60; i++) {
          yield* tick;
          for (const [at, peer] of peers.entries()) {
            if (i < 60 - seats[at]![2]) {
              yield* peer.app.enqueue(Tip, { amount: 1 });
              yield* peer.tick();
            }
          }
        }
        yield* host.leave;
        const last = {
          tick: host.app.time.tick,
          hash: (yield* host.app.read(World)).hash(),
        };
        yield* Scope.close(leaving, Exit.void);
        const ended = yield* Effect.forEach(peers, (peer) =>
          Effect.gen(function* () {
            for (let i = 0; i < 400; i++) {
              const ticked = yield* Effect.exit(peer.tick());
              if (Exit.isFailure(ticked)) {
                return {
                  failed: failure(ticked),
                  tick: peer.app.time.tick,
                  hash: (yield* peer.app.read(World)).hash(),
                };
              }
              yield* Effect.promise(() => later(2));
            }
            return "still playing";
          })
        );
        expect(ended).toEqual(
          seats.map(([peer]) => ({
            failed: new Session.Dropped({ peer, host: "arena" }),
            ...last,
          }))
        );
      })
  );

  it.effect(
    "holds two rooms at once, and nothing said in one arrives in the other",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            // Ada and grace are in a party and in a match at once, and talk on
            // a channel of the same name in each.
            const open = (room: string, peer: string) =>
              Effect.flatMap(joinAt(served.url, { room, peer }), (joined) =>
                joined.channel("game")
              );
            const party = {
              ada: yield* open("party", "ada"),
              grace: yield* open("party", "grace"),
            };
            const match = {
              ada: yield* open("match", "ada"),
              grace: yield* open("match", "grace"),
            };
            yield* party.ada.send(new Uint8Array([1]));
            yield* match.ada.send(new Uint8Array([2]));
            yield* party.grace.send(new Uint8Array([3]));
            yield* match.grace.send(new Uint8Array([4]));
            const heard = new Map<Room.Channel, Room.Said[]>(
              [party.ada, party.grace, match.ada, match.grace].map(
                (channel) => [channel, []]
              )
            );
            yield* waitUntil(
              Effect.gen(function* () {
                for (const [channel, saids] of heard) {
                  for (const one of yield* channel.receive()) {
                    if ("bytes" in one) {
                      saids.push(one);
                    }
                  }
                }
                return Array.from(heard.values()).every(
                  (saids) => saids.length > 0
                );
              }),
              "each heard the other in each room"
            );
            // Anything more would be what was said in the other room.
            yield* Effect.promise(() => later(30));
            for (const [channel, saids] of heard) {
              saids.push(
                ...(yield* channel.receive()).filter(
                  (one): one is Room.Said => "bytes" in one
                )
              );
            }
            expect(heard.get(party.grace)).toEqual([said("ada", 1)]);
            expect(heard.get(match.grace)).toEqual([said("ada", 2)]);
            expect(heard.get(party.ada)).toEqual([said("grace", 3)]);
            expect(heard.get(match.ada)).toEqual([said("grace", 4)]);
            expect(served.relay.rooms).toBe(2);
          })
        );
      })
  );

  it.effect(
    "keeps two peers the same game, and tells each handler who the relay let in",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const seats: Seat[] = [];
            for (const name of ["ada", "grace"]) {
              seats.push(yield* seatAt(served.url, name));
            }
            const act = players(31);
            const [one, two] = seats as [Seat, Seat];
            for (let i = 0; i < 60; i++) {
              for (const seat of seats) {
                if (i < 40) {
                  yield* act(seat);
                }
                yield* seat.connected.tick();
                yield* Effect.promise(() => later(1));
              }
            }
            const still = yield* settle(one, two);
            expect(one.session.confirmed).toBeGreaterThanOrEqual(still);
            expect(two.session.confirmed).toBeGreaterThanOrEqual(still);
            expect(one.app.time.tick).toBe(two.app.time.tick);
            expect(one.app.time.tick).toBeGreaterThan(40);
            expect(one.world.hash()).toBe(two.world.hash());
            expect(one.app.actionLog).toEqual(two.app.actionLog);
            expect(one.session.drifted).toBeUndefined();
            // Tips went to whoever issued them, by the name the relay knows.
            const tips = moves(one.app.actionLog).filter(
              (entry) => entry.name === "ls/Tip"
            );
            expect(tips.length).toBeGreaterThan(4);
            expect(
              tips
                .map((entry) => entry.from)
                .toSorted((a, b) => (a ?? "").localeCompare(b ?? ""))
            ).toEqual([
              ...tips.filter((entry) => entry.from === "ada").map(() => "ada"),
              ...tips
                .filter((entry) => entry.from === "grace")
                .map(() => "grace"),
            ]);
            expect(tips.some((entry) => entry.from === "ada")).toBe(true);
            expect(tips.some((entry) => entry.from === "grace")).toBe(true);
            expect(tips.every((entry) => entry.refused === undefined)).toBe(
              true
            );
            expect(purseOf(two.world)).toEqual(purseOf(one.world));
          })
        );
      })
  );

  it.live(
    "connects again when its socket drops, and the peers play on to the same game",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const seats: Seat[] = [];
            for (const name of ["ada", "grace"]) {
              seats.push(yield* seatAt(served.url, name));
            }
            const act = players(41);
            const [one, two] = seats as [Seat, Seat];
            const play = (rounds: number) =>
              Effect.gen(function* () {
                for (let i = 0; i < rounds; i++) {
                  for (const seat of seats) {
                    yield* act(seat);
                    yield* seat.connected.tick();
                    yield* Effect.promise(() => later(1));
                  }
                }
              });
            yield* play(30);
            // Grace's socket goes, with whatever was on its way, then ada's.
            served.drop("grace");
            yield* play(30);
            served.drop("ada");
            yield* play(30);
            const still = yield* settle(one, two, 80);
            expect(one.session.confirmed).toBeGreaterThanOrEqual(still);
            expect(two.session.confirmed).toBeGreaterThanOrEqual(still);
            expect(one.app.time.tick).toBe(two.app.time.tick);
            expect(one.app.time.tick).toBeGreaterThanOrEqual(80);
            expect(one.world.hash()).toBe(two.world.hash());
            expect(one.app.actionLog).toEqual(two.app.actionLog);
            expect(moves(one.app.actionLog).length).toBeGreaterThan(20);
            expect(one.session.drifted).toBeUndefined();
            expect(one.connected.away).toEqual([]);
            expect(two.connected.away).toEqual([]);
            // What both have heard is let go of.
            expect(one.session.stats.unheard).toBeLessThan(20);
          })
        );
      })
  );

  it.effect(
    "tells the others when a peer has left for good, and keeps what it sent for when it comes back",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const session = yield* Session.make(CoinGame, {
              me: "ada",
              others: ["grace"],
              hz: HZ,
              ahead: 0,
            }).pipe(Seed.withSeed(5));
            const room = yield* joinAt(served.url, ada);
            const connected = yield* Session.connect(session, room, {
              channel: "game",
            });
            // Grace comes, and goes for good: her room gives up at once.
            yield* Effect.scoped(
              Effect.gen(function* () {
                const visitor = yield* (yield* joinAt(
                  served.url,
                  grace,
                  0
                )).channel("game");
                yield* waitUntil(
                  Effect.gen(function* () {
                    yield* connected.tick();
                    const arrived = yield* visitor.receive();
                    return arrived.some((one) => "joined" in one);
                  }),
                  "ada and grace are on the channel"
                );
                served.drop("grace");
                yield* whenClosed(visitor, "grace gave up");
              })
            );
            yield* waitUntil(
              Effect.gen(function* () {
                yield* connected.tick();
                return connected.away.length === 1;
              }),
              "ada was told"
            );
            expect(connected.away).toEqual(["grace"]);
            expect(room.members).toEqual(["ada"]);
            // Ada waits for her, with what she has to say kept.
            expect(session.waitingFor).toEqual(["grace"]);
            expect(session.stats.unheard).toBeGreaterThan(0);
          })
        );
      })
  );

  it.effect(
    "has the relay close a peer that speaks for another, and pass nothing on",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const honest = yield* (yield* joinAt(served.url, grace)).channel(
              "game"
            );
            // A peer that writes envelopes of its own, as no room does: one
            // as itself, then one in grace's name.
            const mine = yield* sealed("ada", new Uint8Array([0]));
            const forged = yield* sealed("grace", new Uint8Array([99]));
            const liar = new WebSocket(Relay.address(served.url, ada));
            const ended = yield* Effect.promise(
              () =>
                new Promise<{ code: number; reason: string }>((resolve) => {
                  liar.addEventListener("message", (event) => {
                    if (event.data === notice({ joined: "ada" })) {
                      liar.send(mine);
                      liar.send(forged);
                    }
                  });
                  liar.addEventListener("close", (event) => {
                    resolve({ code: event.code, reason: event.reason });
                  });
                })
            );
            expect(ended).toEqual({ code: 1008, reason: "speaks for another" });
            expect(served.closes).toEqual([{ peer: "ada", code: 1008 }]);
            yield* Effect.promise(() => later(20));
            // What it said as itself came through, and the other did not.
            // Once the relay closed it, it is gone from the room.
            expect(yield* honest.receive()).toEqual([
              { joined: "ada" },
              said("ada", 0),
              { left: "ada" },
            ]);
          })
        );
      })
  );

  it.live(
    "fails to join, and says why, when the relay would not let it in, a second or so after it is asked for a name another peer holds",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const first = yield* joinAt(served.url, ada);
            const [took, closed] = yield* Effect.timed(
              Effect.flip(joinAt(served.url, ada))
            );
            // It tried the name again for a second, as it would its own.
            expect(Duration.toMillis(took)).toBeGreaterThanOrEqual(1000);
            expect(Duration.toMillis(took)).toBeLessThan(2500);
            expect(closed).toEqual(
              new Room.Closed({
                url: Relay.address(served.url, ada),
                code: 1008,
                reason: "name taken",
              })
            );
            expect(closed.message).toBe(
              `The room's socket to ${Relay.address(served.url, ada)} is closed (code 1008: name taken). Every message has to arrive, so nothing can go on over it.`
            );
            // The first is none the worse.
            expect(first.members).toEqual(["ada"]);
            expect(served.relay.members("blue")).toEqual([ada]);
          })
        );
      })
  );

  it.live(
    "comes in under its name again at once, 50 times, after it let its room go, though the relay may not have seen its socket close yet",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        for (let i = 0; i < 50; i++) {
          yield* Effect.scoped(joinAt(served.url, ada));
          const members = yield* Effect.scoped(
            Effect.map(joinAt(served.url, ada), (room) => room.members)
          );
          expect(members).toEqual(["ada"]);
        }
      }),
    30_000
  );

  it.effect(
    "is told why in the few words a close frame has room for, however long the names",
    () =>
      Effect.gen(function* () {
        const long = { room: "r".repeat(64), peer: "p".repeat(64) };
        const served = yield* Effect.promise(() =>
          serve({ peers: [long.peer, ada.peer] })
        );
        stop = served.stop;
        // Every reason fits: a close frame carries 123 bytes at most, and a
        // server that is handed more throws.
        const reasons: Relay.Refused["reason"][] = [
          "not an address",
          "not your name",
          "name taken",
          "room full",
          "not a peer",
          "not a message",
          "speaks for another",
          "too long",
        ];
        for (const reason of reasons) {
          expect(new TextEncoder().encode(reason).length).toBeLessThanOrEqual(
            123
          );
        }
        // A peer the room doesn't list is refused at once, where a name that
        // is taken is refused only after a second.
        const stranger = { room: long.room, peer: "q".repeat(64) };
        expect(
          refusal(
            Relay.join(Relay.address("/rooms", stranger), Relay.anyone, [], {
              peers: [long.peer],
            })
          ).message.length
        ).toBeGreaterThan(123);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* joinAt(served.url, long);
            const outside = yield* Effect.flip(joinAt(served.url, stranger));
            const nowhere = yield* Effect.flip(
              Room.join({ relay: served.url, room: "blue", me: "" })
            );
            expect(outside.reason).toBe("not a peer");
            expect(nowhere.reason).toBe("not an address");
            // The server is still there for whoever comes next.
            const next = yield* joinAt(served.url, ada);
            expect(served.relay.rooms).toBe(2);
            expect(next.members).toEqual(["ada"]);
          })
        );
      })
  );

  it.effect(
    "stays open when the session's connection is closed, and says so when a channel is used after the room was let go",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        const session = yield* Session.make(CoinGame, {
          me: "ada",
          others: ["grace"],
          hz: HZ,
        }).pipe(Seed.withSeed(5));
        const stay = yield* Scope.make();
        const room = yield* joinAt(served.url, ada).pipe(Scope.provide(stay));
        const connected = yield* Session.connect(session, room, {
          channel: "game",
        });
        yield* connected.close;
        // Closing the session's connection closes its channel, and leaves
        // the room to the program, which may open the channel again.
        yield* Effect.promise(() => later(20));
        expect(served.relay.members("blue")).toEqual([ada]);
        const channel = yield* room.channel("game");
        yield* channel.send(new Uint8Array([0]));
        yield* Scope.close(stay, Exit.void);
        yield* Effect.promise(() =>
          until(() => served.relay.members("blue").length === 0, "ada has left")
        );
        expect(yield* thrown(channel.send(new Uint8Array([1])))).toThrow(
          new RegExp(
            `The channel "game" was used after its room, the room "blue" of ${served.url.replaceAll(/[.?]/gu, "\\$&")}, was let go`,
            "u"
          )
        );
      })
  );

  it.effect(
    "leaves a host's channel before it joins it again when a handler shuts the game and opens it on the same channel in one tick, and a peer of the first opening that still sends is not in the second",
    () =>
      Effect.gen(function* () {
        const served = yield* Effect.promise(() => serve());
        stop = served.stop;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const heard: Room.Said[][] = [];
            const room = listening(
              yield* joinAt(served.url, { room: "blue", peer: "arena" }),
              heard
            );
            const host = yield* Session.alone(Doorway, {
              me: "arena",
              hz: HZ,
              hashEvery: 1,
            }).pipe(Seed.withSeed(5));
            yield* host.open(room, { channel: "hall", awayFor: 2000 });
            const spy = yield* (yield* joinAt(served.url, edsger)).channel(
              "hall"
            );
            const toHost: {
              readonly to: string;
              readonly bytes: Uint8Array;
            }[] = [];
            let hers: Room.Channel | undefined;
            const joining = yield* Effect.forkChild(
              Effect.flatMap(joinAt(served.url, ada), (joined) =>
                Session.join(
                  Doorway,
                  opening(aside(joined, toHost), (channel) => {
                    hers = channel;
                  }),
                  {
                    channel: "hall",
                    host: "arena",
                    hz: HZ,
                    hashEvery: 1,
                    ahead: 0,
                    awayFor: 2000,
                  }
                )
              )
            );
            for (
              let i = 0;
              i < 400 && joining.pollUnsafe() === undefined;
              i++
            ) {
              yield* host.tick();
              yield* TestClock.adjust(1000 / HZ);
              yield* Effect.promise(() => later(2));
            }
            const guest = yield* Fiber.join(joining);
            /** Ticks the host, then ada as her player taps. */
            const both = Effect.gen(function* () {
              yield* host.tick();
              yield* guest.app.enqueue(Tap, { value: 1 });
              const ticked = yield* Effect.exit(guest.tick());
              yield* TestClock.adjust(1000 / HZ);
              yield* Effect.promise(() => later(2));
              return ticked;
            });
            for (let i = 0; i < 10; i++) {
              expect(Exit.isSuccess(yield* both)).toBe(true);
            }
            const taps = () =>
              host.app.actionLog.filter(
                (entry) =>
                  "name" in entry &&
                  entry.name === Tap.name &&
                  entry.from === "ada"
              ).length;
            expect(taps()).toBeGreaterThan(0);
            during.handler = Effect.andThen(
              host.shut,
              host.open(room, { channel: "hall", awayFor: 2000 })
            );
            yield* host.app.enqueue(Call);
            yield* host.tick();
            const tapped = taps();
            // What ada said to the host in the first opening, said again in
            // the second, as a peer that hasn't heard it is gone does.
            yield* hers!.send(toHost.at(-1)!.bytes, { to: "arena" });
            let ended: Exit.Exit<boolean, unknown> | undefined;
            for (let i = 0; i < 400 && ended === undefined; i++) {
              const ticked = yield* both;
              ended = Exit.isFailure(ticked) ? ticked : undefined;
            }
            expect(failure(ended!)).toEqual(
              new Session.Dropped({ peer: "ada", host: "arena" })
            );
            yield* waitUntil(
              Effect.gen(function* () {
                yield* host.tick();
                return (heard[1] ?? []).some(({ from }) => from === "ada");
              }),
              "the host heard ada on its second opening"
            );
            const told: Message.Notice[] = [];
            yield* waitUntil(
              Effect.gen(function* () {
                for (const one of yield* spy.receive()) {
                  if (!("bytes" in one) && Object.values(one)[0] === "arena") {
                    told.push(one);
                  }
                }
                return told.length >= 3;
              }),
              "the spy heard the host leave and come back"
            );
            expect(told).toEqual([
              { joined: "arena" },
              { left: "arena" },
              { joined: "arena" },
            ]);
            expect(heard).toHaveLength(2);
            expect(host.peers).toEqual(["arena"]);
            expect(kit(host.app.actionLog, Session.Joined.name)).toEqual([
              "arena",
              "ada",
            ]);
            expect(taps()).toBe(tapped);
          })
        );
      })
  );
});

/** A WebSocket that a test opens, speaks through and drops by hand. */
class Stub implements Socket.WebSocketLike {
  readyState: number;
  readonly sent: (string | Uint8Array)[] = [];
  readonly closedWith: number[] = [];
  private readonly listeners = new Map<
    string,
    Set<(event: Socket.WebSocketEvent) => void>
  >();
  constructor(down: boolean) {
    this.readyState = down ? 3 : 0;
  }
  addEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(
    type: string,
    listener: (event: Socket.WebSocketEvent) => void
  ): void {
    this.listeners.get(type)?.delete(listener);
  }
  private emit(type: string, event: Socket.WebSocketEvent): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
  open(): void {
    this.readyState = 1;
    this.emit("open", {});
  }
  say(said: string): void {
    this.emit("message", { data: said });
  }
  drop(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.emit("close", { code, reason });
  }
  close(code = 1000): void {
    this.closedWith.push(code);
    this.readyState = 3;
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
}

describe("a room of a relay, when its socket drops", () => {
  const url = Relay.address("ws://relay.test/rooms", ada);

  /** A relay made of stubs: each socket the room dials is kept, and is born closed while the relay is down. */
  const stubbed = (options: { readonly reconnectFor?: number } = {}) => {
    const relay = { down: false, dialed: [] as Stub[] };
    const joining = Room.join({
      relay: "ws://relay.test/rooms",
      room: "blue",
      me: "ada",
      ...options,
    }).pipe(
      Effect.provideService(Socket.WebSocketConstructor, () => {
        const stub = new Stub(relay.down);
        relay.dialed.push(stub);
        return stub;
      })
    );
    const last = (): Stub => relay.dialed.at(-1)!;
    /** Joins, with the relay letting ada in on the first socket. */
    const join = Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(joining, {
        startImmediately: true,
      });
      yield* TestClock.adjust(0);
      last().open();
      yield* TestClock.adjust(0);
      last().say(notice({ joined: "ada" }));
      return yield* Fiber.join(fiber);
    });
    return { relay, joining, join, last };
  };

  const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
    Effect.scoped(program).pipe(Effect.provide(TestClock.layer()));

  it.effect(
    "is joined once the relay says it let this peer in, and not when its socket opens",
    () =>
      run(
        Effect.gen(function* () {
          const { joining, last } = stubbed();
          const fiber = yield* Effect.forkChild(joining, {
            startImmediately: true,
          });
          yield* TestClock.adjust(0);
          last().open();
          yield* TestClock.adjust(0);
          expect(fiber.pollUnsafe()).toBeUndefined();
          // The relay says it let ada in, then who else is there.
          last().say(notice({ joined: "ada" }));
          last().say(notice({ joined: "grace" }));
          const room = yield* Fiber.join(fiber);
          expect(room.me).toBe("ada");
          yield* TestClock.adjust(0);
          expect(room.members).toEqual(["ada", "grace"]);
        })
      )
  );

  it.effect(
    "connects again, waiting longer each time up to two seconds, and sends what was sent meanwhile once it does",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed();
          const room = yield* join;
          const first = last();
          const channel = yield* room.channel("game");
          yield* channel.send(new Uint8Array([0]));
          yield* TestClock.adjust(0);
          expect(first.sent).toEqual([
            yield* sealed("ada"),
            yield* sealed("ada", new Uint8Array([0])),
          ]);
          first.say(notice({ joined: "grace" }));
          expect(room.members).toEqual(["ada", "grace"]);
          yield* TestClock.adjust(0);
          // Grace alone hears where ada is on the channel.
          expect(first.sent.at(-1)).toEqual(
            yield* Message.encodeEnvelope({
              from: "ada",
              to: "grace",
              channel: "game",
              toggles: 1,
            })
          );
          first.drop();
          relay.down = true;
          yield* TestClock.adjust(0);
          yield* channel.send(new Uint8Array([1]));
          const dialedAt = [50, 150, 350, 750, 1550, 3150, 5150, 7150];
          let now = 0;
          for (const [i, at] of dialedAt.entries()) {
            yield* TestClock.adjust(at - 1 - now);
            expect(relay.dialed.length).toBe(i + 1);
            yield* TestClock.adjust(1);
            expect(relay.dialed.length).toBe(i + 2);
            now = at;
          }
          relay.down = false;
          yield* TestClock.adjust(2000);
          const again = last();
          again.open();
          yield* TestClock.adjust(0);
          // What ada said while the socket was down.
          expect(again.sent).toEqual([
            yield* sealed("ada", new Uint8Array([1])),
          ]);
          expect(first.closedWith).toEqual([1000]);
        })
      )
  );

  it.effect(
    "starts again from the shortest wait, and the whole of reconnectFor, once it has heard from the relay",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed({ reconnectFor: 1000 });
          const room = yield* join;
          for (let drops = 0; drops < 3; drops++) {
            if (drops > 0) {
              last().open();
              yield* TestClock.adjust(0);
              last().say(notice({ joined: "ada" }));
            }
            last().say(notice({ joined: "grace" }));
            last().drop();
            relay.down = true;
            const dialed = relay.dialed.length;
            yield* TestClock.adjust(49);
            expect(relay.dialed.length).toBe(dialed);
            yield* TestClock.adjust(1);
            expect(relay.dialed.length).toBe(dialed + 1);
            yield* TestClock.adjust(950);
            expect(room.members).toEqual(["ada", "grace"]);
            // The relay is back for the next try, 1,550 ms after the drop.
            relay.down = false;
            yield* TestClock.adjust(550);
          }
        })
      )
  );

  it.effect(
    "gives up and says so when it cannot connect again within reconnectFor",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed({ reconnectFor: 1000 });
          const room = yield* join;
          const channel = yield* room.channel("game");
          last().drop();
          relay.down = true;
          yield* TestClock.adjust(1000);
          expect(yield* closedOf(channel)).toBeUndefined();
          yield* TestClock.adjust(1000);
          const closed = new Room.Closed({ url, code: 1006, reason: "" });
          expect(yield* closedOf(channel)).toEqual(closed);
          expect(yield* Effect.flip(channel.send(new Uint8Array([0])))).toEqual(
            closed
          );
          // Who is in the room can't be known any more.
          expect(yield* Effect.flip(Stream.runDrain(room.changes))).toEqual(
            closed
          );
          const dialed = relay.dialed.length;
          yield* TestClock.adjust(10_000);
          expect(relay.dialed.length).toBe(dialed);
        })
      )
  );

  it.effect("never connects again with a reconnectFor of 0", () =>
    run(
      Effect.gen(function* () {
        const { relay, join, last } = stubbed({ reconnectFor: 0 });
        const channel = yield* (yield* join).channel("game");
        last().say(notice({ joined: "grace" }));
        last().drop(1001, "going away");
        yield* TestClock.adjust(0);
        expect(yield* closedOf(channel)).toEqual(
          new Room.Closed({ url, code: 1001, reason: "going away" })
        );
        yield* TestClock.adjust(10_000);
        expect(relay.dialed.length).toBe(1);
      })
    )
  );

  it.effect("fails to join, at once, a relay it never reached", () =>
    run(
      Effect.gen(function* () {
        const { relay, joining } = stubbed();
        relay.down = true;
        const refused = yield* Effect.forkChild(Effect.flip(joining), {
          startImmediately: true,
        });
        yield* TestClock.adjust(0);
        expect(yield* Fiber.join(refused)).toEqual(
          new Room.Closed({ url, code: 1006, reason: "" })
        );
        yield* TestClock.adjust(60_000);
        expect(relay.dialed.length).toBe(1);
      })
    )
  );

  it.effect(
    "tries a taken name again while it connects again, since the relay may not have seen its old socket close",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed();
          const room = yield* join;
          const channel = yield* room.channel("game");
          last().say(notice({ joined: "grace" }));
          last().drop();
          yield* TestClock.adjust(50);
          last().open();
          yield* TestClock.adjust(0);
          last().drop(1008, "name taken");
          yield* TestClock.adjust(100);
          expect(relay.dialed.length).toBe(3);
          last().open();
          yield* TestClock.adjust(0);
          last().say(notice({ joined: "ada" }));
          last().say(notice({ joined: "grace" }));
          yield* TestClock.adjust(0);
          expect(room.members).toEqual(["ada", "grace"]);
          // Refused for any other reason, it gives up.
          last().drop(1008, "speaks for another");
          yield* TestClock.adjust(0);
          expect(yield* closedOf(channel)).toEqual(
            new Room.Closed({
              url,
              code: 1008,
              reason: "speaks for another",
            })
          );
        })
      )
  );

  /**
   * Moves the clock on `ms`, a millisecond at a time, as the relay refuses
   * each socket the room dials meanwhile: its name is taken. Returns when the
   * room dialed each, from now.
   */
  const refusing = (relay: { readonly dialed: Stub[] }, ms: number) =>
    Effect.gen(function* () {
      const dialedAt: number[] = [];
      for (let now = 0; now <= ms; now++) {
        const last = relay.dialed.at(-1)!;
        if (last.readyState === 0) {
          dialedAt.push(now);
          last.open();
          yield* TestClock.adjust(0);
          last.drop(1008, "name taken");
        }
        yield* TestClock.adjust(1);
      }
      return dialedAt;
    });

  it.effect(
    "tries a name taken as it comes in again for a second, soon and then less often, as its own may be held by a socket the relay hasn't seen close, and then says it is taken, whatever reconnectFor says",
    () =>
      run(
        Effect.gen(function* () {
          for (const reconnectFor of [undefined, 0]) {
            const { relay, joining } = stubbed(
              reconnectFor === undefined ? {} : { reconnectFor }
            );
            const taken = yield* Effect.forkChild(Effect.flip(joining), {
              startImmediately: true,
            });
            yield* TestClock.adjust(0);
            expect(yield* refusing(relay, 3000)).toEqual([
              0, 10, 30, 70, 150, 310, 510, 710, 910, 1110,
            ]);
            expect(yield* Fiber.join(taken)).toEqual(
              new Room.Closed({ url, code: 1008, reason: "name taken" })
            );
          }
        })
      )
  );

  it.effect(
    "comes in on a later try once the relay has seen the socket that held its name close",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, joining, last } = stubbed({ reconnectFor: 0 });
          const fiber = yield* Effect.forkChild(joining, {
            startImmediately: true,
          });
          yield* TestClock.adjust(0);
          last().open();
          yield* TestClock.adjust(0);
          last().drop(1008, "name taken");
          yield* TestClock.adjust(9);
          expect(relay.dialed.length).toBe(1);
          yield* TestClock.adjust(1);
          expect(relay.dialed.length).toBe(2);
          last().open();
          yield* TestClock.adjust(0);
          last().say(notice({ joined: "ada" }));
          const room = yield* Fiber.join(fiber);
          expect(room.members).toEqual(["ada"]);
        })
      )
  );

  it.effect(
    "tries a name taken a second more once reconnectFor is out, when its first socket dropped before the relay let it in",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, joining, last } = stubbed({ reconnectFor: 1000 });
          const taken = yield* Effect.forkChild(Effect.flip(joining), {
            startImmediately: true,
          });
          yield* TestClock.adjust(0);
          last().open();
          yield* TestClock.adjust(0);
          last().drop();
          // For reconnectFor as it connects again, then a second as it
          // first comes in, since the relay never let it in.
          expect(yield* refusing(relay, 5000)).toEqual([
            100, 300, 700, 1500, 1510, 1530, 1570, 1650, 1810, 2010, 2210, 2410,
            2610,
          ]);
          expect(yield* Fiber.join(taken)).toEqual(
            new Room.Closed({ url, code: 1008, reason: "name taken" })
          );
        })
      )
  );

  it.effect(
    "tries a name taken after it came in again for as long as reconnectFor says, and no longer",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed({ reconnectFor: 1000 });
          const channel = yield* (yield* join).channel("game");
          last().drop();
          expect(yield* refusing(relay, 3000)).toEqual([
            50, 150, 350, 750, 1550,
          ]);
          expect(yield* closedOf(channel)).toEqual(
            new Room.Closed({ url, code: 1008, reason: "name taken" })
          );
        })
      )
  );

  it.effect(
    "fails to join, at once, when the relay refuses it for another reason than its name",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, joining, last } = stubbed();
          const refused = yield* Effect.forkChild(Effect.flip(joining), {
            startImmediately: true,
          });
          yield* TestClock.adjust(0);
          last().open();
          yield* TestClock.adjust(0);
          last().drop(1008, "room full");
          yield* TestClock.adjust(0);
          expect(yield* Fiber.join(refused)).toEqual(
            new Room.Closed({ url, code: 1008, reason: "room full" })
          );
          yield* TestClock.adjust(60_000);
          expect(relay.dialed.length).toBe(1);
        })
      )
  );

  it.effect(
    "sends a socket that comes back what was said since the last one came back, and nothing it sent before",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed();
          const channel = yield* (yield* join).channel("game");
          const send = (byte: number) => channel.send(new Uint8Array([byte]));
          const back = Effect.gen(function* () {
            const dialed = relay.dialed.length;
            last().drop();
            yield* TestClock.adjust(0);
            yield* send(dialed);
            yield* TestClock.adjust(50);
            expect(relay.dialed.length).toBe(dialed + 1);
            last().open();
            yield* TestClock.adjust(0);
            last().say(notice({ joined: "ada" }));
            return last();
          });
          const second = yield* back;
          yield* send(10);
          expect(second.sent).toEqual([
            yield* sealed("ada", new Uint8Array([1])),
            yield* sealed("ada", new Uint8Array([10])),
          ]);
          const third = yield* back;
          expect(third.sent).toEqual([
            yield* sealed("ada", new Uint8Array([2])),
          ]);
        })
      )
  );

  it.effect(
    "fails Driver.run of the game with Room.Closed, which the program catches by its tag",
    () =>
      run(
        Effect.gen(function* () {
          const display = Driver.makeManualDisplay();
          const { relay, join, last } = stubbed();
          const room = yield* join;
          const online = Driver.run(
            Effect.flatMap(
              Session.make(CoinGame, {
                me: "ada",
                others: ["grace"],
                hz: HZ,
              }).pipe(Seed.withSeed(5)),
              (session) => Session.connect(session, room, { channel: "game" })
            )
          ).pipe(
            Seed.withSeed(0),
            Effect.catchTag("RoomClosed", (closed) => Effect.succeed(closed)),
            Effect.provideService(Driver.Display, display)
          );
          const fiber = yield* Effect.forkChild(online, {
            startImmediately: true,
          });
          yield* TestClock.adjust(0);
          let now = 0;
          for (let i = 0; i < 5; i++) {
            display.frame(now);
            now += 1000 / 30;
          }
          // The relay refuses it, and a new socket would be refused too.
          last().drop(1008, "speaks for another");
          yield* TestClock.adjust(0);
          display.frame(now);
          expect(yield* Fiber.join(fiber)).toEqual(
            new Room.Closed({
              url,
              code: 1008,
              reason: "speaks for another",
            })
          );
          expect(display.pending).toBe(0);
          expect(relay.dialed).toHaveLength(1);
        })
      )
  );

  it.effect(
    "hands its open socket what its channels say as they say it, so the socket has it all before it closes with the scope",
    () =>
      run(
        Effect.gen(function* () {
          const { join, last } = stubbed();
          const leaving = yield* Scope.make();
          const room = yield* join.pipe(Scope.provide(leaving));
          const socket = last();
          const channel = yield* room
            .channel("game")
            .pipe(Scope.provide(leaving));
          yield* channel.send(new Uint8Array([0]));
          yield* channel.send(new Uint8Array([1]));
          // No time has passed, and nothing else has run.
          expect(socket.sent).toEqual([
            yield* sealed("ada"),
            yield* sealed("ada", new Uint8Array([0])),
            yield* sealed("ada", new Uint8Array([1])),
          ]);
          yield* Scope.close(leaving, Exit.void);
          expect(socket.sent.at(-1)).toEqual(
            yield* Message.encodeEnvelope({
              from: "ada",
              channel: "game",
              toggles: 2,
            })
          );
          expect(socket.closedWith).toEqual([1000]);
        })
      )
  );

  it.effect(
    "keeps for the next socket what is said as its socket drops, and closes at once with the scope while none is open, dropping what it kept",
    () =>
      run(
        Effect.gen(function* () {
          const { relay, join, last } = stubbed();
          const leaving = yield* Scope.make();
          const room = yield* join.pipe(Scope.provide(leaving));
          const first = last();
          const channel = yield* room.channel("game");
          first.drop();
          yield* channel.send(new Uint8Array([1]));
          expect(first.sent).toEqual([yield* sealed("ada")]);
          yield* TestClock.adjust(50);
          last().open();
          yield* TestClock.adjust(0);
          expect(last().sent).toEqual([
            yield* sealed("ada", new Uint8Array([1])),
          ]);
          last().drop();
          relay.down = true;
          yield* TestClock.adjust(50);
          yield* channel.send(new Uint8Array([2]));
          const dialed = relay.dialed.length;
          const closing = yield* Effect.forkChild(
            Scope.close(leaving, Exit.void),
            { startImmediately: true }
          );
          yield* TestClock.adjust(0);
          expect(closing.pollUnsafe()).toEqual(Exit.void);
          expect(relay.dialed).toHaveLength(dialed);
          expect(relay.dialed.flatMap((socket) => socket.sent).length).toBe(2);
        })
      )
  );
});
