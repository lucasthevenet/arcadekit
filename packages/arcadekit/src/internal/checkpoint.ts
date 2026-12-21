import { gameCheckpoint } from "./formats.js"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Definition } from "../Composition.js"
import * as Scene from "../Scene.js"
import { InvalidCheckpoint } from "./errors.js"
import { member as runtime } from "./keyed.js"
import { assemble, children, expand, type Binding, type Nodes, type Participant } from "./nodes.js"

const counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }))
const positive = Schema.Int.check(Schema.isGreaterThan(0))
const entry = Schema.Struct({
  id: positive,
  name: Schema.String,
  parentId: Schema.optionalKey(positive),
  bound: Schema.optionalKey(Schema.Struct({ name: Schema.String, key: Schema.String })),
  status: Schema.Literals(["active", "paused", "sleeping"]),
  handlers: Schema.optionalKey(Schema.Array(Schema.String)),
  disconnected: Schema.optionalKey(Schema.Literal(true)),
  selection: Schema.optionalKey(Schema.String),
  checkpoint: Schema.String
})
const envelope = Schema.Struct({
  format: Schema.Literal(gameCheckpoint),
  game: Schema.String,
  version: positive,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  tick: counter,
  lastId: counter,
  lastKey: counter,
  nodes: Schema.NonEmptyArray(entry)
})
const decode = Schema.decodeUnknownSync(envelope, { onExcessProperty: "error" })
export type EncodedTree = typeof envelope.Type

interface Counters {
  readonly tick: number
  readonly seed: number
  readonly lastId: number
  readonly lastKey: number
}

export interface Restored<S extends Scene.Any> extends Counters {
  readonly nodes: Nodes<Participant<S>>
}

export type Start<S extends Scene.Any, I extends S> = Restored<S> | {
  readonly props: Scene.Props<I["spec"]>
  readonly players: number
  readonly seed: number
}

export function handlerTags(binding?: Binding) {
  return binding?.onEmit && binding.scene.spec.events?.map(event => event.tag).sort()
}

// Preserve local status. A child's inherited status is derived when walking the tree.
export function checkpoint<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, tree: Nodes<Participant<S>>, counters: Counters
) {
  const nodes: Array<typeof entry.Type> = []
  function encode(group: Nodes<Participant<S>>, parentId?: number) {
    for (const { slot, status } of group) {
      const handlers = slot.handlers ?? handlerTags(slot.binding)
      nodes.push({
        name: slot.scene.spec.name, id: slot.id, status,
        ...(parentId !== undefined && { parentId }), ...(slot.bound && { bound: slot.bound }),
        ...(handlers && { handlers }), ...(slot.external && { disconnected: true as const }),
        ...(slot.selection && { selection: runtime(slot.scene).save(slot.selection as never) }),
        checkpoint: slot.external ? slot.scene.checkpoint(slot.external as never) : runtime(slot.scene).save(slot.state as never)
      })
      if (slot.children) encode(slot.children, slot.id)
    }
  }
  encode(tree)
  return JSON.stringify({ format: gameCheckpoint, game: definition.name, version: definition.version ?? 1, ...counters, nodes })
}

const invalid = (cause: unknown) => new InvalidCheckpoint({ cause })

/** Decode in declaration order. A save can never select a child or supply executable handlers. */
export function restore<S extends Scene.Any, I extends S>(
  definition: Definition<S, I>, json: string
): Effect.Effect<Restored<S>, InvalidCheckpoint> {
  return Effect.gen(function*() {
    const parsed = yield* Effect.try({ try: () => JSON.parse(json) as unknown, catch: invalid })
    if (parsed && typeof parsed === "object" && "scene" in parsed) {
      const root = yield* definition.initial.restore(json)
      return yield* Effect.try({ try: () => expand<S>(definition.initial, root), catch: invalid })
    }
    const data = yield* Effect.try({ try: () => decode(parsed), catch: invalid })
    if (data.game !== definition.name || data.version !== (definition.version ?? 1)) {
      return yield* Effect.fail(invalid(new TypeError("Incompatible game version")))
    }
    const { tick, seed, lastId, lastKey } = data
    const ids = new Set<number>()
    let index = 0
    function read(scene: S, parentId?: number, name?: string, source?: Binding):
      Effect.Effect<Participant<S>, InvalidCheckpoint> {
      return Effect.gen(function*() {
        const member = data.nodes[index++]
        if ((!scene.spec.inherited && scene.spec.clock.hz !== definition.initial.spec.clock.hz) ||
            !member || member.name !== scene.spec.name || member.parentId !== parentId ||
            member.id > lastId || ids.has(member.id) || (parentId === undefined
              ? member.id !== 1 || member.disconnected || member.bound
              : member.id <= parentId || member.bound?.name !== name || member.bound?.key !== (source?.key ?? "")) ||
            member.status !== (source?.status ?? "active") ||
            JSON.stringify(handlerTags(source) ?? []) !== JSON.stringify(member.handlers ?? [])) {
          return yield* Effect.fail(invalid(new TypeError("Missing or incompatible child binding")))
        }
        ids.add(member.id)
        const state = yield* (member.disconnected ? scene.restore(member.checkpoint) : runtime(scene).load(member.checkpoint))
        if (!member.disconnected && state.tick > tick) return yield* Effect.fail(invalid(new RangeError("Scene ahead of match")))
        const slot: Participant<S> = {
          scene, id: member.id, state, ...(source && { bound: member.bound!, binding: source }),
          ...(member.disconnected && { external: state }), ...(parentId !== undefined && { parentId })
        }
        if (member.selection !== undefined) {
          if (!Scene.hasChildren(scene) || member.disconnected) return yield* Effect.fail(invalid(new TypeError("Unexpected selection")))
          slot.selection = yield* runtime(scene).load(member.selection)
          if (slot.selection.tick > state.tick) return yield* Effect.fail(invalid(new TypeError("Invalid selection tick")))
        }
        if (Scene.hasChildren(scene) && !slot.external) {
          const active = yield* Effect.try({ try: () => children(scene, slot.selection ?? state), catch: invalid })
          slot.selected = active.selected
          slot.children = yield* Effect.forEach(active, ([name, binding]) => Effect.map(
            read(binding.scene as S, slot.id, name, binding), child => ({ slot: child, status: binding.status ?? "active" })
          ))
          assemble(slot)
        }
        return slot
      })
    }
    const root = yield* read(definition.initial)
    if (index !== data.nodes.length) return yield* Effect.fail(invalid(new TypeError("Unexpected child")))
    return { tick, seed, lastId, lastKey, nodes: [{ slot: root, status: "active" as const }] }
  })
}
