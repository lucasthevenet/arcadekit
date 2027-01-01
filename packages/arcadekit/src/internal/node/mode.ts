/**
 * What a node does only for a while. The node has a holder, and what lives in the holder is the one mode that is on. Going
 * to another mode ends that one with all it declared and makes the next, so nothing has to be switched off.
 */
import * as Effect from "effect/Effect"
import { freezeState } from "../data.js"
import { cellOf, type Heard, type Signal, signalOf } from "./cell.js"
import { adopt, Channel, type Kind, type Live, Making, pathOf, type Run } from "./tree.js"

/** A mode the node left, and the one it went to. */
export interface Change<out K extends string> {
  readonly from: K
  readonly to: K
}

export interface Holder {
  readonly node: Live
  readonly now: Effect.Effect<string>
  readonly go: (mode: string, data?: unknown) => Effect.Effect<void>
  readonly changed: Heard<Change<string>>
  /** The mode that is on. Nothing, once the node that has it is gone. */
  readonly on: () => Live | undefined
  /** What going there gave it. */
  readonly data: () => unknown
}

interface Entered {
  readonly data: unknown
}

/** The mode of a holder that is on, for an answer that needs the nodes of a class. A holder that is there always has one, so where there is none, that one is held back. */
export function modeOf(holder: Live, type: string): Live | undefined {
  const on = last(holder)
  if (!on && !holder.freed) holder.tree.needs(type)
  return on
}
const last = (holder: Live) => holder.children.find(it => !it.freed)

export type Body = Run<unknown> | ((data: never) => Run<unknown>)

/** Add a holder under a name. `offer` runs in it, and says how each mode is made and what the holder offers. */
export const hold = <A>(
  key: string, name: string, initial: string, offer: (holder: Holder) => { readonly modes: readonly (readonly [mode: string, body: Body])[]; readonly offered: A }
): Run<A> => {
  const make = Effect.flatMap(Making, node => {
    const { tree } = node, kinds = new Map<string, Kind>()
    const mode = cellOf(node, initial)
    const changed: Signal<Change<string>> = signalOf(new Channel<Change<string>>({ node, at: node.signals++ }))
    /** What the mode that is made next tells first. A mode that a rollback makes again tells nothing. */
    let change: Change<string> | undefined
    const enter = (data: unknown) => Effect.suspend(() => Effect.asVoid(node.join!({ data: freezeState(data) } satisfies Entered) as Effect.Effect<Live>))
    const holder: Holder = {
      node, now: mode.get, changed,
      on: () => modeOf(node, `${key}/${node.cells[mode.at] as string}`),
      data: () => (holder.on()?.props as Entered | undefined)?.data ?? null,
      go: (to, data = null) => Effect.suspend(() => {
        if (tree.making > 0) throw new TypeError(`${pathOf(node)} changes while a node is made. Go to another mode in a handler or in Mode.enter`)
        if (node.freed) return Effect.void
        if (!kinds.has(to)) throw new TypeError(`${pathOf(node)} has no mode ${JSON.stringify(to)}`)
        const from = node.cells[mode.at] as string, before = last(node)
        if (before) tree.free(before)
        change = { from, to }
        return Effect.andThen(mode.set(to), enter(data))
      })
    }
    const { modes, offered } = offer(holder)
    for (const [mode, body] of modes) kinds.set(mode, {
      key: `${key}/${mode}`, box: true, mode: true,
      make: ({ data }: Entered) => {
        const told = change
        change = undefined
        return Effect.andThen(told ? tree.later(() => changed.emit(told)) : Effect.void, Effect.suspend(() => Effect.isEffect(body) ? body : body(data as never)))
      }
    })
    // After a rollback the holder already knows the mode that it makes again.
    node.join = (props, _, type) => Effect.suspend(() => {
      const now = type?.slice(key.length + 1) ?? node.cells[mode.at] as string, kind = kinds.get(now)
      if (!kind) throw new TypeError(`${pathOf(node)} has no mode ${JSON.stringify(now)}`)
      return tree.mount(kind, "#", props, node)
    })
    if (!kinds.has(initial)) throw new TypeError(`${pathOf(node)} has no mode ${JSON.stringify(initial)}`)
    return Effect.as(enter(null), offered)
  })
  return adopt<A>({ key, box: true, make: () => make }, name, {})
}
