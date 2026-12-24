/**
 * What two peers of a session exchange: frames, roster changes and authority messages.
 *
 * Every packet carries the wire version as a literal, and a decoder rejects another number before it reads anything
 * else, so a client of another release cannot half-understand this one.
 *
 * A `Message.authority` needs no packet of its own: it travels in the authority's frame, beside its input.
 */
import * as Schema from "effect/Schema"
import { type Frame, Frame as FrameCodec } from "../../input/frame.js"
import { wire as wireFormat } from "../formats.js"
import { freeze } from "../data.js"
import { hash } from "../../replay/values.js"

const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
/** A tick a peer has been heard up to, where zero means it has not been heard at all. */
const horizon = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
const text = Schema.String.check(Schema.isNonEmpty())
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))

const header = { version: Schema.Literal(wireFormat), match: Schema.String, signature: Schema.String }

/** One member's frame for one tick, on its way to the authority. */
const input = Schema.TaggedStruct("Input", { ...header, tick, player: text, frame: FrameCodec })
/** One confirmed tick, on its way back. The roster rides along only on the ticks it changes. */
const commit = Schema.TaggedStruct("Commit", {
  ...header,
  tick,
  frames: Schema.Record(Schema.String, FrameCodec),
  roster: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The newest tick the authority holds a real frame for, per member. A peer measures its lead from it. */
  heard: Schema.optionalKey(Schema.Record(Schema.String, horizon)),
  hash: Schema.optionalKey(digest)
})
/** What a joining peer needs before its first tick. */
const start = Schema.TaggedStruct("Start", {
  ...header,
  scene: text,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  props: Schema.Json,
  checkpoint: Schema.String,
  roster: Schema.Array(Schema.String),
  authority: Schema.NullOr(Schema.String),
  maxPrediction: tick,
  /** Seconds one tick stands for. Two peers whose clocks disagree would simulate two different games. */
  rate: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
  /** The member this packet is addressed to, or null for a spectator. */
  player: Schema.NullOr(Schema.String),
  digest
})

const readInput = Schema.decodeUnknownSync(input, strict)
const readCommit = Schema.decodeUnknownSync(commit, strict)
const readStart = Schema.decodeUnknownSync(start, strict)
const readFrame = Schema.decodeUnknownSync(FrameCodec, strict)

export type Input = typeof input.Type
export type Commit = Omit<typeof commit.Type, keyof typeof header | "_tag" | "tick">
export type Start =
  Omit<typeof start.Type, keyof typeof header | "_tag" | "digest" | "scene" | "maxPrediction" | "rate">

const maxInput = 65_536
/**
 * The room one frame of a packet can need in a commit. `receiveInput` measures it as the host writes it, and little can
 * be added after that. A late or a predicted press is written `false` where it was `true`, which is one character more
 * for an entry of at least 33. And late turns of a wheel join any frame, but only for the axes that a scene lists.
 */
const maxFrame = maxInput + maxInput / 16

function bounded(packet: string, limit: number) {
  if (packet.length > limit) throw new RangeError("Packet too large")
  return packet
}

export interface ProtocolOptions {
  /** The root contract's name. A peer running another scene is rejected at the first packet. */
  readonly scene: string
  /** The game's rules and content, so two builds that disagree never share a session. */
  readonly signature: string
  /** Members of the session. The frame record of a commit may name no one else but the authority. */
  readonly maxPlayers?: number
  readonly maxPrediction?: number
  /** Seconds one tick stands for. A peer whose clock runs at another rate is refused at the first packet. */
  readonly dt?: number
}

/**
 * The codec of one session. It validates, it does not decide: the timeline decides what to do with a packet.
 *
 * @category Multiplayer
 * @since 1.0.0-alpha.3
 */
export function sessionProtocol(options: ProtocolOptions) {
  const { scene, signature, maxPlayers = 16, maxPrediction = 12, dt = 1 / 60 } = options
  /** One frame for every member, and one for an authority that plays nobody and has something to say. */
  const maxFrames = maxPlayers + 1
  // A member's frame of one tick can carry the presses and choices of one that came too late for its own.
  const maxCommit = 2 * maxFrame * maxFrames + 1024

  const guard = (data: { readonly match: string; readonly signature: string }, match: string) => {
    if (data.signature !== signature || data.match !== match) throw new TypeError("Wrong protocol or match")
  }

  const writeInput = (match: string, player: string, at: number, frame: Frame) =>
    // A frame is written with `JSON.stringify` and read with the codec, as a recording is: what the authority sends
    // carries a declared class, which only its contract's codec knows how to encode.
    bounded(JSON.stringify({
      _tag: "Input", version: wireFormat, match, signature, tick: at, player, frame
    }), maxInput)

  return {
    version: wireFormat,
    scene,
    maxPrediction,
    input: writeInput,
    receiveInput(match: string, packet: string) {
      const data = readInput(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      // A packet can be shorter than what it says: `1e20` is written again as twenty-one digits. It is the frame as
      // this end writes it that has to fit in a commit. A peer that wrote its packet with `input` always passes.
      writeInput(match, data.player, data.tick, data.frame)
      return freeze({ tick: data.tick, player: data.player, frame: data.frame })
    },
    commit(match: string, at: number, commit: Commit) {
      return bounded(JSON.stringify({
        _tag: "Commit", version: wireFormat, match, signature, tick: at, frames: commit.frames,
        ...(commit.roster && { roster: commit.roster }),
        ...(commit.heard && { heard: commit.heard }),
        ...(commit.hash !== undefined && { hash: commit.hash })
      }), maxCommit)
    },
    receiveCommit(match: string, packet: string) {
      const data = readCommit(JSON.parse(bounded(packet, maxCommit)))
      guard(data, match)
      if (Object.keys(data.frames).length > maxFrames) throw new TypeError("Too many members in one commit")
      if (data.roster && data.roster.length > maxPlayers) throw new TypeError("Roster too large")
      return freeze({
        tick: data.tick,
        frames: Object.fromEntries(Object.entries(data.frames).map(([player, frame]) => [player, readFrame(frame)])),
        ...(data.roster && { roster: data.roster }),
        ...(data.heard && { heard: data.heard }),
        ...(data.hash !== undefined && { hash: data.hash })
      })
    },
    start(match: string, payload: Start) {
      const body = { match, signature, scene, maxPrediction, rate: dt, ...payload }
      return JSON.stringify({ _tag: "Start", version: wireFormat, ...body, digest: hash(body as never) })
    },
    receiveStart(match: string, packet: string, player: string | null) {
      const { _tag: _tag, version: _version, digest: expected, ...data } = readStart(JSON.parse(packet))
      if (data.scene !== scene || data.signature !== signature || data.match !== match || data.player !== player ||
          hash(data as never) !== expected) {
        throw new TypeError("Incompatible session, match or player")
      }
      if (data.maxPrediction !== maxPrediction) {
        throw new TypeError(`Expected maxPrediction ${maxPrediction}, not ${data.maxPrediction}`)
      }
      // Two clocks that disagree run two different simulations, and no fingerprint would ever match again. A peer
      // that states no rate is a build from before the field, which the signature already pins to one clock.
      if (data.rate !== undefined && Math.abs(data.rate - dt) > 1e-9) {
        throw new TypeError(`Expected ${dt} seconds a tick, not ${data.rate}`)
      }
      return freeze(data)
    }
  }
}

export type Wire = ReturnType<typeof sessionProtocol>
