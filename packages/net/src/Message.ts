/**
 * What the peers of a session send each other, and its form in bytes.
 *
 * A peer sends one message for every tick: everything its player issued for
 * that tick, usually nothing, and the hash checks its log recorded since its
 * last message. Its first message also says what it was made with, `Made`,
 * which the others compare with their own before anything else. Every message
 * says how far the peer has heard the others, `heard`, so each peer keeps
 * what it sent until every other peer has it. A peer that leaves the game
 * says so in its last message, `last`, and sends none after it.
 *
 * A session writes its messages as the bytes `Message.encode` writes, and
 * says them on a channel of a room.
 *
 * A session that a host orders sends other messages. A peer that comes to
 * the game asks its host to let it in, `Ask`. The host refuses it,
 * `Refused`, or sends it a save of its game in pieces, `Piece`, and the
 * newcomer says how many it has, `Have`. Then the peer sends its host alone
 * what its player issued, `Played`, and the host sends every peer what each
 * tick held, `Turn`, and tells a peer that runs ahead of it how early its
 * words come, `Pace`. A peer asked that isn't the host, or a host whose game
 * the asker's isn't, answers with what it was made with, `Made`, and a host
 * tells a peer it no longer counts in its game that it is `Gone`. Each has
 * its own `encode` and `decode` here.
 *
 * On the wire, each message goes in an `Envelope`: who sends it, the one
 * peer it is for, if it is for one alone, the channel's name, and the
 * bytes, which a relay passes on unread. Neither the relay nor the room
 * needs a session, a peer or an app.
 * A relay also tells a room who joined it and who left it, with a `Notice`,
 * which it sends as text: an envelope comes as bytes and a notice as text, so
 * what carries them tells the two apart.
 */
import { Cause, Data, Effect, Exit, Schema } from "effect";
import { SchemaBinary } from "effect/encoding";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const Hash = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 4_294_967_295 })
);

/** A peer's hash checks: its world's hash, and at which tick. */
const HashChecks = Schema.Array(Schema.Struct({ tick: Count, hash: Hash }));

/** What a peer was made with, as `Made` says. */
const MadeOf = Schema.Struct({
  /**
   * What the game's data is, as the game names it with `Session.make`'s
   * `alike`. Omitted when it gave none.
   */
  alike: Schema.optionalKey(Schema.String),
  /**
   * A hash of what the game simulates: the systems of the tick in the order
   * they run, the hooks of its states, the actions it handles, and its
   * version. What only draws, plays sound or reads the devices is left out, so
   * a peer that draws the game and one that doesn't play it together.
   */
  game: Hash,
  /** The ticks per second the game runs at. */
  hz: Schema.Finite,
  /** Every peer of the game, in order of name. */
  peers: Schema.Array(Schema.String),
  /** The tick the peer's game begins at. */
  start: Count,
});

/** An action as a peer issued it: its name, and its payload in JSON form. */
const Action = Schema.Struct({ name: Schema.String, payload: Schema.Unknown });

/**
 * What peers send each other: everything one peer issued for one tick. Every
 * peer sends one for every tick, usually with no actions in it. An empty
 * message is how a peer says it has nothing more for that tick.
 *
 * @category Schemas
 */
export const Message = Schema.Struct({
  /** The peer that issued the actions. */
  from: Schema.String,
  /**
   * The tick they apply on: the one that runs once this many ticks have
   * completed, on every peer.
   */
  tick: Count,
  /** The actions, in the order the peer issued them. */
  actions: Schema.Array(Action),
  /**
   * The hash checks the peer's log recorded since its last message: its world's
   * hash, and at which tick. Omitted when there are none.
   */
  hashChecks: Schema.optionalKey(HashChecks),
  /**
   * What the peer was made with. Only the message for the tick its game
   * begins at has it.
   */
  made: Schema.optionalKey(MadeOf),
  /**
   * Whether this is the peer's last message: it leaves the game after this
   * tick, and sends no message for a later one. Only the message for its
   * last tick has it.
   */
  last: Schema.optionalKey(Schema.Literal(true)),
  /**
   * The first tick for which the peer is missing another peer's message. It
   * has every peer's message for each tick before it. A peer keeps what it
   * sent until every other peer has said it heard that far. A message without
   * it says nothing of what its peer heard.
   */
  heard: Schema.optionalKey(Count),
  /**
   * The tick the peer was about to run when it sent this. The others read
   * from it how far behind or ahead of them the peer is.
   */
  at: Schema.optionalKey(Count),
  /**
   * How many ticks the peer found itself ahead of the peer furthest behind
   * it, when it sent this, by the last message it had from each. It counts
   * the time a message takes too, which the others cancel out with their
   * own.
   */
  lead: Schema.optionalKey(Schema.Int),
});

export type Message = typeof Message.Type;

/**
 * An action as a peer issued it: its name, and its payload in JSON form.
 *
 * @category Models
 */
export type Issued = Message["actions"][number];

/**
 * What a peer was made with, as the first message of a peer of a game every
 * peer orders says, with every peer's name and the tick the game begins at.
 * Every peer of such a game is made alike.
 *
 * In a game a host orders, a peer says it to a peer that asks it to let it
 * in, to that peer alone, with who orders its game, `host`, and with no
 * names and no tick: the host, when the other's game is another, and a peer
 * that isn't the host. The peer that asked stops with `Drift.Unlike`. The
 * host says it too, made as the peer is, to each ask of a peer it decides
 * on, or let in and sends its save, twice a second at most: it is there.
 *
 * @category Schemas
 */
export const Made = Schema.Struct({
  alike: MadeOf.fields.alike,
  game: MadeOf.fields.game,
  hz: MadeOf.fields.hz,
  /** Every peer of a game every peer orders, in order of name. */
  peers: Schema.optionalKey(MadeOf.fields.peers),
  /** The tick the game of a peer of a game every peer orders begins at. */
  start: Schema.optionalKey(MadeOf.fields.start),
  /** The peer that orders the game. Omitted when every peer orders it. */
  host: Schema.optionalKey(Schema.String),
});

export type Made = typeof Made.Type;

/**
 * What a peer of a session ordered by a host sends its host alone: what its
 * player issued since it last sent it, numbered, and how far it has the
 * host's turns. A peer that runs ahead of its host says the tick it is at,
 * and each action names the tick it applied it on. The host puts each action
 * on the tick it names, or on the next tick it runs when that one has
 * passed, once, whatever order its messages arrive in and however often.
 *
 * @category Schemas
 */
export const Played = Schema.Struct({
  /**
   * The number of the first of the actions: how many the peer issued before
   * it. A peer numbers what it issues from 0 up, so a host takes each once,
   * in the order it was issued, and the peer sends again from the first the
   * host hasn't put on a tick.
   */
  first: Count,
  /**
   * The actions, in the order the peer issued them. Each names the tick
   * `ago` ticks before `at`: 0, and omitted, for what the peer issued on the
   * tick it is at. A peer that says no `at` names no tick.
   */
  actions: Schema.Array(
    Schema.Struct({ ...Action.fields, ago: Schema.optionalKey(Count) })
  ),
  /**
   * The first tick the peer is missing the host's turn for: it has every
   * turn before it. The host keeps its turns until every peer has said it
   * has them, and sends them again from here to a peer that comes back.
   */
  heard: Count,
  /**
   * The tick the peer was about to run when it sent this, past the turns it
   * has when it runs ahead of its host. The host says how early it came,
   * `Pace`. Omitted by a peer that runs no tick its host hasn't sent.
   */
  at: Schema.optionalKey(Count),
  /**
   * Whether the peer leaves: these are the last of its actions, and it
   * issues none after them. Once the host has put them all on turns, it
   * puts `Session.Left` after them and forgets the peer.
   */
  last: Schema.optionalKey(Schema.Literal(true)),
});

export type Played = typeof Played.Type;

/**
 * What the host of a session sends every peer for each tick it runs: the
 * actions it put on that tick, in the order they apply, and who issued
 * each. A peer runs the tick with them once it has every turn before it. A
 * turn the host has sent is final.
 *
 * @category Schemas
 */
export const Turn = Schema.Struct({
  /** The tick: the one that runs once this many ticks have completed. */
  tick: Count,
  /** The actions, in the order they apply, each with the peer that issued it. */
  actions: Schema.Array(
    Schema.Struct({
      from: Schema.String,
      name: Schema.String,
      payload: Schema.Unknown,
    })
  ),
  /**
   * The hash checks the host's log recorded as it ran this tick, at the tick
   * after it. A peer that hashed otherwise there stops with `Drift.Drifted`.
   * Omitted when there are none.
   */
  hashChecks: Schema.optionalKey(HashChecks),
});

export type Turn = typeof Turn.Type;

/**
 * What a peer that comes to a game a host orders asks the host alone: to be
 * let in, with what its game is, so that a host of another build refuses it
 * before anything else, and what the game asks of a newcomer. It asks again
 * once a second until it is answered.
 *
 * @category Schemas
 */
export const Ask = Schema.Struct({
  /**
   * A number the peer draws for this ask, the same each time it asks again,
   * so that the host tells it from the same name asking after a crash.
   */
  id: Count,
  /** A hash of what the peer's game simulates, as `Made` has it. */
  game: Hash,
  /** The ticks per second the peer's game runs at. */
  hz: Schema.Finite,
  /** What the peer's game data is, as `Made` has it. Omitted when it gave none. */
  alike: Schema.optionalKey(Schema.String),
  /**
   * What the game asks of a newcomer, as `Session.entry`'s `hello`
   * describes it: its JSON text, in UTF-8, which the host reads only for an
   * ask it decides on. Omitted for a game with no entry.
   */
  hello: Schema.optionalKey(Schema.Uint8Array),
  /** Whether the peer comes to watch: it is in the game for nobody. */
  watch: Schema.optionalKey(Schema.Literal(true)),
});

export type Ask = typeof Ask.Type;

/**
 * What the host of a game says to a peer whose ask it refused, to that peer
 * alone.
 *
 * @category Schemas
 */
export const Refused = Schema.Struct({
  /** The ask it refused. */
  id: Count,
  /**
   * Why, in JSON form, as `Session.entry`'s `refusal` describes it. Omitted
   * when the host's entry doesn't take what the peer said with its ask.
   */
  refusal: Schema.optionalKey(Schema.Unknown),
});

export type Refused = typeof Refused.Type;

/**
 * A piece of the save the host of a game sends a peer it let in, to that
 * peer alone: the bytes `Save.encode` writes, cut into pieces that each fit
 * a frame. The pieces may arrive in any order, and more than once.
 *
 * @category Schemas
 */
export const Piece = Schema.Struct({
  /** The ask the host let in. */
  id: Count,
  /** Which piece it is, from 0 up. */
  at: Count,
  /** How many pieces the save takes. */
  of: Count,
  /**
   * The tick of the save: the first the peer runs, whose turn is the first
   * it keeps of its host's. It keeps none before a piece says this.
   */
  tick: Count,
  /** The piece's bytes. */
  bytes: Schema.Uint8Array,
});

export type Piece = typeof Piece.Type;

/**
 * How many pieces of its save a peer the host let in has, as it says to its
 * host alone. The host sends the pieces after them, no more than a window
 * of them ahead.
 *
 * @category Schemas
 */
export const Have = Schema.Struct({
  /** The ask the host let in. */
  id: Count,
  /** How many pieces it has, each before them too. */
  have: Count,
  /**
   * Once it has them all, the first tick from its save's on that it is
   * missing the turn for: the host sends it its turns from there. Omitted
   * before.
   */
  heard: Schema.optionalKey(Count),
});

export type Have = typeof Have.Type;

/**
 * What the host of a game says to a peer it no longer counts in it, to that
 * peer alone, when the peer speaks to it, once a second at most: one that
 * left, one that got nowhere for too long, or one it never let in. A host
 * that leaves says it to every peer, once, and then to each that speaks to
 * it, as it does to one it no longer counts.
 *
 * @category Schemas
 */
export const Gone = Schema.Struct({
  /**
   * The tick the host was about to run when it said it, after every turn
   * before it: the peer runs those, and ends there. A peer let in after it,
   * at a later tick, isn't the one it was said to.
   */
  tick: Count,
  /**
   * The ask the host let in, when it answers what was said under it: a copy
   * of that ask, or how much of its save the peer has. A host that left
   * answers any ask so. Only the peer that asked it is the one it is said
   * to. Omitted otherwise.
   */
  id: Schema.optionalKey(Count),
});

export type Gone = typeof Gone.Type;

/**
 * What the host of a game says to a peer that runs ahead of it, to that peer
 * alone, once in each quarter of a second in which the peer said where it
 * is: how early the least early of those words came, in ticks before the
 * tick it said it was at, by the host's clock. The peer
 * runs ahead by as much as its words take to arrive, and a little more, so
 * that the host puts what it issues on the tick it names.
 *
 * @category Schemas
 */
export const Pace = Schema.Struct({
  /** The tick the word said the peer was at, its `at`. */
  tick: Count,
  /**
   * How many ticks before that tick the host heard it: 0 when it came as the
   * host was about to run it, and below 0 when the host had run it already.
   */
  early: Schema.Int,
});

export type Pace = typeof Pace.Type;

/**
 * What a relay tells the members of a room: that a peer joined it, again or
 * for the first time, or that it left. A peer that joins is told first that
 * it joined, which is how it knows the relay let it in, then who is there
 * already, with a `joined` for each. A room's channel says the same of the
 * peers that open it and go from it.
 *
 * @category Models
 */
export type Notice = { readonly joined: string } | { readonly left: string };

const codec = SchemaBinary.toCodec(Message, { fingerprint: true });
const playedCodec = SchemaBinary.toCodec(Played, { fingerprint: true });
const turnCodec = SchemaBinary.toCodec(Turn, { fingerprint: true });
const madeCodec = SchemaBinary.toCodec(Made, { fingerprint: true });
const askCodec = SchemaBinary.toCodec(Ask, { fingerprint: true });
const refusedCodec = SchemaBinary.toCodec(Refused, { fingerprint: true });
const pieceCodec = SchemaBinary.toCodec(Piece, { fingerprint: true });
const haveCodec = SchemaBinary.toCodec(Have, { fingerprint: true });
const goneCodec = SchemaBinary.toCodec(Gone, { fingerprint: true });
const paceCodec = SchemaBinary.toCodec(Pace, { fingerprint: true });

const NoticeSchema = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ joined: Schema.String }),
    Schema.Struct({ left: Schema.String }),
  ])
);

/**
 * What goes on the wire between a peer and a relay: who sends it, the one
 * member it is for if it is for one alone, the channel it is for, where the
 * sender is on that channel, and what it says there. A relay reads `from`,
 * to hold the sender to its name, and `to`, to pass it to that member
 * alone, and nothing else. What a session says is in `bytes`, which only the
 * peers with the channel open read.
 *
 * @category Schemas
 */
export const Envelope = Schema.Struct({
  /** The peer that sends it, which a relay holds it to. */
  from: Schema.String,
  /**
   * The one member of the room it is for. Omitted when it is for every
   * other member with the channel open.
   */
  to: Schema.optionalKey(Schema.String),
  /** The name of the channel it is for. */
  channel: Schema.String,
  /**
   * How many times the sender has opened or closed the channel: odd while it
   * has it open, and even once it has closed it. A greater count stands for
   * a smaller one, in whatever order they arrive.
   */
  toggles: Count,
  /** What the sender says on the channel. Omitted when it only says where it is. */
  bytes: Schema.optionalKey(Schema.Uint8Array),
});

export type Envelope = typeof Envelope.Type;

const envelopeCodec = SchemaBinary.toCodec(Envelope, { fingerprint: true });

/**
 * A message that can't be written as bytes, or bytes or text that aren't a
 * message, an envelope or a notice. `problem` names which: `"not a message"`,
 * `"not an envelope"` or `"not a notice"`.
 *
 * @category Errors
 */
export class Invalid extends Data.TaggedError("MessageInvalid")<{
  readonly problem: "not a message" | "not an envelope" | "not a notice";
  readonly message: string;
}> {}

/** What a failed encoding or decoding says, as Effect's `Schema` found it. */
const invalid = (
  problem: Invalid["problem"],
  cause: Cause.Cause<unknown>
): Invalid => {
  const error = Cause.squash(cause);
  return new Invalid({
    problem,
    message: error instanceof Error ? error.message : String(error),
  });
};

/** Writes a message of a session in bytes, as `encode` says. */
const writing =
  <A, E>(write: (message: A) => Effect.Effect<Uint8Array<ArrayBuffer>, E>) =>
  (message: A): Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> =>
    // The schema reads the message where it is called, so it is called when
    // the Effect runs. Whatever stops it, a throw of a payload's own among
    // them, is a message that can't be written.
    Effect.suspend(() => write(message)).pipe(
      Effect.map((bytes) => bytes.slice()),
      Effect.catchCause((cause) => Effect.fail(invalid("not a message", cause)))
    );

/** Reads a message of a session from bytes, as `decode` says. */
const reading =
  <A, E>(read: (bytes: Uint8Array) => Exit.Exit<A, E>) =>
  (bytes: Uint8Array): Exit.Exit<A, Invalid> =>
    Exit.mapError(read(bytes), (error) =>
      invalid("not a message", Cause.fail(error))
    );

/**
 * Encodes a message in bytes, for whatever carries it. The bytes are the
 * message's own, in a buffer of their own, so a carrier may keep them or hand
 * their buffer on.
 *
 * Fails with `Message.Invalid`, `"not a message"`, when it is given what
 * isn't one: a session writes every tick and hash as a whole number, 0 or
 * more, and every payload in its JSON form.
 *
 * **Gotchas**
 *
 * The bytes carry a fingerprint of how a message is laid out, and a peer whose
 * arcadekit lays one out otherwise refuses them.
 *
 * @category Codecs
 */
export const encode: (
  message: Message
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(codec)
);

/**
 * Decodes a message from bytes, and fails with `Message.Invalid`,
 * `"not a message"`, on bytes that aren't one, whole and nothing more. It
 * checks the message's own structure. Each payload is checked against its
 * action's schema when the action is applied, and every peer refuses a payload
 * that fails.
 *
 * @category Codecs
 */
export const decode: (bytes: Uint8Array) => Exit.Exit<Message, Invalid> =
  reading(Schema.decodeUnknownExit(codec));

/**
 * Encodes what a peer sends its host in bytes, as `Message.encode` does a
 * message, and fails as it does.
 *
 * @category Codecs
 */
export const encodePlayed: (
  played: Played
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(playedCodec)
);

/**
 * Decodes what a peer sends its host from bytes, as `Message.decode` does a
 * message, and fails as it does.
 *
 * @category Codecs
 */
export const decodePlayed: (bytes: Uint8Array) => Exit.Exit<Played, Invalid> =
  reading(Schema.decodeUnknownExit(playedCodec));

/**
 * Encodes a host's turn in bytes, as `Message.encode` does a message, and
 * fails as it does.
 *
 * @category Codecs
 */
export const encodeTurn: (
  turn: Turn
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(turnCodec)
);

/**
 * Decodes a host's turn from bytes, as `Message.decode` does a message, and
 * fails as it does.
 *
 * @category Codecs
 */
export const decodeTurn: (bytes: Uint8Array) => Exit.Exit<Turn, Invalid> =
  reading(Schema.decodeUnknownExit(turnCodec));

/**
 * Encodes what a peer was made with in bytes, as a peer of a game a host
 * orders says it to a peer that asks it to let it in, as `Message.encode`
 * does a message, and fails as it does.
 *
 * @category Codecs
 */
export const encodeMade: (
  made: Made
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(madeCodec)
);

/**
 * Decodes what a peer was made with from bytes, as `Message.decode` does a
 * message, and fails as it does.
 *
 * @category Codecs
 */
export const decodeMade: (bytes: Uint8Array) => Exit.Exit<Made, Invalid> =
  reading(Schema.decodeUnknownExit(madeCodec));

/**
 * Encodes what a peer asks the host of a game in bytes, as `Message.encode`
 * does a message, and fails as it does.
 *
 * @category Codecs
 */
export const encodeAsk: (
  ask: Ask
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(askCodec)
);

/**
 * Decodes what a peer asks the host of a game from bytes, as
 * `Message.decode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const decodeAsk: (bytes: Uint8Array) => Exit.Exit<Ask, Invalid> =
  reading(Schema.decodeUnknownExit(askCodec));

/**
 * Encodes a host's refusal in bytes, as `Message.encode` does a message, and
 * fails as it does.
 *
 * @category Codecs
 */
export const encodeRefused: (
  refused: Refused
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(refusedCodec)
);

/**
 * Decodes a host's refusal from bytes, as `Message.decode` does a message,
 * and fails as it does.
 *
 * @category Codecs
 */
export const decodeRefused: (bytes: Uint8Array) => Exit.Exit<Refused, Invalid> =
  reading(Schema.decodeUnknownExit(refusedCodec));

/**
 * Encodes a piece of a save in bytes, as `Message.encode` does a message, and
 * fails as it does.
 *
 * @category Codecs
 */
export const encodePiece: (
  piece: Piece
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(pieceCodec)
);

/**
 * Decodes a piece of a save from bytes, as `Message.decode` does a message,
 * and fails as it does.
 *
 * @category Codecs
 */
export const decodePiece: (bytes: Uint8Array) => Exit.Exit<Piece, Invalid> =
  reading(Schema.decodeUnknownExit(pieceCodec));

/**
 * Encodes how many pieces of its save a peer has in bytes, as
 * `Message.encode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const encodeHave: (
  have: Have
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(haveCodec)
);

/**
 * Decodes how many pieces of its save a peer has from bytes, as
 * `Message.decode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const decodeHave: (bytes: Uint8Array) => Exit.Exit<Have, Invalid> =
  reading(Schema.decodeUnknownExit(haveCodec));

/**
 * Encodes what a host says to a peer it no longer counts in its game in
 * bytes, as `Message.encode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const encodeGone: (
  gone: Gone
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(goneCodec)
);

/**
 * Decodes what a host says to a peer it no longer counts in its game from
 * bytes, as `Message.decode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const decodeGone: (bytes: Uint8Array) => Exit.Exit<Gone, Invalid> =
  reading(Schema.decodeUnknownExit(goneCodec));

/**
 * Encodes how early a peer's word came to its host in bytes, as
 * `Message.encode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const encodePace: (
  pace: Pace
) => Effect.Effect<Uint8Array<ArrayBuffer>, Invalid> = writing(
  Schema.encodeEffect(paceCodec)
);

/**
 * Decodes how early a peer's word came to its host from bytes, as
 * `Message.decode` does a message, and fails as it does.
 *
 * @category Codecs
 */
export const decodePace: (bytes: Uint8Array) => Exit.Exit<Pace, Invalid> =
  reading(Schema.decodeUnknownExit(paceCodec));

/**
 * Encodes an envelope in bytes, in a buffer of their own, as
 * `Message.encode` does a message. Fails with `Message.Invalid`,
 * `"not an envelope"`, when it is given what isn't one: a count that is not a
 * whole number, 0 or more.
 *
 * @category Codecs
 */
export const encodeEnvelope = (
  envelope: Envelope
): Exit.Exit<Uint8Array<ArrayBuffer>, Invalid> =>
  Exit.mapBoth(Schema.encodeExit(envelopeCodec)(envelope), {
    onFailure: (error) => invalid("not an envelope", Cause.fail(error)),
    onSuccess: (bytes) => bytes.slice(),
  });

/**
 * Decodes an envelope from bytes, and fails with `Message.Invalid`,
 * `"not an envelope"`, on bytes that aren't one, whole and nothing more. It
 * reads none of the bytes the envelope carries.
 *
 * @category Codecs
 */
export const decodeEnvelope = (
  bytes: Uint8Array
): Exit.Exit<Envelope, Invalid> =>
  Exit.mapError(Schema.decodeUnknownExit(envelopeCodec)(bytes), (error) =>
    invalid("not an envelope", Cause.fail(error))
  );

/**
 * Encodes a relay's notice as text.
 *
 * @category Codecs
 */
export const encodeNotice = (notice: Notice): string => JSON.stringify(notice);

/**
 * Decodes a relay's notice from text, and fails with `Message.Invalid`,
 * `"not a notice"`, on text that isn't one.
 *
 * @category Codecs
 */
export const decodeNotice = (text: string): Exit.Exit<Notice, Invalid> =>
  Exit.mapError(Schema.decodeExit(NoticeSchema)(text), (error) =>
    invalid("not a notice", Cause.fail(error))
  );
