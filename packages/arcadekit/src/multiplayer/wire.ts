import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { freeze } from "../internal/data.js"
import { sync } from "../internal/simulation.js"
import { hash, diff } from "../replay/values.js"
import type { Definition, Sample, Submission } from "./definition.js"

const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
const header = { version: Schema.Literal(1), match: Schema.String, signature: Schema.String }
const controls = Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.Boolean]))
const sample = Schema.Struct({ input: controls, commands: Schema.Array(Schema.Json) })
const input = Schema.TaggedStruct("Input", { ...header, tick, player: Schema.String, sample })
const frame = Schema.TaggedStruct("Frame", {
  ...header, tick, players: Schema.Array(sample), hash: Schema.optionalKey(Schema.String)
})
const snapshot = Schema.TaggedStruct("Snapshot", {
  ...header, checkpoint: Schema.String, previous: Schema.Array(controls), hash: Schema.String
})
const readInput = Schema.decodeUnknownSync(input, strict)
const readFrame = Schema.decodeUnknownSync(frame, strict)
const readSnapshot = Schema.decodeUnknownSync(snapshot, strict)
const json = Schema.decodeUnknownSync(Schema.Json)

export interface Choice<L extends Input.Layout, C> {
  readonly value: Sample<L, C>
  readonly wire: typeof sample.Type
}

export interface Authority<L extends Input.Layout, C> {
  readonly tick: number
  readonly players: readonly Choice<L, C>[]
  readonly hash: string | undefined
}

export function same<L extends Input.Layout, C>(a: Choice<L, C>, b: Choice<L, C>) {
  return a === b || !diff(a.wire, b.wire)
}

export function checkMatch(match: string) {
  if (!match.trim() || match.length > 256) throw new TypeError("Invalid match identifier")
}

// Keep the history and reordering queues bounded even when a peer sends large commands.
const maxInput = 65_536
function bounded(text: string, limit: number) {
  if (typeof text !== "string" || text.length > limit) throw new RangeError("Packet too large")
  return text
}

export function protocol<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>(
  rules: Pick<Definition<D, P, L, C, E, R>, "input" | "command" | "players" | "hashInterval" | "signature" | "predict">
) {
  const { command, signature, players } = rules
  const encode = command && Schema.encodeUnknownSync(command, strict)
  const decode = command && Schema.decodeUnknownSync(command, strict)
  const count = Object.keys(rules.input).length
  // JSON encodes negative zero as zero. Apply the same normalization before predicting locally.
  function normalized(values: Partial<Input.State<L>>) {
    const result = Input.sample(rules.input, values)
    if (!Object.values(result).some(v => Object.is(v, -0))) return result
    return Object.freeze(Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Object.is(v, -0) ? 0 : v]))) as Input.State<L>
  }

  function readControls(values: typeof controls.Type) {
    if (Object.keys(values).length !== count) throw new TypeError("Incomplete controls")
    return normalized(values as Partial<Input.State<L>>)
  }

  function choice(input: Input.State<L>, commands: readonly Schema.Json[]): Choice<L, C> {
    if (commands.length && !decode) throw new TypeError("Unexpected commands")
    const value = freeze({ input, commands: commands.map(c => decode!(c)) })
    return { value, wire: { input, commands } }
  }

  function unpack(data: typeof sample.Type) {
    return choice(readControls(data.input), data.commands)
  }

  function guard(data: typeof input.Type | typeof frame.Type, match: string) {
    if (data.signature !== signature || data.match !== match) throw new TypeError("Wrong protocol or match")
  }

  return {
    neutral: () => players.map(() => choice(Input.sample(rules.input), [])),
    predict(player: P, tick: number, previous: Input.State<L>) {
      const values = rules.predict ? rules.predict({ player, tick, previous }) : previous
      sync(values)
      return choice(normalized(values), [])
    },
    submit(match: string, player: P, tick: number, data: Submission<L, C>) {
      const values = Input.sample(rules.input, data.input)
      const commands = (data.commands ?? []).map(c => {
        if (!encode) throw new TypeError("Commands need a schema")
        return json(encode(c))
      })
      const packet = bounded(JSON.stringify({
        _tag: "Input", version: 1, match, signature, player, tick, sample: { input: values, commands }
      }), maxInput)
      // Predict with the same decoded values the authority will use, including transformed codecs.
      return { packet, choice: unpack(readInput(JSON.parse(packet)).sample) }
    },
    receiveInput(match: string, player: P, packet: string) {
      const data = readInput(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      if (data.player !== player || !players.includes(player)) throw new TypeError("Wrong player")
      return { tick: data.tick, choice: unpack(data.sample) }
    },
    frame(match: string, tick: number, choices: readonly Choice<L, C>[], hash: string | undefined) {
      return bounded(JSON.stringify({
        _tag: "Frame", version: 1, match, signature, tick, players: choices.map(s => s.wire), hash
      }), maxInput * players.length + 256)
    },
    receiveFrame(match: string, packet: string): Authority<L, C> {
      const data = readFrame(JSON.parse(bounded(packet, maxInput * players.length + 256)))
      guard(data, match)
      if (data.players.length !== players.length ||
          (data.tick % rules.hashInterval === 0) !== (data.hash !== undefined)) {
        throw new TypeError("Invalid frame roster or missing state fingerprint")
      }
      return { tick: data.tick, players: data.players.map(unpack), hash: data.hash }
    },
    snapshot(match: string, checkpoint: string, previous: readonly Choice<L, C>[]) {
      const payload = { match, signature, checkpoint, previous: previous.map(s => s.wire.input) }
      return JSON.stringify({ _tag: "Snapshot", version: 1, ...payload, hash: hash(payload) })
    },
    join(player: P, packet: string) {
      const { _tag, version, hash: expected, ...data } = readSnapshot(JSON.parse(packet))
      checkMatch(data.match)
      if (data.signature !== signature || data.previous.length !== players.length ||
          !players.includes(player) || expected !== hash(data)) throw new TypeError("Incompatible snapshot or player")
      return {
        match: data.match, checkpoint: data.checkpoint,
        previous: data.previous.map(input => choice(readControls(input), []))
      }
    }
  }
}
