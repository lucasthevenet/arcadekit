import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Definition } from "../Composition.js"
import * as Scene from "../Scene.js"
import { Offline } from "./commands.js"
import { InvalidCheckpoint } from "./errors.js"
import { children, type Layers, type Participant } from "./layers.js"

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
      bound: Schema.optionalKey(Schema.Struct({ name: Schema.String, key: Schema.String })),
      status: Schema.Literals(["active", "paused", "sleeping"]),
      handlers: Schema.optionalKey(Schema.Array(Schema.String)),
      disconnected: Schema.optionalKey(Schema.Literal(true)),
      selection: Schema.optionalKey(Schema.String),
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
          name: slot.scene.spec.name, id: slot.id, status, ...(slot.bound && { bound: slot.bound }),
          handlers: slot.handlers ?? handlerTags(slot.binding),
          ...(slot.external && { disconnected: true as const }),
          ...(slot.selection && { selection: slot.scene.checkpoint(slot.selection as never) }),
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
        const ids = new Set<number>()
        const previous = new Map<number, number>()
        const seen = new Set<string>()
        for (const layer of data.layers) {
          const owner = layer.owner ?? 0
          if (owner && !ids.has(owner)) throw new TypeError("Invalid parent")
          if (tree && !owner && (previous.has(0) || layer.members.length !== 1 || layer.members[0]!.id !== 1)) {
            throw new TypeError("Invalid root")
          }
          for (const { name, id, bound } of layer.members) {
            const key = owner + "/" + (bound?.name ?? name)
            if (seen.has(key) || ids.has(id) || id <= owner || id > data.lastId ||
                (!bound && id <= (previous.get(owner) ?? owner)) ||
                (id === 1 && name !== data.initial)) throw new TypeError("Invalid scene membership")
            previous.set(owner, id)
            seen.add(key)
            ids.add(id)
          }
        }
        return { data, scenes }
      },
      catch: cause => new InvalidCheckpoint({ cause })
    })
    const { tick, seed, lastId, lastKey } = data
    const slots = new Map<number, Participant<S>>()
    const layers: Layers<Participant<S>>[number][] = []
    for (const group of data.layers) {
      const parent = group.owner ? slots.get(group.owner) : undefined
      const active = yield* Effect.try({
        try: () => {
          if (!parent) return undefined
          if (!Scene.isTree(parent.scene)) throw new TypeError("Invalid parent")
          if (!parent.scene.bindings) return undefined
          if (parent.children || group.below !== "continue") throw new TypeError("Invalid child group")
          return children(parent.scene, parent.selection ?? parent.state)
        },
        catch: cause => new InvalidCheckpoint({ cause })
      })
      const members = yield* Effect.forEach(group.members, (member, index) => Effect.gen(function*() {
        const source = member.bound && active?.get(member.bound.name)
        // A bound parent's own push/pop stack is only known once that parent
        // has been restored. Resolve descendants in their owner's namespace.
        const scene = source ? source.scene as S
          : parent && Scene.isTree(parent.scene)
          ? parent.scene.tree.children.find(child => child.spec.name === member.name) as S | undefined
          : scenes.get(member.name)
        if (!scene || scene.spec.name !== member.name || !!member.bound !== !!active ||
            (active && (!source || member.status !== (source.status ?? "active") || member.bound?.key !== (source.key ?? "") ||
              Array.from(active.values())[index] !== source))) {
          return yield* Effect.fail(new InvalidCheckpoint({ cause: new TypeError("Invalid child binding") }))
        }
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
            const binding = source ?? (resolve ? resolve(props) : undefined) ??
              (tree.initial?.scene === scene ? tree.initial : undefined)
            // A saved hosted instance has no live connection. Match by the
            // declaring parent, never by guessing the mode from its map props.
            if ((!source && !!member.disconnected !== !!binding?.session) ||
                JSON.stringify(handlerTags(binding) ?? []) !== JSON.stringify(member.handlers ?? [])) {
              throw new TypeError("Missing or incompatible child binding")
            }
            if (member.disconnected && source) return { ...source, onExit: () => Scene.replace(source) }
            if (member.disconnected && !offline && !binding?.onExit) throw new TypeError("No recovery for hosted child")
            if (binding && binding.scene !== scene) throw new TypeError("Incorrect restored binding")
            return binding
          },
          catch: cause => new InvalidCheckpoint({ cause })
        })
        const slot: Participant<S> = { scene, id: member.id, state, ...(source && { source, bound: member.bound! }), ...(member.disconnected && { external: state }), ...(parent && { parentId: parent.id }), ...(binding && { binding }) }
        if (member.selection !== undefined) {
          if (!Scene.isTree(scene) || !scene.bindings || member.disconnected) {
            return yield* Effect.fail(new InvalidCheckpoint({ cause: new TypeError("Unexpected child selection") }))
          }
          slot.selection = yield* scene.restore(member.selection)
          if (slot.selection.tick > state.tick) {
            return yield* Effect.fail(new InvalidCheckpoint({ cause: new TypeError("Child selection ahead of parent") }))
          }
        }
        slots.set(slot.id, slot)
        return { slot, status: member.status }
      }))
      const layer = { below: group.below, members }
      if (parent) parent.children = [...parent.children ?? [], layer]
      else layers.push(layer)
    }
    yield* Effect.try({
      try: () => {
        for (const slot of slots.values()) {
          if (!Scene.isTree(slot.scene) || slot.external) continue
          if (slot.scene.bindings) {
            const expected = children(slot.scene, slot.selection ?? slot.state).size
            if (expected === (slot.children?.[0]?.members.length ?? 0)) continue
          } else if (slot.children?.length) continue
          throw new TypeError("Missing child stack")
        }
      },
      catch: cause => new InvalidCheckpoint({ cause })
    })
    return { tick, seed, lastId, lastKey, layers }
  })
}
