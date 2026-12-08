import { describe, expect, it } from "@effect/vitest";
import { Replay } from "arcadekit";
import { Effect, Exit } from "effect";

import { failure, unwrap } from "../../arcadekit/test/checks.ts";
import { Message } from "../src/index.ts";
import { kindOf } from "../src/Session/frame.ts";

describe("saving and replaying", () => {
  it.effect(
    "writes a message and a recording in the same bytes as before",
    () =>
      Effect.gen(function* () {
        // Bytes written once, so a change to how either is laid out, an upgrade
        // of Effect's SchemaBinary included, fails here and not on a peer.
        const hex = (bytes: Uint8Array): string =>
          Buffer.from(bytes).toString("hex");
        const bytesOf = (text: string): Uint8Array =>
          Uint8Array.from(Buffer.from(text, "hex"));
        const message = {
          from: "ada",
          tick: 12,
          actions: [{ name: "g/Move", payload: { dx: 1 } }],
          hashChecks: [{ tick: 11, hash: 4_294_967_295 }],
          made: {
            alike: "v1",
            game: 99,
            hz: 60,
            peers: ["ada", "bob"],
            start: 0,
          },
          last: true as const,
          heard: 10,
          at: 12,
          lead: -3,
        };
        const messageBytes =
          "4921d1e95f1c73fa29cc3f07181801036164610c010a000302160afeffffff1f1401120003107b226478223a317d0c672f4d6f7665130109020361646103626f62c60102763101780014";
        expect(hex(yield* Message.encode(message))).toBe(messageBytes);
        expect(Message.decode(bytesOf(messageBytes))).toEqual(
          Exit.succeed(message)
        );

        const recordingBytes =
          "73208895aad41f34022a09a8faeec319087b226478223a317da18ac6d52d00b0deb7ce4606672f4d6f7665a887b0f34a03616461070b02feffffff1fe1cab791280ef9cde0ca3200d1dacea33504b0d1d6d56218011600a4e1d8da050200a1f885d80610111111111111913ff1c7a6a76a80890f";
        const recording = yield* Replay.decode(bytesOf(recordingBytes));
        expect(recording).toEqual({
          seed: 7,
          start: 0,
          end: 2,
          endHash: 123_456,
          deltas: [{ tick: 0, delta: 1 / 60 }],
          log: [
            { tick: 0, name: "g/Move", payload: { dx: 1 }, from: "ada" },
            { tick: 1, hash: 4_294_967_295 },
          ],
        });
        expect(hex(yield* Replay.encode(recording))).toBe(recordingBytes);

        // What the peers of a session ordered by a host say.
        const played = {
          first: 7,
          actions: [{ name: "g/Move", payload: { dx: 1 } }],
          heard: 10,
          last: true as const,
        };
        const playedBytes =
          "2221b521ac2cbd712dad020e011401120005107b226478223a317d0c672f4d6f766514";
        expect(hex(yield* Message.encodePlayed(played))).toBe(playedBytes);
        expect(Message.decodePlayed(bytesOf(playedBytes))).toEqual(
          Exit.succeed(played)
        );
        // A peer that runs ahead says the tick it is at, and each action
        // that names an earlier one says how many ticks before.
        const ahead = {
          first: 7,
          actions: [
            { name: "g/Move", payload: { dx: 1 }, ago: 2 },
            { name: "g/Move", payload: { dx: 2 } },
          ],
          heard: 10,
          at: 14,
        };
        const aheadBytes =
          "3121b521ac2cbd712dad010e1c2302140007107b226478223a317d02040c672f4d6f76650c0005107b226478223a327d0114";
        expect(hex(yield* Message.encodePlayed(ahead))).toBe(aheadBytes);
        expect(Message.decodePlayed(bytesOf(aheadBytes))).toEqual(
          Exit.succeed(ahead)
        );
        const turn = {
          tick: 12,
          actions: [{ from: "bob", name: "g/Move", payload: { dx: 1 } }],
          hashChecks: [{ tick: 13, hash: 4_294_967_295 }],
        };
        const turnBytes =
          "3121d5fbb0451d5c081801180c010a0003021a0afeffffff1f1801160007107b226478223a317d0c672f4d6f766506626f62";
        expect(hex(yield* Message.encodeTurn(turn))).toBe(turnBytes);
        expect(Message.decodeTurn(bytesOf(turnBytes))).toEqual(
          Exit.succeed(turn)
        );
        // The host, or a peer that follows it, answers a peer that asks to be
        // let in with what the game is, and who its host is.
        const made = { alike: "v1", game: 99, hz: 60, host: "bob" };
        const madeBytes = "15212958b9121b7573390ac601027631017803626f62";
        expect(hex(yield* Message.encodeMade(made))).toBe(madeBytes);
        expect(Message.decodeMade(bytesOf(madeBytes))).toEqual(
          Exit.succeed(made)
        );
        // Each is read only as itself.
        expect(Exit.isFailure(Message.decodeTurn(bytesOf(playedBytes)))).toBe(
          true
        );
        expect(Exit.isFailure(Message.decodePlayed(bytesOf(turnBytes)))).toBe(
          true
        );
        expect(Exit.isFailure(Message.decode(bytesOf(turnBytes)))).toBe(true);
        for (const other of [messageBytes, playedBytes, turnBytes]) {
          expect(Exit.isFailure(Message.decodeMade(bytesOf(other)))).toBe(true);
        }
        expect(Exit.isFailure(Message.decode(bytesOf(madeBytes)))).toBe(true);
        expect(Exit.isFailure(Message.decodePlayed(bytesOf(madeBytes)))).toBe(
          true
        );
        expect(Exit.isFailure(Message.decodeTurn(bytesOf(madeBytes)))).toBe(
          true
        );

        // What a peer that comes to a host's game says, and is told.
        const ask = {
          id: 2_147_483_647,
          game: 99,
          hz: 60,
          alike: "v1",
          hello: new TextEncoder().encode(JSON.stringify({ ticket: "t-1" })),
          watch: true as const,
        };
        const askBytes =
          "282170f2f96e28e08d1307feffffff0fc601107b227469636b6574223a22742d31227d027631017801";
        expect(hex(yield* Message.encodeAsk(ask))).toBe(askBytes);
        expect(Message.decodeAsk(bytesOf(askBytes))).toEqual(Exit.succeed(ask));
        const refused = { id: 3, refusal: { _tag: "Full", seats: 8 } };
        const refusedBytes =
          "2521a2884283abf044a10106197b225f746167223a2246756c6c222c227365617473223a387d";
        expect(hex(yield* Message.encodeRefused(refused))).toBe(refusedBytes);
        expect(Message.decodeRefused(bytesOf(refusedBytes))).toEqual(
          Exit.succeed(refused)
        );
        const piece = {
          id: 3,
          at: 1,
          of: 5,
          tick: 150,
          bytes: new Uint8Array([65, 75, 83, 86, 255]),
        };
        const pieceBytes = "14218dd210bfd26b544f0602ac0205414b5356ff0a";
        expect(hex(yield* Message.encodePiece(piece))).toBe(pieceBytes);
        expect(Message.decodePiece(bytesOf(pieceBytes))).toEqual(
          Exit.succeed(piece)
        );
        const have = { id: 3, have: 4 };
        const haveBytes = "0c2185f01481679e7e9c000608";
        expect(hex(yield* Message.encodeHave(have))).toBe(haveBytes);
        expect(Message.decodeHave(bytesOf(haveBytes))).toEqual(
          Exit.succeed(have)
        );
        // What it says once it has all of its save.
        const haveAll = { id: 3, have: 5, heard: 151 };
        const haveAllBytes = "0e2185f01481679e7e9c01060aae02";
        expect(hex(yield* Message.encodeHave(haveAll))).toBe(haveAllBytes);
        expect(Message.decodeHave(bytesOf(haveAllBytes))).toEqual(
          Exit.succeed(haveAll)
        );
        const gone = { tick: 300 };
        const goneBytes = "0c216b96e29f57ecee5800d804";
        expect(hex(yield* Message.encodeGone(gone))).toBe(goneBytes);
        expect(Message.decodeGone(bytesOf(goneBytes))).toEqual(
          Exit.succeed(gone)
        );
        // What it says under an ask it let in and has let go of.
        const goneUnder = { tick: 300, id: 2_147_483_647 };
        const goneUnderBytes = "11216b96e29f57ecee5801feffffff0fd804";
        expect(hex(yield* Message.encodeGone(goneUnder))).toBe(goneUnderBytes);
        expect(Message.decodeGone(bytesOf(goneUnderBytes))).toEqual(
          Exit.succeed(goneUnder)
        );
        // How early a word of a peer that runs ahead came to its host.
        const pace = { tick: 14, early: -3 };
        const paceBytes = "0b21baa9c4c3a08439d1071c";
        expect(hex(yield* Message.encodePace(pace))).toBe(paceBytes);
        expect(Message.decodePace(bytesOf(paceBytes))).toEqual(
          Exit.succeed(pace)
        );
        // Each kind a session says is read by its own decoder alone.
        const kinds: readonly (readonly [
          string,
          string,
          (bytes: Uint8Array) => Exit.Exit<unknown, unknown>,
        ])[] = [
          ["message", messageBytes, Message.decode],
          ["played", playedBytes, Message.decodePlayed],
          ["played", aheadBytes, Message.decodePlayed],
          ["turn", turnBytes, Message.decodeTurn],
          ["made", madeBytes, Message.decodeMade],
          ["ask", askBytes, Message.decodeAsk],
          ["refused", refusedBytes, Message.decodeRefused],
          ["piece", pieceBytes, Message.decodePiece],
          ["have", haveBytes, Message.decodeHave],
          ["gone", goneBytes, Message.decodeGone],
          ["pace", paceBytes, Message.decodePace],
        ];
        for (const [kind, bytes] of kinds) {
          for (const [other, , decode] of kinds) {
            expect(
              Exit.isSuccess(decode(bytesOf(bytes))),
              `${kind} read as ${other}`
            ).toBe(kind === other);
          }
        }
        // A host tells what a peer says to it by its fingerprint alone, at
        // any length, to decode it once.
        for (const [kind, bytes] of kinds) {
          expect(kindOf(bytesOf(bytes)), kind).toBe(
            kind === "played" || kind === "have" || kind === "ask"
              ? kind
              : undefined
          );
        }
        for (const size of [100, 20_000]) {
          const long = yield* Message.encodeAsk({
            ...ask,
            hello: new Uint8Array(size),
          });
          expect(long.length).toBeGreaterThan(size);
          expect(kindOf(long)).toBe("ask");
        }
        expect(kindOf(new Uint8Array())).toBe(undefined);

        // An envelope is read by relays deployed on their own, which a change
        // of its layout would have to be deployed with.
        const envelope = {
          from: "ada",
          to: "grace",
          channel: "duel",
          toggles: 3,
          bytes: new Uint8Array([1, 2, 255]),
        };
        const envelopeBytes =
          "1e2178932a1aef0a42d703046475656c056772616365030102ff0603616461";
        expect(hex(yield* Message.encodeEnvelope(envelope))).toBe(
          envelopeBytes
        );
        expect(Message.decodeEnvelope(bytesOf(envelopeBytes))).toEqual(
          Exit.succeed(envelope)
        );

        // One with no `to` is for everyone in the room, and a relay sends it
        // to every peer but its sender.
        const everyone = {
          from: "ada",
          channel: "duel",
          toggles: 3,
          bytes: new Uint8Array([1, 2, 255]),
        };
        const everyoneBytes =
          "182178932a1aef0a42d702046475656c030102ff0603616461";
        expect(hex(yield* Message.encodeEnvelope(everyone))).toBe(
          everyoneBytes
        );
        expect(Message.decodeEnvelope(bytesOf(everyoneBytes))).toEqual(
          Exit.succeed(everyone)
        );
      })
  );

  it("refuses a message laid out as it was while its hash checks were checkpoints", () => {
    // The message above, as arcadekit wrote it before the field was
    // `hashChecks`. Its layout's fingerprint is not this one's.
    const before = Uint8Array.from(
      Buffer.from(
        "4421f218d829e05c42a21f070c010a000302160afeffffff1f1818036164611401120003107b226478223a317d0c672f4d6f76650f09020361646103626f62c60101780014",
        "hex"
      )
    );
    expect(failure(Message.decode(before)).problem).toBe("not a message");
  });
});

describe("Message.encode and Message.encodeEnvelope", () => {
  /** A payload that throws when a schema reads it, as a getter of a game's own can. */
  const throwing = (): unknown =>
    Object.defineProperty({}, "x", {
      enumerable: true,
      get() {
        throw new Error("bang");
      },
    });

  it.effect(
    "write a message as it is when the Effect runs, not where it is called",
    () =>
      Effect.gen(function* () {
        const message = { from: "ada", tick: 12, actions: [] };
        const writing = Message.encode(message);
        message.tick = 13;
        expect(unwrap(Message.decode(yield* writing)).tick).toBe(13);
      })
  );

  it.effect(
    "refuse a payload that throws when it is read, as one with no JSON form",
    () =>
      Effect.gen(function* () {
        expect(
          yield* Effect.flip(
            Message.encode({
              from: "ada",
              tick: 12,
              actions: [{ name: "sc/Move", payload: throwing() }],
            })
          )
        ).toMatchObject({
          _tag: "MessageInvalid",
          problem: "not a message",
          message: "bang",
        });
      })
  );

  it("refuse an envelope whose count is no whole number, and read none of what an envelope carries", () => {
    for (const toggles of [-1, 1.5]) {
      expect(
        failure(
          Message.encodeEnvelope({ from: "ada", channel: "duel", toggles })
        ).problem
      ).toBe("not an envelope");
    }
    const noise = unwrap(
      Message.encodeEnvelope({
        from: "ada",
        channel: "duel",
        toggles: 1,
        bytes: new Uint8Array([7]),
      })
    );
    expect(unwrap(Message.decodeEnvelope(noise)).bytes).toEqual(
      new Uint8Array([7])
    );
    expect(failure(Message.decodeEnvelope(new Uint8Array([7]))).problem).toBe(
      "not an envelope"
    );
  });
});
