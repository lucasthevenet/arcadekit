import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Definition } from "../Composition.js"
import * as Scene from "../Scene.js"
import { Offline } from "./commands.js"
import { InvalidCheckpoint } from "./errors.js"
import type { Layers, Participant } from "./layers.js"

const counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const envelope = Schema.Struct({
  format: Schema.Literal(2),
  game: Schema.String,
  version: positive,
  initial: Schema.String,
  scenes: Schema.NonEmptyArray(Schema.Struct({ name: Schema.String, version: positive })),
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  tick: counter,
  lastId: counter,
  lastKey: counter,
  layers: Schema.NonEmptyArray(Schema.Struct({
    owner: Schema.optionalKey(positive),
    below: Schema.Literals(["continue", "pause", "sleep"]),
    members: Schema.NonEmptyArray(Schema.Struct({
      name: Schema.String,
      id: positive,
      status: Schema.Literals(["active", "paused", "sleeping"]),
      handlers: Schema.optionalKey(Schema.Array(Schema.String)),
      disconnected: Schema.optionalKey(Schema.Literal(true)),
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
  readonly layers: Layers<Participant<S>>
}

export type Start<S extends Scene.Any, I extends S> = Restored<S> | {
  readonly props: Scene.Props<I["spec"]>
  readonly seed: number
}

export function handlerTags(binding?: Scene.Mount) {
  return binding?.onEmit && Object.keys(binding.onEmit).sort()
}

// Keep the original layers. The flattened public snapshot loses local activity and owner relationships.
export function checkpoint<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, stack: Layers<Participant<S>>, counters: Counters
) {
  const layers: EncodedStack["layers"][number][] = []
  function encode(groups: Layers<Participant<S>>, owner?: number) {
    for (const { below, members } of groups) {
      layers.push({
        ...(owner !== undefined && { owner }), below,
        members: members.map(({ slot, status }) => ({
          name: slot.scene.spec.name, id: slot.id, status,
          handlers: slot.handlers ?? handlerTags(slot.binding),
          ...(slot.external && { disconnected: true as const }),
          checkpoint: slot.scene.checkpoint((slot.external ?? slot.state) as never)
        })) as [EncodedStack["layers"][number]["members"][number], ...EncodedStack["layers"][number]["members"][number][]]
      })
      for (const { slot } of members) if (slot.children) encode(slot.children, slot.id)
    }
  }
  encode(stack)
  return JSON.stringify({
    format: 2,
    game: definition.name,
    version: definition.version ?? 1,
    initial: definition.initial.spec.name,
    scenes: definition.scenes.map(({ spec }) => ({ name: spec.name, version: spec.version ?? 1 })),
    ...counters,
    layers
  })
}

/** Validate all scenes, including their worlds and invariants, before acquiring any instance resources. */
export function restore<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, json: string, verifying = false
): Effect.Effect<Restored<S>, InvalidCheckpoint> {
  return Effect.gen(function*() {
    const offline = verifying || (yield* Offline)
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
        const tree = Scene.isTree(definition.initial)
        if (!tree && data.lastId > data.lastKey + 1) throw new TypeError("Invalid transition counters")
        const ids = new Map<number, S>()
        const previous = new Map<number, number>()
        const seen = new Set<string>()
        for (const layer of data.layers) {
          const owner = layer.owner ?? 0
          const parent = ids.get(owner)
          if (owner && (!parent || !Scene.isTree(parent))) throw new TypeError("Invalid parent")
          if (tree && !owner && (previous.has(0) || layer.members.length !== 1 || layer.members[0].id !== 1)) {
            throw new TypeError("Invalid root")
          }
          for (const { name, id } of layer.members) {
            const scene = scenes.get(name)
            const key = owner + "/" + name
            if (!scene || seen.has(key) || ids.has(id) || id <= (previous.get(owner) ?? owner) || id > data.lastId ||
                (id === 1 && name !== data.initial) ||
                (parent && Scene.isTree(parent) && !parent.tree.children.includes(scene))) throw new TypeError("Invalid scene membership")
            previous.set(owner, id)
            seen.add(key)
            ids.set(id, scene)
          }
        }
        for (const [id, scene] of ids) {
          if (Scene.isTree(scene) && !previous.has(id)) throw new TypeError("Missing child stack")
        }
        return { data, scenes }
      },
      catch: cause => new InvalidCheckpoint({ cause })
    })
    const { tick, seed, lastId, lastKey } = data
    const slots = new Map<number, Participant<S>>()
    const layers: Layers<Participant<S>>[number][] = []
    for (const group of data.layers) {
      const parent = group.owner && slots.get(group.owner)
      const members = yield* Effect.forEach(group.members, member => Effect.gen(function*() {
        const scene = scenes.get(member.name)!
        const state = yield* scene.restore(member.checkpoint)
        if ((!member.disconnected && state.tick > tick) || (!parent && member.id !== 1 && state.tick === tick)) {
          return yield* Effect.fail(new InvalidCheckpoint({ cause: new RangeError("Scene ahead of match") }))
        }
        const binding = yield* Effect.try({
          try() {
            if (!parent || !Scene.isTree(parent.scene)) {
              if (member.disconnected || member.handlers) throw new TypeError("Unexpected root binding")
              return undefined
            }
            const tree = parent.scene.tree
            const props = (state as { readonly tick: number; readonly props: never }).props
            const resolve = tree.restoreChild && Object.hasOwn(tree.restoreChild, member.name) && tree.restoreChild[member.name]
            const binding = (resolve ? resolve(props) : undefined) ??
              (tree.initial.scene === scene ? tree.initial : undefined)
            // A saved hosted instance has no live connection. Match by the
            // declaring parent, never by guessing the mode from its map props.
            const bound = parent.scene.bindings && binding === tree.initial
            if ((!bound && !!member.disconnected !== !!binding?.session) ||
                JSON.stringify(handlerTags(binding) ?? []) !== JSON.stringify(member.handlers ?? [])) {
              throw new TypeError("Missing or incompatible child binding")
            }
            if (member.disconnected && bound) return { ...binding, onExit: () => Scene.replace(tree.initial) }
            if (member.disconnected && !offline && !binding?.onExit) throw new TypeError("No recovery for hosted child")
            if (binding && binding.scene !== scene) throw new TypeError("Incorrect restored binding")
            return binding
          },
          catch: cause => new InvalidCheckpoint({ cause })
        })
        const slot: Participant<S> = { scene, id: member.id, state, ...(member.disconnected && { external: state }), ...(parent && { parentId: parent.id }), ...(binding && { binding }) }
        slots.set(slot.id, slot)
        return { slot, status: member.status }
      }))
      const layer = { below: group.below, members }
      if (parent) parent.children = [...parent.children ?? [], layer]
      else layers.push(layer)
    }
    return { tick, seed, lastId, lastKey, layers }
  })
}
