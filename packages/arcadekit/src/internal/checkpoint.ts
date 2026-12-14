import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Definition } from "../Composition.js"
import type * as Scene from "../Scene.js"
import { InvalidCheckpoint } from "./errors.js"
import type { Layers, Participant } from "./layers.js"

const counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const envelope = Schema.Struct({
  format: Schema.Literal(1),
  game: Schema.String,
  version: positive,
  initial: Schema.String,
  scenes: Schema.NonEmptyArray(Schema.Struct({ name: Schema.String, version: positive })),
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  tick: counter,
  lastId: counter,
  lastKey: counter,
  layers: Schema.NonEmptyArray(Schema.Struct({
    below: Schema.Literals(["continue", "pause", "sleep"]),
    members: Schema.NonEmptyArray(Schema.Struct({
      name: Schema.String,
      id: positive,
      status: Schema.Literals(["active", "paused", "sleeping"]),
      checkpoint: Schema.String
    }))
  }))
})
const decode = Schema.decodeUnknownSync(envelope, { onExcessProperty: "error" })
export type EncodedStack = typeof envelope.Type

interface Counters {
  readonly tick: number
  readonly seed: number
  readonly lastId: number
  readonly lastKey: number
}

export interface Restored<S extends Scene.Any> extends Counters {
  readonly layers: readonly {
    readonly below: Scene.Below
    readonly members: readonly (Participant<S> & { readonly status: Scene.Status })[]
  }[]
}

export type Start<S extends Scene.Any, I extends S> = Restored<S> | {
  readonly props: Scene.Props<I["spec"]>
  readonly seed: number
}

// Keep the original layers. The flattened public snapshot loses local activity and owner relationships.
export function checkpoint<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, stack: Layers<Participant<S>>, counters: Counters
) {
  return JSON.stringify({
    format: 1,
    game: definition.name,
    version: definition.version ?? 1,
    initial: definition.initial.spec.name,
    scenes: definition.scenes.map(({ spec }) => ({ name: spec.name, version: spec.version ?? 1 })),
    ...counters,
    layers: stack.map(({ below, members }) => ({
      below,
      members: members.map(({ slot, status }) => ({
        name: slot.scene.spec.name, id: slot.id, status,
        checkpoint: slot.scene.checkpoint(slot.state as never)
      }))
    }))
  })
}

/** Validate all scenes, including their worlds and invariants, before acquiring any instance resources. */
export function restore<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, json: string
): Effect.Effect<Restored<S>, InvalidCheckpoint> {
  return Effect.gen(function*() {
    const { data, scenes } = yield* Effect.try({
      try() {
        const data = decode(JSON.parse(json))
        const scenes = new Map(definition.scenes.map(scene => [scene.spec.name, scene]))
        const versions = new Map(data.scenes.map(scene => [scene.name, scene.version]))
        if (data.game !== definition.name || data.version !== (definition.version ?? 1) ||
            data.initial !== definition.initial.spec.name || data.scenes.length !== scenes.size ||
            definition.scenes.some(({ spec }) => versions.get(spec.name) !== (spec.version ?? 1))) {
          throw new TypeError("Incompatible game or scene versions")
        }
        if (data.lastId > data.lastKey + 1) throw new TypeError("Invalid transition counters")
        let previous = 0
        const seen = new Set<string>()
        for (const layer of data.layers) {
          for (const { name, id } of layer.members) {
            if (!scenes.has(name) || seen.has(name) || id <= previous || id > data.lastId ||
                (id === 1 && name !== data.initial)) throw new TypeError("Invalid scene membership")
            previous = id
            seen.add(name)
          }
        }
        return { data, scenes }
      },
      catch: cause => new InvalidCheckpoint({ cause })
    })
    const { tick, seed, lastId, lastKey } = data
    const layers = yield* Effect.forEach(data.layers, layer => Effect.gen(function*() {
      const members = yield* Effect.forEach(layer.members, member => Effect.gen(function*() {
        const scene = scenes.get(member.name)!
        const state = yield* scene.restore(member.checkpoint)
        // A newly installed scene starts at zero after its first match boundary.
        if (state.tick > tick || (member.id !== 1 && state.tick === tick)) {
          return yield* Effect.fail(new InvalidCheckpoint({ cause: new RangeError("Scene ahead of match") }))
        }
        return { scene, id: member.id, status: member.status, state }
      }))
      return { below: layer.below, members }
    }))
    return { tick, seed, lastId, lastKey, layers }
  })
}
