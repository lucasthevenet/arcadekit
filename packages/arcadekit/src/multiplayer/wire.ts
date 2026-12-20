import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import type * as Player from "../Player.js"
import { Roster } from "../internal/roster.js"
import { freeze } from "../internal/data.js"
import { sync } from "../internal/simulation.js"
import { hash, diff } from "../replay/values.js"
import type { Protocol } from "./definition.js"

const strict = { onExcessProperty: "error" } as const
const tick = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }))
const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))
const version = 5
const header = { version: Schema.Literal(version), match: Schema.String, signature: Schema.String }
const controls = Schema.Record(Schema.String, Schema.Union([Schema.Finite, Schema.Boolean]))
const applied = Schema.Struct({ id: tick, generation: tick, value: Schema.Json })
const input = Schema.TaggedStruct("Input", {
  ...header, tick, player: Schema.String, generation: tick, input: controls,
  commands: Schema.Array(Schema.Struct({ id: tick, until: Schema.optionalKey(tick), value: Schema.Json }))
})
const frame = Schema.TaggedStruct("Frame", {
  ...header, tick, players: Schema.Array(Schema.Struct({ input: controls, commands: Schema.Array(applied) })),
  heard: Schema.Array(count), hash: Schema.optionalKey(Schema.String), roster: Schema.optionalKey(Roster)
})
const snapshot = Schema.TaggedStruct("Snapshot", {
  ...header, players: Schema.Array(Schema.String), maxPrediction: tick,
  checkpoint: Schema.String, previous: Schema.Array(controls), accepted: count, player: Schema.NullOr(Schema.String), generation: count,
  hash: Schema.String
})
const readInput = Schema.decodeUnknownSync(input, strict)
const readFrame = Schema.decodeUnknownSync(frame, strict)
const readSnapshot = Schema.decodeUnknownSync(snapshot, strict)

/** A command as every peer applies it. `value` is decoded from `wire`, the JSON that crossed the network. */
export interface Command<C> {
  readonly generation: number
  readonly id: number
  readonly value: C
  readonly wire: Schema.Json
}

/** A command in an input packet. The authority drops it rather than apply it after `until`. */
export interface Queued<C> extends Command<C> {
  readonly until: number | undefined
}

/** What one player contributed to one tick. */
export interface Choice<L extends Input.Layout, C> {
  readonly input: Input.State<L>
  readonly commands: readonly Command<C>[]
}

export interface Authority<L extends Input.Layout, C> {
  readonly roster?: readonly Player.Status[]
  readonly tick: number
  readonly players: readonly Choice<L, C>[]
  /** The newest input tick the authority had from each player when it confirmed this frame. */
  readonly heard: readonly number[]
  readonly hash: string | undefined
}

export function sameInput<L extends Input.Layout>(a: Input.State<L>, b: Input.State<L>) {
  return a === b || !diff(a, b)
}

export function sameCommand<C>(a: Command<C>, b: Command<C>) {
  return a.id === b.id && a.generation === b.generation && !diff(a.wire, b.wire)
}

export function same<L extends Input.Layout, C>(a: Choice<L, C>, b: Choice<L, C>) {
  return a === b || sameInput(a.input, b.input) && a.commands.length === b.commands.length &&
    a.commands.every((command, i) => sameCommand(command, b.commands[i]!))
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

export function protocol<P extends string, L extends Input.Layout, C>(rules: Protocol<P, L, C>, maxPrediction = 12) {
  const { messages: command, signature, players } = rules
  const encode = command && Schema.encodeUnknownSync(command, strict)
  const decode = command && Schema.decodeUnknownSync(command, strict)
  const keys = Object.keys(rules.input)
  // The longest JSON number in every control, so a queue that fits beside them fits beside any controls.
  const widest = Object.fromEntries(keys.map(key => [key, -Number.MAX_VALUE]))
  // A player's entry holds at most one packet of controls and one of commands, plus its heard tick.
  const maxFrame = (2 * maxInput + 2048) * players.length + 256
  // JSON encodes negative zero as zero. Apply the same normalization before predicting locally.
  function normalized(values: Partial<Input.State<L>>) {
    const result = Input.sample(rules.input, values)
    if (!Object.values(result).some(v => Object.is(v, -0))) return result
    return Object.freeze(Object.fromEntries(Object.entries(result).map(([k, v]) => [k, Object.is(v, -0) ? 0 : v]))) as Input.State<L>
  }

  function readControls(values: typeof controls.Type) {
    if (Object.keys(values).length !== keys.length) throw new TypeError("Incomplete controls")
    return normalized(values as Partial<Input.State<L>>)
  }

  function readCommands(data: readonly { id: number; value: Schema.Json; generation?: number }[], generation?: number): Command<C>[] {
    if (data.length && !decode) throw new TypeError("Unexpected commands")
    return data.map(({ id, value }, i) => {
      if (i && id <= data[i - 1]!.id) throw new TypeError("Expected increasing command ids")
      return freeze({ id, generation: generation ?? data[i]!.generation!, value: decode!(value), wire: value })
    })
  }

  function guard(data: typeof input.Type | typeof frame.Type, match: string) {
    if (data.signature !== signature || data.match !== match) throw new TypeError("Wrong protocol or match")
  }

  const written = (commands: readonly Command<C>[]) => commands.map(({ id, generation, wire }) => ({ id, generation, value: wire }))
  function encodeInput(match: string, player: P, generation: number, tick: number, input: object, commands: readonly Queued<C>[]) {
    return JSON.stringify({
      _tag: "Input", version, match, signature, player, generation, tick, input,
      commands: commands.map(({ id, until, wire }) => ({ id, until, value: wire }))
    })
  }

  return {
    neutral: (): Choice<L, C>[] => players.map(() => ({ input: Input.sample(rules.input), commands: [] })),
    predict(player: P, tick: number, previous: Input.State<L>) {
      if (!rules.predict) return previous
      const values = rules.predict({ player, tick, previous })
      sync(values)
      return normalized(values)
    },
    command(generation: number, id: number, value: C): Command<C> {
      if (!encode) throw new TypeError("Commands need a schema")
      // Round trip through JSON now so the sender predicts with the value the authority decodes.
      const wire = JSON.parse(JSON.stringify(encode(value))) as Schema.Json
      return freeze({ id, generation, value: decode!(wire), wire })
    },
    /** Every queued command rides each packet until confirmed, so the queue must fit beside the widest values. */
    fits(match: string, player: P, commands: readonly Command<C>[]) {
      const queue = commands.map(command => ({ ...command, until: Number.MAX_SAFE_INTEGER }))
      return encodeInput(match, player, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, widest, queue).length <= maxInput
    },
    /** One player's commands in one tick never outgrow what a single packet could carry. */
    admit(commands: readonly Command<C>[]) {
      bounded(JSON.stringify(written(commands)), maxInput)
      return commands
    },
    submit(match: string, player: P, generation: number, tick: number, values: Partial<Input.State<L>>, commands: readonly Queued<C>[]) {
      const packet = bounded(encodeInput(match, player, generation, tick, Input.sample(rules.input, values), commands), maxInput)
      // Predict with the same decoded controls the authority will use.
      return { packet, input: readControls(readInput(JSON.parse(packet)).input) }
    },
    receiveInput(match: string, player: P, packet: string) {
      const data = readInput(JSON.parse(bounded(packet, maxInput)))
      guard(data, match)
      if (data.player !== player || !players.includes(player)) throw new TypeError("Wrong player")
      const commands = readCommands(data.commands, data.generation).map((command, i): Queued<C> =>
        ({ ...command, until: data.commands[i]!.until }))
      return { tick: data.tick, generation: data.generation, input: readControls(data.input), commands }
    },
    frame(match: string, tick: number, choices: readonly Choice<L, C>[], heard: readonly number[], hash?: string, roster?: readonly Player.Status[]) {
      return bounded(JSON.stringify({
        _tag: "Frame", version, match, signature, tick, roster,
        players: choices.map(({ input, commands }) => ({ input, commands: written(commands) })), heard, hash
      }), maxFrame)
    },
    receiveFrame(match: string, packet: string): Authority<L, C> {
      const data = readFrame(JSON.parse(bounded(packet, maxFrame)))
      guard(data, match)
      if (data.players.length !== players.length || data.heard.length !== players.length || (data.roster && data.roster.length !== players.length) ||
          (data.tick % rules.hashInterval === 0) !== (data.hash !== undefined)) {
        throw new TypeError("Invalid frame roster or missing state fingerprint")
      }
      const choices = data.players.map(p => ({ input: readControls(p.input), commands: readCommands(p.commands) }))
      return {
        tick: data.tick, players: choices, heard: data.heard, hash: data.hash,
        ...(data.roster && { roster: freeze(data.roster) })
      }
    },
    snapshot(match: string, checkpoint: string, previous: readonly Choice<L, C>[], player: P | null, generation: number, accepted: number) {
      const payload = { match, signature, players, maxPrediction, checkpoint, previous: previous.map(c => c.input), player, generation, accepted }
      return JSON.stringify({ _tag: "Snapshot", version, ...payload, hash: hash(payload) })
    },
    join(player: P | null, packet: string) {
      const { _tag, version, hash: expected, ...data } = readSnapshot(JSON.parse(packet))
      checkMatch(data.match)
      if (data.signature !== signature || data.previous.length !== players.length ||
          data.maxPrediction !== maxPrediction || diff(data.players, players) ||
          data.player !== player || (player !== null && (!players.includes(player) || !data.generation)) || expected !== hash(data)) {
        throw new TypeError("Incompatible snapshot or player")
      }
      return {
        match: data.match, checkpoint: data.checkpoint, accepted: data.accepted, generation: data.generation,
        previous: data.previous.map((input): Choice<L, C> => ({ input: readControls(input), commands: [] }))
      }
    }
  }
}
