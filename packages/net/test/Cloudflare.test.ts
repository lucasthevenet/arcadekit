/**
 * The rooms of `@arcadekit/net/Relay/Cloudflare`, deployed as a game deploys
 * them and run in workerd on this machine by Alchemy's test harness, with no
 * Cloudflare account. test/gameRelay.ts is the game's Worker. Each case
 * drives it over real sockets, as peers do.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Alchemy from "alchemy";
import { Effect, Exit, Layer, Option, Schedule } from "effect";
import type { Scope } from "effect";
import * as HttpClient from "effect/http/HttpClient";
import { beforeAll as beforeFile } from "vitest";
import { WebSocket } from "ws";

import { Message, Relay } from "../src/index.ts";
import GameRelay from "./gameRelay.ts";

// What Alchemy keeps of this run, the stack's state, the Worker's bundle and
// the rooms' storage, and what it keeps in the user's home, its profiles and
// the registry by which Workers on one machine find each other, in a folder
// of this run's own, removed once the harness has stopped workerd. So two
// runs on one machine share nothing.
const scratch = mkdtempSync(path.join(tmpdir(), "arcadekit-relay-"));
process.env["ALCHEMY_HOME"] = path.join(scratch, "home");
process.env["XDG_STATE_HOME"] = path.join(scratch, "state");
// Alchemy sends what it was asked to do to its own telemetry unless told not to.
process.env["ALCHEMY_TELEMETRY_DISABLED"] = "1";
// What a beforeAll returns runs after every afterAll, the harness's own last.
// The harness also makes an empty `.alchemy` in the working directory, which
// is left, as git ignores it and another run may have made it.
beforeFile(() => () => rmSync(scratch, { recursive: true, force: true }));

const Stack = Alchemy.Stack(
  "arcadekit-net-test",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const relay = yield* GameRelay;
    return { url: relay.url };
  })
);

const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
  dotAlchemy: path.join(scratch, ".alchemy"),
});

// `deploy` and `destroy` build Alchemy's context again, and with the layers
// the harness has built already they get one whose `.alchemy` is the working
// directory's, not `dotAlchemy`. With layers of their own they keep to it.
const ownLayers = Effect.provideServiceEffect(
  Layer.CurrentMemoMap,
  Layer.makeMemoMap
);

const stack = beforeAll(ownLayers(deploy(Stack)));
afterAll(ownLayers(destroy(Stack)));

/** Where a peer asks to join `room`, of the Worker's rooms of a kind. */
const addressOf = (
  rooms: "open" | "pairs" | "proven",
  room: string,
  peer: string
) =>
  Effect.gen(function* () {
    const { url } = yield* stack;
    return Relay.address(`${url?.replace(/^http/, "ws")}/${rooms}`, {
      room,
      peer,
    });
  });

/** A peer, by the ws library, and what the room sent it. */
interface Peer {
  readonly socket: WebSocket;
  /** The notices it was sent, in text, in the order they came. */
  readonly heard: string[];
  /** The messages it was passed, in bytes. */
  readonly passed: Uint8Array[];
  /** How its socket closed, once it has. */
  closed?: { readonly code: number; readonly reason: string };
}

/** What a room answered a peer that asked to join. */
type Answer =
  | { readonly _tag: "Admitted"; readonly peer: Peer }
  | {
      readonly _tag: "Refused";
      readonly status: number;
      readonly message: string;
    };

/** Asks to join at an address, for as long as the scope: a socket the scope's end drops. */
const ask = (address: string): Effect.Effect<Answer, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<Answer>((resume) => {
      const socket = new WebSocket(address);
      const peer: Peer = { socket, heard: [], passed: [] };
      socket.on("message", (data, binary) => {
        const bytes = Buffer.concat(
          Array.isArray(data) ? data : [new Uint8Array(data)]
        );
        if (binary) {
          peer.passed.push(new Uint8Array(bytes));
        } else {
          peer.heard.push(bytes.toString());
        }
      });
      socket.on("close", (code, reason) => {
        peer.closed = { code, reason: reason.toString() };
      });
      socket.on("open", () =>
        resume(Effect.succeed({ _tag: "Admitted", peer }))
      );
      socket.on("unexpected-response", (_request, response) => {
        let message = "";
        response.on("data", (chunk: Buffer) => {
          message += chunk.toString();
        });
        response.on("end", () =>
          resume(
            Effect.succeed({
              _tag: "Refused",
              status: response.statusCode ?? 0,
              message,
            })
          )
        );
      });
      socket.on("error", (error) => resume(Effect.die(error)));
      return Effect.sync(() => socket.terminate());
    }),
    (answer) =>
      Effect.sync(() => {
        if (answer._tag === "Admitted") {
          answer.peer.socket.terminate();
        }
      })
  );

/** Joins at an address, which the room must admit. */
const join = (address: string) =>
  ask(address).pipe(
    Effect.flatMap((answer) =>
      answer._tag === "Admitted"
        ? Effect.succeed(answer.peer)
        : Effect.die(
            new Error(
              `${address} was refused with ${answer.status}: ${answer.message}`
            )
          )
    )
  );

/**
 * Reads a peer's state until `done` holds of it, and gives what it last
 * read. Gives up after 10 seconds, for the test to say what was missing.
 */
const until = <A>(read: () => A, done: (value: A) => boolean) =>
  Effect.sync(read).pipe(
    Effect.repeat({
      until: done,
      schedule: Schedule.spaced("20 millis"),
      times: 500,
    })
  );

/** A notice of the room, in text, as the room sends it. */
const notice = (told: Message.Notice): string => Message.encodeNotice(told);

/** Gives what a peer heard once it has heard every one of `notices`. */
const hears = (peer: Peer, ...notices: Message.Notice[]) =>
  until(
    () => [...peer.heard],
    (heard) => notices.every((told) => heard.includes(notice(told)))
  );

/** The refusal `Relay.join` gives `peer`, to compare a room's answer with. */
const refusalOf = (
  room: string,
  peer: string,
  proven: Relay.Proven,
  present: readonly string[],
  options?: Relay.Options
) => {
  const refused = Exit.findErrorOption(
    Relay.join(
      Relay.address("ws://relay", { room, peer }),
      proven,
      present.map((name) => ({ room, peer: name })),
      options
    )
  ).pipe(Option.getOrUndefined);
  return {
    _tag: "Refused",
    status: refused?.status,
    message: refused?.message,
  };
};

/** A peer on a bare TCP socket, which answers nothing the room sends. */
interface Bare {
  readonly socket: Socket;
  /** Every byte the room sent after its 101. */
  readonly got: Buffer[];
}

/** Joins at an address over a bare socket, for as long as the scope. */
const bare = (address: string): Effect.Effect<Bare, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<Bare>((resume) => {
      const url = new URL(address);
      const got: Buffer[] = [];
      let head = "";
      const socket = connect(Number(url.port), url.hostname, () => {
        socket.write(
          [
            `GET ${url.pathname}${url.search} HTTP/1.1`,
            `Host: ${url.host}`,
            "Upgrade: websocket",
            "Connection: Upgrade",
            `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
            "Sec-WebSocket-Version: 13",
            "",
            "",
          ].join("\r\n")
        );
      });
      socket.on("data", (chunk: Buffer) => {
        if (head.includes("\r\n\r\n")) {
          got.push(chunk);
          return;
        }
        head += chunk.toString("latin1");
        const end = head.indexOf("\r\n\r\n");
        if (end === -1) {
          return;
        }
        // What came with the head, after it, is the room's first frames.
        const after = Buffer.from(head.slice(end + 4), "latin1");
        if (after.length > 0) {
          got.push(after);
        }
        resume(
          head.startsWith("HTTP/1.1 101")
            ? Effect.succeed({ socket, got })
            : Effect.die(new Error(`${address} got ${head.split("\r\n")[0]}`))
        );
      });
      socket.on("error", (error) => resume(Effect.die(error)));
      return Effect.sync(() => socket.destroy());
    }),
    ({ socket }) => Effect.sync(() => socket.destroy())
  );

/**
 * A frame from a client: masked, with `first` its first byte, the FIN bit,
 * the three reserved bits and the opcode.
 */
const frame = (first: number, payload: Buffer): Buffer => {
  const mask = randomBytes(4);
  const { length } = payload;
  let head: Buffer;
  if (length < 126) {
    head = Buffer.from([first, 0x80 | length]);
  } else if (length < 65_536) {
    head = Buffer.from([first, 0x80 | 126, 0, 0]);
    head.writeUInt16BE(length, 2);
  } else {
    head = Buffer.alloc(10);
    head.writeUInt8(first, 0);
    head.writeUInt8(0x80 | 127, 1);
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  const masked = Buffer.alloc(length);
  for (let at = 0; at < length; at++) {
    masked[at] = payload[at]! ^ mask[at % 4]!;
  }
  return Buffer.concat([head, mask, masked]);
};

/** The frames a server sent, unmasked, as far as they have come whole. */
const framesOf = (bytes: Buffer) => {
  const frames: { readonly opcode: number; readonly payload: Buffer }[] = [];
  let at = 0;
  while (at + 2 <= bytes.length) {
    const short = bytes[at + 1]! & 0x7f;
    const [start, length] =
      short === 126
        ? [at + 4, bytes.readUInt16BE(at + 2)]
        : short === 127
          ? [at + 10, Number(bytes.readBigUInt64BE(at + 2))]
          : [at + 2, short];
    if (start + length > bytes.length) {
      break;
    }
    frames.push({
      opcode: bytes[at]! & 0x0f,
      payload: bytes.subarray(start, start + length),
    });
    at = start + length;
  }
  return frames;
};

/** The code and reason of the close frame a bare peer was sent, once it has been. */
const closeOf = (peer: Bare) =>
  until(
    () =>
      framesOf(Buffer.concat(peer.got))
        .filter(({ opcode }) => opcode === 0x8)
        .map(({ payload }) => ({
          code: payload.readUInt16BE(0),
          reason: payload.subarray(2).toString(),
        }))[0],
    (close) => close !== undefined
  );

for (const [how, leave] of [
  ["drops with no close frame", (socket: WebSocket) => socket.terminate()],
  ["closes with no code", (socket: WebSocket) => socket.close()],
  ["closes with 1000", (socket: WebSocket) => socket.close(1000, "bye")],
] as const) {
  test(
    `a peer that ${how} is announced to the room once, and its name is free again`,
    Effect.scoped(
      Effect.gen(function* () {
        const room = `leaves-${how.replaceAll(" ", "-")}`;
        const grace = yield* join(yield* addressOf("open", room, "grace"));
        const ada = yield* join(yield* addressOf("open", room, "ada"));
        yield* hears(grace, { joined: "ada" });
        leave(ada.socket);
        yield* hears(grace, { left: "ada" });
        // A second notice of the same leaving would come right after the first.
        yield* Effect.sleep("300 millis");
        yield* join(yield* addressOf("open", room, "ada"));
        const heard = yield* until(
          () => [...grace.heard],
          (all) => all.length >= 4
        );
        expect(heard).toEqual(
          [
            { joined: "grace" },
            { joined: "ada" },
            { left: "ada" },
            { joined: "ada" },
          ].map(notice)
        );
      })
    ),
    60_000
  );
}

test(
  "a socket the room closed and still lists gets nothing, and the others get what is theirs",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "dead";
      const grace = yield* join(yield* addressOf("open", room, "grace"));
      const cy = yield* join(yield* addressOf("open", room, "cy"));
      // mallory never answers the close the room sends, so the room lists her
      // socket until it ends, and a send to it throws.
      const mallory = yield* bare(yield* addressOf("open", room, "mallory"));
      const ada = yield* join(yield* addressOf("open", room, "ada"));
      yield* hears(cy, { joined: "mallory" }, { joined: "ada" });
      mallory.socket.write(frame(0x81, Buffer.from("not bytes")));
      expect(yield* closeOf(mallory)).toEqual({
        code: 1007,
        reason: "not a message",
      });

      grace.socket.close();
      for (const peer of [ada, cy]) {
        expect(yield* hears(peer, { left: "grace" })).toContain(
          notice({ left: "grace" })
        );
      }
      const bob = yield* join(yield* addressOf("open", room, "bob"));
      for (const peer of [ada, cy]) {
        expect(yield* hears(peer, { joined: "bob" })).toContain(
          notice({ joined: "bob" })
        );
      }
      expect(yield* hears(bob, { joined: "ada" }, { joined: "cy" })).toEqual(
        expect.arrayContaining([
          notice({ joined: "ada" }),
          notice({ joined: "cy" }),
        ])
      );
    })
  ),
  60_000
);

// workerd ends the socket of a peer that breaks the WebSocket protocol with an
// error, and not with a close.
for (const [room, what, first, payload] of [
  ["opcode", "a frame of a reserved opcode", 0x83, 1],
  ["bit", "a frame with a reserved bit set", 0xc2, 4],
  // workerd reads a message of 32 MiB at most.
  ["large", "a frame larger than workerd reads", 0x82, 33 << 20],
] as const) {
  test(
    `the room is told that a peer who sent ${what} left`,
    Effect.scoped(
      Effect.gen(function* () {
        const grace = yield* join(yield* addressOf("open", room, "grace"));
        const eve = yield* bare(yield* addressOf("open", room, "eve"));
        yield* hears(grace, { joined: "eve" });
        eve.socket.write(frame(first, Buffer.alloc(payload, "x")));
        expect(yield* hears(grace, { left: "eve" })).toEqual(
          [{ joined: "grace" }, { joined: "eve" }, { left: "eve" }].map(notice)
        );
      })
    ),
    60_000
  );
}

test(
  "an envelope reaches the others as it was sent, whatever it carries, and one in another's name closes its sender's socket",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "messages";
      const grace = yield* join(yield* addressOf("open", room, "grace"));
      const ada = yield* join(yield* addressOf("open", room, "ada"));
      yield* hears(grace, { joined: "ada" });
      // The room reads the envelope, and none of the bytes in it.
      const sent = yield* Message.encodeEnvelope({
        from: "ada",
        channel: "game",
        toggles: 1,
        bytes: new Uint8Array([7, 7, 7]),
      });
      ada.socket.send(sent);
      expect(
        yield* until(
          () => [...grace.passed],
          (passed) => passed.length > 0
        )
      ).toEqual([sent]);

      const forged = yield* Message.encodeEnvelope({
        from: "grace",
        channel: "game",
        toggles: 1,
      });
      ada.socket.send(forged);
      expect(
        yield* until(
          () => ada.closed,
          (closed) => closed !== undefined
        )
      ).toEqual({ code: 1008, reason: "speaks for another" });
      yield* hears(grace, { left: "ada" });
      expect(grace.passed).toEqual([sent]);
    })
  ),
  60_000
);

test(
  "an envelope for one member reaches it alone, and one for it in another's name closes its sender's socket",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "whispers";
      const grace = yield* join(yield* addressOf("open", room, "grace"));
      const edsger = yield* join(yield* addressOf("open", room, "edsger"));
      const ada = yield* join(yield* addressOf("open", room, "ada"));
      yield* hears(grace, { joined: "edsger" }, { joined: "ada" });
      yield* hears(edsger, { joined: "ada" });
      const envelope = (from: string, value: number) =>
        Message.encodeEnvelope({
          from,
          to: "edsger",
          channel: "game",
          toggles: 1,
          bytes: new Uint8Array([value]),
        });
      const toEdsger = yield* envelope("ada", 1);
      const toAll = yield* Message.encodeEnvelope({
        from: "ada",
        channel: "game",
        toggles: 1,
        bytes: new Uint8Array([2]),
      });
      ada.socket.send(toEdsger);
      ada.socket.send(toAll);
      expect(
        yield* until(
          () => [...edsger.passed],
          (passed) => passed.length >= 2
        )
      ).toEqual([toEdsger, toAll]);
      expect(
        yield* until(
          () => [...grace.passed],
          (passed) => passed.length >= 1
        )
      ).toEqual([toAll]);

      ada.socket.send(yield* envelope("grace", 3));
      expect(
        yield* until(
          () => ada.closed,
          (closed) => closed !== undefined
        )
      ).toEqual({ code: 1008, reason: "speaks for another" });
      yield* hears(edsger, { left: "ada" });
      expect(edsger.passed).toEqual([toEdsger, toAll]);
      expect(grace.passed).toEqual([toAll]);
    })
  ),
  60_000
);

test(
  "a room of two peers refuses a third, with the status and the message of Relay.join",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "full";
      yield* join(yield* addressOf("pairs", room, "ada"));
      yield* join(yield* addressOf("pairs", room, "grace"));
      expect(yield* ask(yield* addressOf("pairs", room, "cy"))).toEqual(
        refusalOf(room, "cy", Relay.anyone, ["ada", "grace"], { maxPeers: 2 })
      );
    })
  ),
  60_000
);

test(
  "a request that opens no socket, as a link preview sends, is answered 426 and takes no seat and no name",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "previewed";
      const { url } = yield* stack;
      const response = yield* HttpClient.get(
        Relay.address(`${url}/pairs`, { room, peer: "ghost" })
      );
      expect(response.status).toBe(426);
      // A room of two still admits two, one of them under the name asked for.
      const ghost = yield* join(yield* addressOf("pairs", room, "ghost"));
      yield* join(yield* addressOf("pairs", room, "ada"));
      expect(yield* hears(ghost, { joined: "ada" })).toEqual([
        notice({ joined: "ghost" }),
        notice({ joined: "ada" }),
      ]);
    })
  ),
  60_000
);

test(
  "a second peer of a taken name, and an address with no name, are refused with the status and the message of Relay.join",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "taken";
      yield* join(yield* addressOf("open", room, "ada"));
      expect(yield* ask(yield* addressOf("open", room, "ada"))).toEqual(
        refusalOf(room, "ada", Relay.anyone, ["ada"])
      );
      const nameless = (yield* addressOf("open", room, "ada")).replace(
        /\?.*$/u,
        ""
      );
      expect(yield* ask(nameless)).toEqual({
        _tag: "Refused",
        status: 400,
        message: expect.stringContaining("is not a relay's address"),
      });
    })
  ),
  60_000
);

test(
  "a room that proves who connects refuses a name the proof does not give, with the proof's own refusal when it fails",
  Effect.scoped(
    Effect.gen(function* () {
      const room = "proven";
      const { url } = yield* stack;
      const token = yield* HttpClient.get(`${url}/login?peer=ada`).pipe(
        Effect.flatMap((response) => response.text)
      );
      const withToken = (address: string, given: string) =>
        `${address}&token=${encodeURIComponent(given)}`;

      expect(
        yield* ask(withToken(yield* addressOf("proven", room, "grace"), token))
      ).toEqual(refusalOf(room, "grace", "ada", []));
      expect(
        yield* ask(withToken(yield* addressOf("proven", room, "ada"), "forged"))
      ).toEqual({
        _tag: "Refused",
        status: 401,
        message: "No session has that token.",
      });
      const ada = yield* ask(
        withToken(yield* addressOf("proven", room, "ada"), token)
      );
      // A peer with no token is a guest, under a free name.
      const guest = yield* ask(yield* addressOf("proven", room, "cy"));
      expect([ada._tag, guest._tag]).toEqual(["Admitted", "Admitted"]);
    })
  ),
  60_000
);
