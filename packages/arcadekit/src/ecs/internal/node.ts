/** An ECS world as a node: what it keeps, and how one tick of its systems runs. */
import * as Effect from "effect/Effect"
import type * as Message from "../../Message.js"
import { type Signal, signalOf } from "../../internal/node/cell.js"
import { stepOf, timeOf, whole } from "../../internal/node/clock.js"
import {
  adopt, Channel, type Kind, Making, mark, pathOf, reach, recall, rest, touch, type Current
} from "../../internal/node/tree.js"
import { worldKey } from "../../internal/node/look.js"
import { draw, hash } from "../../internal/kernel/records.js"
import type { Id } from "../../Player.js"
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

/** A stream per key, seeded anew in each tick. So it does not matter in which order the systems of a tick draw. */
function streams(seed: string) {
  const open = new Map<string, () => number>()
  return (key: string) => {
    const found = open.get(key)
    if (found) return found
    let state = hash(`${seed}/${key}`)
    const made = () => {
      const [value, next] = draw(state)
      state = next
      return value
    }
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
    node.codecs.push({ encode: world.encode, decode: world.decode })
    node.processes.push({ run: Effect.sync(() => {
      const beat = rest(node).beat!
      const seats = tree.players.map(({ id: player, slot }) => {
        const own = Object.fromEntries(actions.map(action =>
          [action, tree.hears(node, player, action) ? beat.level(player, action) : 0]))
        return { slot, player: player as Id, input: own }
      })
      const dice = tree.dice, time = timeOf(node), step = stepOf(node), frame: Frame = {
        services, tick: tree.tick, dt: tree.dt * (step / whole), passes: ticks => time % (ticks * whole) < step, seats, timer: beat.timer,
        random: Object.assign(() => dice.nextDoubleUnsafe(), {
          for: streams(`${tree.seed}/${node.id}/${tree.tick}`)
        }),
        engine(type, read) { if (heard.has(type.tag)) read().forEach(tell) },
        send: tell
      }
      if (tree.guess) mark(node, 0)
      touch(node)
      node.cells[0] = within(tx => tx.execute(frame), world.begin(node.cells[0]))
    }) })

    return {
      view: Effect.sync(() => {
        reach(node)
        recall(node, 0)
        return now ? now.reader : node.cells[0] as V
      }),
      change: change => Effect.sync(() => {
        touch(node)
        // A change is only a part of the world, so what was guessed about the rest of it still is.
        if (tree.guess) mark(node, 0)
        if (now) edit(now, change)
        else node.cells[0] = within(tx => edit(tx, change), world.begin(node.cells[0]))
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
