/**
 * What two peers of a session exchange: frames, who comes and goes, authority messages and pauses.
 *
 * A machine that joins a room greets it first, with what it wants to play and who it says it is. The room answers with the
 * start of the match, or with why not. Geometry that the machine lacks comes ahead of the start in packets of bytes, which
 * `parts.ts` has, and the machine answers with how much of it has come. An app adds no packet of its own to that.
 *
 * One link can speak for several players, one for each seat of its machine that plays. The machine asks for seats and the
 * host answers with the players it gave them, so nobody but the host decides who is in the match.
 *
 * Every packet of text carries the wire version as a literal, and a decoder rejects another number before it reads anything
 * else, so a client of another release cannot half-understand this one.
 *
 * A `Message.authority` needs no packet of its own: it travels in the commit of its tick, beside the frames. Nothing a
 * player sends has a place for one, so nobody can forge it.
 */
import * as Schema from "effect/Schema"
import { type Frame, Frame as FrameCodec } from "../../input/frame.js"
import { wire as wireFormat } from "../formats.js"
import { freeze } from "../data.js"
import { type Refusal, Refused } from "../errors.js"
import { type Geometry, geometryIn, readTable, Shelf, Table, table } from "../geometry.js"
import { hash } from "../../replay/values.js"
import { Members } from "./players.js"
import { Notes } from "./records.js"

const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
/** A tick a peer has been heard up to, where zero means it has not been heard at all. */
const horizon = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
const text = Schema.String.check(Schema.isNonEmpty())
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))

const header = { version: Schema.Literal(wireFormat), match: Schema.String }

/** How many tiles of a land one packet can say that a machine has made. */
export const maxMade = 64
/** The frames that one machine has for one tick, on their way to the authority: one for each player it speaks for. */
const input = Schema.TaggedStruct("Input", {
  ...header, tick, frames: Schema.Record(Schema.String, FrameCodec),
  /** The tiles that a machine which runs ahead has made since its last packet, by name. */
  made: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isPattern(/^t:[\w-]{22}$/))).check(Schema.isMaxLength(maxMade))),
  /**
   * The tick of the packet before this one in which a player of the machine pressed or said something, when one does in this
   * one. Packets can overtake each other, so that is how the authority knows that one is still on its way.
   */
  after: Schema.optionalKey(tick)
})
/** One confirmed tick, on its way back. Who is in the match rides along only on the ticks it changes. */
const commit = Schema.TaggedStruct("Commit", {
  ...header,
  tick,
  frames: Schema.Record(Schema.String, FrameCodec),
  players: Schema.optionalKey(Members),
  /** What the authority says in this tick. */
  told: Schema.optionalKey(Notes),
  /** The newest tick the authority has heard the machine of each member up to. A peer measures its lead from it. */
  heard: Schema.optionalKey(Schema.Record(Schema.String, horizon)),
  hash: Schema.optionalKey(digest)
})
/** A pause that holds: the tick every machine runs on to and waits at, who asked, and the whole seconds they have left. */
const hold = Schema.Struct({ at: tick, by: text, left: tick })
const seat = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))
/** The seats of one machine that play, and whom. */
const mine = Schema.Array(Schema.Struct({ seat, player: text }))
/** What the host says to one machine alone: whom it plays, the pause that holds, and the newest ask that was heard. */
const link = Schema.TaggedStruct("Link", { ...header, asked: horizon, mine, pause: Schema.NullOr(hold) })
/**
 * What one machine wants: that the match stands still, and the seats that play. One that names no seats keeps those it
 * has. The newest `order` of a link counts, so a late ask does nothing.
 */
const ask = Schema.TaggedStruct("Ask", {
  ...header, order: tick, frozen: Schema.Boolean, seats: Schema.optionalKey(Schema.Array(seat))
})
/** How many bytes of geometry have come on this link so far. Packets can overtake each other, so it adds up. */
const got = Schema.TaggedStruct("Got", { ...header, bytes: horizon })
/** How much geometry a machine can say that it has. */
const maxHolds = 1024
/** The first packet of a link to a room. The room believes nothing of it. */
const greet = Schema.TaggedStruct("Greet", {
  version: Schema.Literal(wireFormat),
  room: Schema.String,
  game: text,
  /** The version of its rules. */
  rules: tick,
  props: Schema.Json,
  /** What the props name. */
  geometry: Schema.optionalKey(Table),
  pass: Schema.NullOr(Schema.Json),
  /** The seats of the machine that want to play. */
  seats: Schema.Array(seat),
  /** The geometry that the machine has already, by name. If that is not true, only this machine cannot play. */
  holds: Schema.optionalKey(Schema.Array(text).check(Schema.isMaxLength(maxHolds)))
})
/**
 * Why a machine is not in the match. This packet stays as it is in every version of the protocol, because it is what
 * tells an old client that it is one.
 */
const refused = Schema.Struct({
  _tag: Schema.Literal("Refused"),
  reason: Schema.Literals(["full", "denied", "version", "game", "closed", "checkpoint", "geometry"]),
  detail: Schema.optionalKey(Schema.String)
})
/** What a joining peer needs before its first tick. */
const start = Schema.TaggedStruct("Start", {
  ...header,
  game: text,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  props: Schema.Json,
  /** The commit to go on from, which says who is in the match. It only names its geometry, and so do the props. */
  checkpoint: Schema.String,
  maxPrediction: tick,
  /** The version of the rules. Two peers with different ones would simulate two different games. */
  rules: tick,
  /** Seconds one tick stands for. Two peers whose clocks disagree would simulate two different games. */
  rate: Schema.Finite.check(Schema.isGreaterThan(0)),
  /** Whom this machine plays. A spectator plays nobody. */
  mine,
  /** The pause that holds as the peer joins. It could predict past it before the next packet arrives. */
  pause: Schema.optionalKey(hold),
  digest
})

const readInput = Schema.decodeUnknownSync(input, strict)
const readCommit = Schema.decodeUnknownSync(commit, strict)
const readLink = Schema.decodeUnknownSync(link, strict)
const readGot = Schema.decodeUnknownSync(got, strict)
const readAsk = Schema.decodeUnknownSync(ask, strict)
const readStart = Schema.decodeUnknownSync(start, strict)
const readGreeting = Schema.decodeUnknownSync(greet, strict)
const readRefused = Schema.decodeUnknownSync(refused)
const readFrame = Schema.decodeUnknownSync(FrameCodec, strict)

export type Input = typeof input.Type
export type Greeting = Omit<typeof greet.Type, "_tag" | "version" | "geometry">
export type Hold = typeof hold.Type
export type Mine = typeof mine.Type
export interface Told {
  readonly asked: number
  readonly mine: Mine
  readonly pause: Hold | undefined
}
export type Ask = Omit<typeof ask.Type, keyof typeof header | "_tag">
export type Commit = Omit<typeof commit.Type, keyof typeof header | "_tag" | "tick">
export type Start =
  Omit<typeof start.Type, keyof typeof header | "_tag" | "digest" | "game" | "maxPrediction" | "rate" | "rules">

/** The longest that one frame may be, as JSON. */
export const maxInput = 65_536
/** The room for what a packet says besides its frames. */
const maxHeader = 4096
/** What the machine has already takes nothing from the props. The longest name is that of a tile, and takes 27 characters with its quotes and a comma. */
const maxGreeting = maxInput + maxHolds * 27
/**
 * The room one frame of a packet can need in a commit. `receiveInput` measures it as the host writes it, and little can
 * be added after that. A late or a predicted press is written `false` where it was `true`, which is one character more
 * for an entry of at least 33. And late turns of a wheel, and longer times of late presses, join any frame, but only for the
 * axes and buttons that the game lists.
 */
const maxFrame = maxInput + maxInput / 16
/** What the authority can say in one tick, as JSON. A commit keeps this free, whatever the players of the tick send. */
export const maxTold = 2 * maxFrame

function bounded(packet: string, limit: number) {
  if (packet.length > limit) throw new RangeError("Packet too large")
  return packet
}

/** Whether a packet says it is of this kind, from its first characters alone. The decoder of that kind has the last word. */
const says = (packet: string, tag: "Ask" | "Got" | "Link" | "Refused") => packet.startsWith(`{"_tag":"${tag}"`)

/** Refuse a packet of another version, if it says which one it is of. */
function sameVersion(packet: unknown) {
  const theirs = (packet as { readonly version?: unknown } | null)?.version
  if (typeof theirs === "number" && theirs !== wireFormat) {
    throw new Refused({ reason: "version", detail: `Expected version ${wireFormat} of the protocol, not ${theirs}` })
  }
}

/** The first packet of a machine that wants to join a room. */
export const greeting = ({ holds = [], ...greeting }: Greeting): string => bounded(JSON.stringify({
  _tag: "Greet", version: wireFormat, ...greeting, ...table(geometryIn(greeting.props)),
  ...(holds.length > 0 && { holds: holds.slice(0, maxHolds) })
}), maxGreeting)

/** Read the first packet of a link. Throws `Refused` for a machine of another version. */
export function receiveGreeting(packet: string): Greeting {
  const raw: unknown = JSON.parse(bounded(packet, maxGreeting))
  sameVersion(raw)
  const { _tag: _tag, version: _version, geometry, ...greeting } = readGreeting(raw)
  new Shelf(readTable(geometry)).equip(greeting.props, greeting.game)
  return freeze(greeting)
}

/** Tell a machine why it is not in the match. */
export const refusal = ({ reason, detail }: { readonly reason: Refusal; readonly detail?: string | undefined }): string =>
  JSON.stringify({ _tag: "Refused", reason, detail })

/** Read why the room does not want this machine, or answer `undefined` for a packet of another kind. */
export function receiveRefusal(packet: string): Refused | undefined {
  if (!says(packet, "Refused")) return undefined
  const { reason, detail } = readRefused(JSON.parse(bounded(packet, maxInput)))
  return new Refused({ reason, ...(detail !== undefined && { detail }) })
}

export interface ProtocolOptions {
  /** The name of the game. A peer that runs another one is rejected at the first packet. */
  readonly game: string
  /** The `version` of the game. A peer that runs another one is rejected at the first packet. 1 by default. */
  readonly rules?: number
  /** How many players the match has places for. A commit may name no more. */
  readonly maxPlayers?: number
  /** Host only: how far its peers may predict, which it tells them. Twelve by default. */
  readonly maxPrediction?: number
  /** Seconds one tick stands for. A peer whose clock runs at another rate is refused at the first packet. */
  readonly dt?: number
}

/** The codec of one session. It validates, it does not decide: the timeline decides what to do with a packet. */
export function sessionProtocol(options: ProtocolOptions) {
  const { game, rules = 1, maxPlayers = 16, maxPrediction = 12, dt = 1 / 60 } = options
  // A member's frame of one tick can carry the presses and messages of earlier ones, which are no longer than one frame.
  const maxCommit = 2 * maxFrame * maxPlayers + maxTold + 1024

  const guard = (data: { readonly match: string }, match: string) => {
    if (data.match !== match) throw new TypeError("This packet is for another match")
  }

  /** Hold every frame to its own limit, because a commit has room for one of that size for each member. */
  const measured = (frames: Readonly<Record<string, Frame>>) => {
    for (const [player, frame] of Object.entries(frames)) bounded(JSON.stringify({ [player]: frame }), maxInput)
    return frames
  }

  return {
    version: wireFormat,
    game,
    maxPrediction,
    // A frame holds JSON already, so it needs no codec to be written, as in a recording: a message
    // is encoded when it goes into the frame.
    input: (match: string, at: number, frames: Readonly<Record<string, Frame>>, made: readonly string[] = [], after?: number) =>
      JSON.stringify({
        _tag: "Input", version: wireFormat, match, tick: at, frames: measured(frames), ...(made.length > 0 && { made }),
        ...(after !== undefined && { after })
      }),
    /** Read the frames of a machine that speaks for so many players. */
    receiveInput(match: string, packet: string, players = 1) {
      const data = readInput(JSON.parse(bounded(packet, maxInput * Math.max(1, players) + maxHeader)))
      guard(data, match)
      // A packet can be shorter than what it says: `1e20` is written again as twenty-one digits. It is the frame as
      // this end writes it that has to fit in a commit. A peer that wrote its packet with `input` always passes.
      return freeze({ tick: data.tick, frames: measured(data.frames), ...(data.made && { made: data.made }), ...(data.after !== undefined && { after: data.after }) })
    },
    commit(match: string, at: number, commit: Commit) {
      return bounded(JSON.stringify({
        _tag: "Commit", version: wireFormat, match, tick: at, frames: commit.frames,
        ...(commit.players && { players: commit.players }),
        ...(commit.told?.length && { told: commit.told }),
        ...(commit.heard && { heard: commit.heard }),
        ...(commit.hash !== undefined && { hash: commit.hash })
      }), maxCommit)
    },
    receiveCommit(match: string, packet: string) {
      const data = readCommit(JSON.parse(bounded(packet, maxCommit)))
      guard(data, match)
      if (Object.keys(data.frames).length > maxPlayers) throw new TypeError("Too many members in one commit")
      if (data.players && data.players.length > maxPlayers) throw new TypeError("Too many players in one commit")
      return freeze({
        tick: data.tick,
        frames: Object.fromEntries(Object.entries(data.frames).map(([player, frame]) => [player, readFrame(frame)])),
        ...(data.players && { players: data.players }),
        ...(data.told && { told: data.told }),
        ...(data.heard && { heard: data.heard }),
        ...(data.hash !== undefined && { hash: data.hash })
      })
    },
    ask(match: string, { order, frozen, seats }: Ask) {
      return JSON.stringify({ _tag: "Ask", version: wireFormat, match, order, frozen, seats })
    },
    /** Read an ask, or answer `undefined` for a packet of another kind. */
    receiveAsk(match: string, packet: string): Ask | undefined {
      if (!says(packet, "Ask")) return undefined
      const data = readAsk(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      return freeze({ order: data.order, frozen: data.frozen, ...(data.seats && { seats: data.seats }) })
    },
    got: (match: string, bytes: number) => JSON.stringify({ _tag: "Got", version: wireFormat, match, bytes }),
    /** Read how many bytes have come, or answer `undefined` for a packet of another kind. */
    receiveGot(match: string, packet: string): number | undefined {
      if (!says(packet, "Got")) return undefined
      const data = readGot(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      return data.bytes
    },
    link(match: string, { asked, mine, pause }: Told) {
      return JSON.stringify({ _tag: "Link", version: wireFormat, match, asked, mine, pause: pause ?? null })
    },
    /** Read what the host says to this machine alone, or answer `undefined` for a packet of another kind. */
    receiveLink(match: string, packet: string): Told | undefined {
      if (!says(packet, "Link")) return undefined
      const data = readLink(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      return freeze({ asked: data.asked, mine: data.mine, pause: data.pause ?? undefined })
    },
    start(match: string, payload: Start) {
      const body = { match, game, maxPrediction, rules, rate: dt, ...payload }
      return JSON.stringify({ _tag: "Start", version: wireFormat, ...body, digest: hash(body as never) })
    },
    /** Read the start of the match. `beside` is the geometry that this machine has. */
    receiveStart(match: string, packet: string, beside: readonly Geometry[] = []) {
      const raw: unknown = JSON.parse(packet)
      const refuse = (reason: "game" | "version", detail: string) => { throw new Refused({ reason, detail }) }
      sameVersion(raw)
      const { _tag: _tag, version: _version, digest: expected, ...data } = readStart(raw)
      if (hash(data as never) !== expected) throw new TypeError("The start of the match is damaged")
      guard(data, match)
      if (data.game !== game) refuse("game", `Expected ${game}, not ${data.game}`)
      if (data.rules !== rules) refuse("version", `Expected version ${rules} of ${game}, not ${data.rules}`)
      // Two clocks that disagree run two different simulations, and no fingerprint would ever match again.
      if (Math.abs(data.rate - dt) > 1e-9) {
        refuse("version", `Expected ${dt} seconds a tick, not ${data.rate}`)
      }
      new Shelf(beside).equip(data.props, game)
      return freeze(data)
    }
  }
}

export type Wire = ReturnType<typeof sessionProtocol>
