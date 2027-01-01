/** An ECS world as a node: what it keeps, and how one tick of its systems runs. */
import * as Effect from "effect/Effect"
import type * as Message from "../../Message.js"
import { type Signal, signalOf } from "../../internal/node/cell.js"
import {
  adopt, Channel, type Kind, Making, mark, pathOf, reach, recall, rest, touch, type Current, valueOf, write
} from "../../internal/node/tree.js"
import { worldKey } from "../../internal/node/look.js"
import { deltaOf, paced } from "../../internal/node/time.js"
import type { Id } from "../../Player.js"
import { unknown } from "../../internal/errors.js"
import type { Frame, Needs, Plan, Transaction } from "../../internal/world.js"

/** What a node offers for the world it holds. */
export interface Held<out V, out W> {
  /** The entities and the resources as they are now. */
  readonly view: Effect.Effect<V>
  /**
   * Change the world. The writer is gone when this is done. It has to be synchronous, and it returns nothing.
   */
  readonly change: (edit: (world: W) => undefined) => Effect.Effect<void>
  /** A system sent this, or the solver of this world reported it. It is heard before the next system runs. */
  readonly heard: <M extends Message.Any>(message: M) => Signal<M["Type"]>
}

/** A stream per key. So it does not matter in which order the systems of a tick draw. */
function streams(begin: (key: string) => () => number) {
  const open = new Map<string, () => number>()
  return (key: string) => {
    const found = open.get(key)
    if (found) return found
    const made = begin(key)
    open.set(key, made)
    return made
  }
}

export function hold<V, W>(
  name: string, plan: Plan<V, W>, setup: ((world: W) => undefined) | undefined
): Effect.Effect<Held<V, W>, never, Making | Current | Needs<V>> {
  const world = plan["~arcadekit/World"]
  const make = () => Effect.map(Making, (node): Held<V, W> => {
    const { tree } = node, { services } = tree
    const actions = world.actions(tree.actions)
    /** Open for as long as the systems of a tick run. Handlers they call work on the same world. */
    let now: Transaction<V, W> | undefined
    /**
     * Whether a page took back a rule that had changed the world while its systems ran. One change cannot be taken out of
     * such a tick, so then the whole tick of this world is left to the room.
     */
    let undone = false
    const edit = (tx: Transaction<V, W>, change: (world: W) => undefined) => {
      if (change(tx.writer) !== undefined) throw new TypeError("World edits must be synchronous and return undefined")
    }
    const within = (change: (tx: Transaction<V, W>) => void, tx: Transaction<V, W>): V => {
      now = tx
      try {
        change(tx)
        return tx.finish()
      } finally {
        now = undefined
        tx.revoke()
      }
    }
    const heard = new Map<string, Channel>()
    const channel = (tag: string) => {
      const found = heard.get(tag) ?? new Channel()
      heard.set(tag, found)
      return found
    }
    const tell = (message: { readonly _tag: string }) => {
      const to = heard.get(message._tag)
      if (to) tree.now(to.tell(message))
    }

    node.parts.set(worldKey, plan)
    node.cells.push(within(tx => { if (setup) edit(tx, setup) }, world.begin()))
    node.codecs.push({ encode: world.encode, decode: world.decode, store: true })
    node.processes.push(paced(node, Effect.sync(() => {
      const beat = rest(node).beat!
      const seats = tree.players.map(({ id: player, slot }) => {
        const input: Record<string, number> = {}
        for (const action of actions) {
          try {
            input[action] = tree.level(node, player, action)
          } catch (cause) {
            if (cause !== unknown) throw cause
            // What a player does can be unknown here. That matters only in a tick in which a system runs that lists the action.
            Object.defineProperty(input, action, { enumerable: true, get: () => { throw unknown } })
          }
        }
        return { slot, player: player as Id, input }
      })
      const dice = tree.dice, frame: Frame = {
        services, tick: tree.tick, dt: deltaOf(node), seats, timer: beat.timer,
        random: Object.assign(() => dice.nextDoubleUnsafe(), {
          for: streams(key => tree.stream(node, key))
        }),
        engine(type, read) { if (heard.has(type.tag)) read().forEach(tell) },
        send: tell
      }
      touch(node)
      undone = false
      write(node, 0, within(tx => tx.execute(frame), world.begin(node.cells[0])))
      if (undone) throw unknown
    })))

    return {
      view: Effect.sync(() => {
        reach(node)
        recall(node, 0)
        return now ? now.reader : valueOf(node, 0) as V
      }),
      change: change => Effect.sync(() => {
        touch(node)
        if (now) {
          edit(now, change)
          tree.undoing(() => { undone = true })
        }
        else write(node, 0, within(tx => edit(tx, change), world.begin(node.cells[0])))
        // A change is only a part of the world, so what was guessed about the rest of it still is.
        if (tree.guess) mark(node, 0)
      }),
      heard(message) {
        if (!world.sends(message)) throw new TypeError(`No system of ${pathOf(node)} sends ${message.tag}`)
        return signalOf(channel(message.tag))
      }
    }
  })
  const kind: Kind = { key: worldKey, make }
  return adopt(kind, name, {}) as never
}
