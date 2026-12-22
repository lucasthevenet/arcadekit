/**
 * Wire version 8: what two peers of a kernel session exchange. Frames, roster changes and authority messages.
 *
 * A peer tells the two protocols apart by the `version` field, which every packet of either carries as a literal: 7 is
 * a scene on the old runtime (`multiplayer/wire.ts`), 8 is a session on the kernel. A decoder rejects the other
 * number before it reads anything else, so an old client and a new one cannot half-understand each other. The tags
 * differ too, `Commit` and `Start` against the old `Frame` and `Snapshot`, which keeps a mismatch readable in a log.
 * Phase 6 of `design/rendering-api/PLAN.md` deletes version 7 and this note with it.
 *
 * A `Message.authority` needs no packet of its own: it travels in the authority's frame, beside the player messages.
 */
import * as Schema from "effect/Schema"
import { type Frame, Frame as FrameCodec } from "../../input/frame.js"
import { sessionWire } from "../formats.js"
import { freeze } from "../data.js"
import { hash } from "../../replay/values.js"

const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
const text = Schema.String.check(Schema.isNonEmpty())
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))

const header = { version: Schema.Literal(sessionWire), match: Schema.String, signature: Schema.String }

/** One member's frame for one tick, on its way to the authority. */
const input = Schema.TaggedStruct("Input", { ...header, tick, player: text, frame: FrameCodec })
/** One confirmed tick, on its way back. The roster rides along only on the ticks it changes. */
const commit = Schema.TaggedStruct("Commit", {
  ...header,
  tick,
  frames: Schema.Record(Schema.String, FrameCodec),
  roster: Schema.optionalKey(Schema.Array(Schema.String)),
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
export type Start = Omit<typeof start.Type, keyof typeof header | "_tag" | "digest" | "scene" | "maxPrediction">

const maxInput = 65_536

function bounded(packet: string, limit: number) {
  if (packet.length > limit) throw new RangeError("Packet too large")
  return packet
}

export interface ProtocolOptions {
  /** The root contract's name. A peer running another scene is rejected at the first packet. */
  readonly scene: string
  /** The game's rules and content, so two builds that disagree never share a session. */
  readonly signature: string
  /** Members of the session. The frame record of a commit may name no one else. */
  readonly maxPlayers?: number
  readonly maxPrediction?: number
}

/**
 * The codec of one kernel session. It validates, it does not decide: the timeline decides what to do with a packet.
 *
 * @category Multiplayer
 * @since 1.0.0-alpha.3
 */
export function sessionProtocol(options: ProtocolOptions) {
  const { scene, signature, maxPlayers = 16, maxPrediction = 12 } = options
  const maxCommit = maxInput * maxPlayers + 1024

  const guard = (data: { readonly match: string; readonly signature: string }, match: string) => {
    if (data.signature !== signature || data.match !== match) throw new TypeError("Wrong protocol or match")
  }

  return {
    version: sessionWire,
    scene,
    maxPrediction,
    input(match: string, player: string, at: number, frame: Frame) {
      // A frame is written with `JSON.stringify` and read with the codec, as a recording is: a player message carries
      // a declared class, which only its contract's codec knows how to encode.
      return bounded(JSON.stringify({
        _tag: "Input", version: sessionWire, match, signature, tick: at, player, frame
      }), maxInput)
    },
    receiveInput(match: string, packet: string) {
      const data = readInput(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      return freeze({ tick: data.tick, player: data.player, frame: data.frame })
    },
    commit(match: string, at: number, commit: Commit) {
      return bounded(JSON.stringify({
        _tag: "Commit", version: sessionWire, match, signature, tick: at, frames: commit.frames,
        ...(commit.roster && { roster: commit.roster }),
        ...(commit.hash !== undefined && { hash: commit.hash })
      }), maxCommit)
    },
    receiveCommit(match: string, packet: string) {
      const data = readCommit(JSON.parse(bounded(packet, maxCommit)))
      guard(data, match)
      if (Object.keys(data.frames).length > maxPlayers) throw new TypeError("Too many members in one commit")
      if (data.roster && data.roster.length > maxPlayers) throw new TypeError("Roster too large")
      return freeze({
        tick: data.tick,
        frames: Object.fromEntries(Object.entries(data.frames).map(([player, frame]) => [player, readFrame(frame)])),
        ...(data.roster && { roster: data.roster }),
        ...(data.hash !== undefined && { hash: data.hash })
      })
    },
    start(match: string, payload: Start) {
      const body = { match, signature, scene, maxPrediction, ...payload }
      return JSON.stringify({ _tag: "Start", version: sessionWire, ...body, digest: hash(body as never) })
    },
    receiveStart(packet: string, player: string | null) {
      const { _tag: _tag, version: _version, digest: expected, ...data } = readStart(JSON.parse(packet))
      if (data.scene !== scene || data.signature !== signature || data.maxPrediction !== maxPrediction ||
          data.player !== player || hash(data as never) !== expected) {
        throw new TypeError("Incompatible session or player")
      }
      return freeze(data)
    }
  }
}

export type Wire = ReturnType<typeof sessionProtocol>
