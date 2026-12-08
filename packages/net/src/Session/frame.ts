import { Exit, Schema } from "effect";
import { SchemaBinary } from "effect/encoding";

import * as Message from "../Message.ts";

/**
 * The most bytes a session a host orders says in one frame. A relay takes an
 * envelope of 65,536 bytes at most, by default, and an envelope holds the
 * frame beside the name of the peer that sends it and of the one it is for,
 * each 64 characters at most, as `Relay.join` lets a peer's name be, so 192
 * bytes at most; the channel's name, `CHANNEL` bytes at most; and 30 bytes of
 * its own at most. 61,440 + 2 × 192 + 1,024 + 30 = 62,878 bytes, which leaves
 * 2,658 to spare.
 *
 * @internal
 */
export const FRAME = 61_440;

/**
 * The most bytes the name of the channel a session a host orders plays on
 * takes.
 *
 * @internal
 */
export const CHANNEL = 1024;

/**
 * The most bytes of a save one piece carries, so that the piece fits in a
 * frame. Beside them a piece says how long it is, 3 bytes at most for a frame;
 * which kind it is and its fingerprint, 9; which save it belongs to, where it
 * falls, how many pieces there are and the tick of the save, each a whole
 * number a frame says and so 8 bytes at most, whatever number the peer that
 * asked chose; and how many bytes it carries, 3. 3 + 9 + 4 × 8 + 3 = 47, so
 * 64 leaves 17 to spare.
 *
 * @internal
 */
export const PIECE = FRAME - 64;

/**
 * The greatest number a peer that asks a host to let it in draws for its
 * ask: the one an ask, a refusal and a piece take the most bytes with.
 *
 * @internal
 */
export const MOST_ID = 2_147_483_647;

// The codecs `Message.encodeTurn`, `encodePlayed`, `encodeAsk`,
// `encodeMade` and `encodeRefused` write with.
const turnCodec = SchemaBinary.toCodec(Message.Turn, { fingerprint: true });
const playedCodec = SchemaBinary.toCodec(Message.Played, { fingerprint: true });
const askCodec = SchemaBinary.toCodec(Message.Ask, { fingerprint: true });
const madeCodec = SchemaBinary.toCodec(Message.Made, { fingerprint: true });
const refusedCodec = SchemaBinary.toCodec(Message.Refused, {
  fingerprint: true,
});

/**
 * How many bytes a value takes in its JSON form, which is how an ask carries
 * a hello and a refusal carries why.
 *
 * @internal
 */
export const jsonLength = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value) ?? "").length;

/**
 * How many bytes an ask takes, as `Message.encodeAsk` writes it. Fails on a
 * hello that isn't in its JSON form.
 *
 * @internal
 */
export const askLength = (
  ask: Message.Ask
): Exit.Exit<number, Schema.SchemaError> =>
  Exit.map(Schema.encodeExit(askCodec)(ask), (bytes) => bytes.length);

/**
 * How many bytes what a peer was made with takes, as `Message.encodeMade`
 * writes it.
 *
 * @internal
 */
export const madeLength = (
  made: Message.Made
): Exit.Exit<number, Schema.SchemaError> =>
  Exit.map(Schema.encodeExit(madeCodec)(made), (bytes) => bytes.length);

/**
 * How many bytes a refusal takes, as `Message.encodeRefused` writes it, and
 * fails as `askLength` does.
 *
 * @internal
 */
export const refusedLength = (
  refused: Message.Refused
): Exit.Exit<number, Schema.SchemaError> =>
  Exit.map(Schema.encodeExit(refusedCodec)(refused), (bytes) => bytes.length);

/**
 * How many bytes a turn takes, as `Message.encodeTurn` writes it. Fails on a
 * payload that isn't in its JSON form.
 *
 * @internal
 */
export const turnLength = (
  turn: Message.Turn
): Exit.Exit<number, Schema.SchemaError> =>
  Exit.map(Schema.encodeExit(turnCodec)(turn), (bytes) => bytes.length);

/**
 * How many bytes what a peer sends its host takes, as `Message.encodePlayed`
 * writes it, and fails as `turnLength` does.
 *
 * @internal
 */
export const playedLength = (
  played: Message.Played
): Exit.Exit<number, Schema.SchemaError> =>
  Exit.map(Schema.encodeExit(playedCodec)(played), (bytes) => bytes.length);
