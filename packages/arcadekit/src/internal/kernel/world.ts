/**
 * The ECS world of a kernel simulation scene.
 *
 * A world stays inside its scene: `shares` never sees it, and no other scene can read it. It is part of the node, so
 * it is checkpointed, rolled back, replayed and fingerprinted with the model beside it. One transaction covers one
 * tick of one node; the writer a handler gets is revoked when that handler returns, so nothing escapes its turn.
 */
import type * as Context from "effect/Context"
import type { Frame as WorldFrame, Plan as WorldPlan, Transaction } from "../world.js"
import { draw, hash } from "./records.js"

export type { WorldFrame }
/** What there is before a scene has its first tick. */
export type Beginning = Pick<WorldFrame, "tick" | "dt" | "random" | "services">

/** The world of one node for the length of one tick. */
export interface Ground {
  /** What handlers read. It shows the writes of every handler that has already run this tick. */
  readonly view: () => unknown
  /** Apply a change a handler's transition recorded, once that transition is accepted. */
  readonly write: (change: (world: never) => undefined) => void
  /** Run this world's rules in phase order, after what the scene handles in round 0 and before its `step`. */
  readonly round: (frame: WorldFrame, handlers: () => void, step: () => void) => void
  /** Let in what the scene's handlers spawned in a later round, and deliver what they sent. */
  readonly settle: (frame: WorldFrame) => void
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
    settle: frame => transaction.settle(frame),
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
export const initial = (plan: WorldPlan, now: Beginning, build: (writer: never) => void): unknown =>
  plannedIn(plan).initial(now, writer => void build(writer as never))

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
