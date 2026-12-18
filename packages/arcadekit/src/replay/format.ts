import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import * as Snapshot from "./Snapshot.js"

const number = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))
const player = Schema.optionalKey(Schema.Struct({ slot: number }))
const receipt = Schema.Union([
  Schema.TaggedStruct("Accepted", { player, action: Schema.JsonObject, events: Schema.Array(Schema.JsonObject) }),
  Schema.TaggedStruct("Rejected", { player, action: Schema.JsonObject, reason: Schema.JsonObject })
])
const frame = Schema.Struct({
  name: Schema.String, id: number,
  input: Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.Boolean])),
  receipts: Schema.Array(receipt),
  scheduled: Schema.optionalKey(Schema.Array(Schema.Struct({ key: Schema.String, receipt }))),
  events: Schema.Array(Schema.JsonObject),
  state: Schema.Struct({
    tick: number, model: Schema.Json, randomState: number, world: Schema.optionalKey(Schema.Json),
    randomSeed: Schema.optionalKey(number), streams: Schema.optionalKey(Schema.Json), timers: Schema.optionalKey(Schema.Json)
  })
})
const entry = { name: Schema.String, props: Schema.Json, prepared: Schema.optionalKey(Schema.Json) }
const move = Schema.Union([
  Schema.TaggedStruct("Pop", {}),
  Schema.Struct({ _tag: Schema.Literals(["Pause", "Sleep", "Resume", "Stop"]), name: Schema.String }),
  Schema.Struct({ _tag: Schema.Literals(["Replace", "Parallel"]), ...entry }),
  Schema.TaggedStruct("Push", { ...entry, below: Schema.Literals(["pause", "sleep", "continue"]) })
])
const boundary = Schema.Struct({
  lastId: number, lastKey: number,
  pending: Schema.Boolean, failed: Schema.Boolean,
  incoming: Schema.optionalKey(Schema.Array(Schema.Struct({ id: number, events: Schema.Array(Schema.JsonObject) }))),
  tree: Schema.optionalKey(Schema.String),
  requested: Schema.optionalKey(Schema.Array(Schema.Struct({ owner: number, move }))),
  route: Schema.optionalKey(move), applied: Schema.optionalKey(move)
})
const tick = Schema.Struct({
  tick: number, hash, frames: Schema.Array(frame),
  boundary: Schema.optionalKey(boundary),
  checkpoint: Schema.optionalKey(Schema.String)
})
const format = Schema.Struct({
  format: Schema.Literal(3),
  random: Schema.Literal("lcg32/1"),
  build: Schema.optionalKey(Schema.String),
  worlds: Schema.Literals(["hash", "full"]),
  initial: Schema.Struct({ tick: number, hash, checkpoint: Schema.String, pending: Schema.optionalKey(number) }),
  ticks: Schema.Array(tick),
  endTick: number
})

export type Recording = typeof format.Type
export type Tick = typeof tick.Type
export type Frame = typeof frame.Type
export type Move = typeof move.Type
export type Boundary = typeof boundary.Type

export class InvalidReplay extends Data.TaggedError("InvalidReplay")<{
  readonly tick?: number
  readonly cause: unknown
}> {}
export class RecordingError extends Data.TaggedError("RecordingError")<{
  readonly tick?: number
  readonly cause: unknown
}> {}
export class Diverged extends Data.TaggedError("Diverged")<Snapshot.Difference & {
  readonly tick: number
  readonly scene?: string
}> {
  override get message() {
    return `Replay diverged at tick ${this.tick}${this.scene ? " in " + this.scene : ""} at ${this.path.join(".")}`
  }
}
export class SimulationFailed extends Data.TaggedError("SimulationFailed")<{
  readonly tick: number
  readonly scene: string
  readonly cause: unknown
}> {}

export const encode = (recording: Recording): string => JSON.stringify(recording)
const parse = Schema.decodeUnknownSync(format, { onExcessProperty: "error" })

export function validateAnchor(anchor: Recording["initial"]) {
  const data = JSON.parse(anchor.checkpoint)
  if (data.tick !== anchor.tick || Snapshot.hash(anchor.checkpoint) !== anchor.hash ||
      (anchor.pending !== undefined && (!anchor.pending || data.lastKey !== anchor.pending))) {
    throw new TypeError(`Damaged checkpoint at tick ${anchor.tick}`)
  }
}

export function decode(json: string): Effect.Effect<Recording, InvalidReplay> {
  return Effect.try({
    try() {
      const tape = parse(JSON.parse(json))
      validateAnchor(tape.initial)
      const match = "layers" in JSON.parse(tape.initial.checkpoint)
      let tick = tape.initial.tick
      for (const item of tape.ticks) {
        if (++tick !== item.tick || match !== !!item.boundary) throw new TypeError("Invalid replay timeline")
        if (item.checkpoint !== undefined) validateAnchor({ tick, hash: item.hash, checkpoint: item.checkpoint })
      }
      if (tick !== tape.endTick) throw new TypeError("Truncated replay")
      return freeze(tape)
    },
    catch: cause => new InvalidReplay({ cause })
  })
}
