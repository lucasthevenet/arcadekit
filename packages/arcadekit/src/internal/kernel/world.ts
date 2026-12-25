/**
 * The ECS world of a kernel simulation scene.
 *
 * A world belongs to one scene, and it is part of that scene's node: it is checkpointed, rolled back, replayed and
 * fingerprinted with the model beside it. A scene below may live in it as one entity, whose parts it alone writes. One transaction covers one
 * tick of one node; the writer a handler gets is revoked when that handler returns, so nothing escapes its turn.
 */
import type * as Context from "effect/Context"
import type { Ref } from "../../ecs/Entity.js"
import type { Frame as WorldFrame, Parts, Plan as WorldPlan, Residents, Transaction } from "../world.js"
import { draw, hash, type Live, type Node } from "./records.js"

export type { WorldFrame }

/** The world of one node for the length of one tick. */
export interface Ground {
  /** What handlers read. It shows the writes of every handler that has already run this tick. */
  readonly view: () => unknown
  /** Apply a change a handler's transition recorded, once that transition is accepted. */
  readonly write: (change: (world: never) => undefined) => void
  /** Run this world's systems in phase order, around what the scene handles in round 0 and its `step`. */
  readonly round: (frame: WorldFrame, handlers: () => void, step: () => void) => void
  /** What the kernel does for the scenes that live here. */
  readonly residents: Residents
  /** The world as the commit stores it on the node. */
  readonly finish: () => unknown
  readonly revoke: () => void
}

const plannedIn = (plan: WorldPlan) => plan["~arcadekit/World"]

function around<V, W>(transaction: Transaction<V, W>): Ground {
  let open = true
  return {
    view: () => transaction.reader,
    write(change) {
      if (!open) throw new TypeError("This world is no longer open")
      if ((change as (world: W) => undefined)(transaction.writer) !== undefined) {
        throw new TypeError("World edits must be synchronous and return undefined")
      }
    },
    round: (frame, handlers, step) => transaction.execute(frame, handlers, step),
    residents: transaction.residents,
    finish() {
      open = false
      return transaction.finish()
    },
    revoke() {
      open = false
      transaction.revoke()
    }
  }
}

/** Open the world of one node on the view it had at the last commit. */
export const grounds = (plan: WorldPlan, previous: unknown): Ground =>
  around(plannedIn(plan).begin(previous))

/** Build the world of a node that is being mounted. `init` is the only place that may populate it from nothing. */
export function initial(plan: WorldPlan, build: (writer: never) => void): unknown {
  const ground = around(plannedIn(plan).begin())
  try {
    ground.write(writer => void build(writer as never))
    return ground.finish()
  } finally {
    ground.revoke()
  }
}

/** Write a world through its plan's codec, for a checkpoint. */
export const saveWorld = (plan: WorldPlan, view: unknown): unknown => plannedIn(plan).encode(view)

/** Read a world back. The services hold the solver that checks its physics. */
export const loadWorld = (plan: WorldPlan, data: unknown, services: Context.Context<never>): unknown =>
  plannedIn(plan).decode(data, services)

/**
 * A stream per key, seeded from the session's seed, the node's path and the tick, so that it is the same on every
 * peer and after a rollback. Unlike the stream of `$.random` it keeps no state between ticks.
 */
export function streams(seed: number, path: string, tick: number) {
  const open = new Map<string, () => number>()
  return (key: string) => {
    const found = open.get(key)
    if (found) return found
    let state = hash(`${seed}/${path}/${tick}/${key}`)
    const made = () => {
      const [value, next] = draw(state)
      state = next
      return value
    }
    open.set(key, made)
    return made
  }
}

const names = new WeakMap<Parts, new (read: (name: string) => unknown) => object>()

/**
 * The parts of one entity as an object with a getter for each, so a handler pays only for those it reads. The class is
 * made once per scene.
 */
export function partsOf(parts: Parts, read: (name: string) => unknown): object {
  let made = names.get(parts)
  if (made === undefined) {
    const source = Symbol("read")
    made = class {
      declare readonly [source]: (name: string) => unknown
      constructor(read: (name: string) => unknown) {
        Object.defineProperty(this, source, { value: read })
      }
    }
    for (const name of Object.keys(parts)) {
      Object.defineProperty(made.prototype, name, {
        enumerable: true,
        get(this: { readonly [source]: (name: string) => unknown }) { return this[source](name) }
      })
    }
    names.set(parts, made)
  }
  return new made(read)
}

/** The nearest scene above whose world a scene lives in. The types ask for one, so only untyped code finds none. */
export function hostOf(scene: Live["scene"], parent: Live | undefined): Live | undefined {
  if (scene.within === undefined) return undefined
  for (let at = parent; at; at = at.parent) if (at.scene.world === scene.within) return at
  throw new TypeError(`${scene.name} lives in a world that no scene above it owns`)
}

/** The parts of a scene at the commit its host is in. The commit may still be moving entities, so nothing is read yet. */
export const settledParts = ({ parts, within }: Live["scene"], node: Node, host: Live): object =>
  partsOf(parts!, name => within!["~arcadekit/World"].part(host.node.world, node.entity!, parts![name]!))

/** Whether two references name one entity. */
export const sameEntity = (a: Ref | undefined, b: Ref) =>
  a !== undefined && a.index === b.index && a.generation === b.generation
