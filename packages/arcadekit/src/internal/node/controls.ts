/** What players do, as a node asks for it: for one that it names, for the owner of its branch, or for everybody. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Action, Group, Pressable } from "../../input/actions.js"
import { doing } from "./bots.js"
import { cellOf, type Heard, heardAs, signalOf } from "./cell.js"
import { Current, Here, type Live, Making, Me, pageOf, pathOf, rest, type Run } from "./tree.js"

/** Whose controls a node asks for, as the player's id. Nothing stands for everybody. */
export type Whose = (node: Live, context: Context.Context<never>) => string | undefined

/** The owner of the branch. All of a game for one player is theirs, as is a page with one seat, and then everybody is one. */
export const own: Whose = (node, context) => {
  const { page } = node.tree
  if (page) {
    if (page.seats.length === 1) return undefined
    const here = Context.getOrUndefined(context as Context.Context<Here>, Here)
    if (!here) throw new TypeError(`${pathOf(node)} is in the branch of no seat. Add it below Seat.each, or name a seat with Seat.of`)
    return String(here.id)
  }
  const me = Context.getOrUndefined(context as Context.Context<Me>, Me)
  if (me === undefined && !node.tree.solo) {
    throw new TypeError(`${pathOf(node)} is in the branch of no player. Add it below Player.each, or name a player with Player.of`)
  }
  return me?.id
}

const asking = <A>(ask: (node: Live, context: Context.Context<never>) => A): Effect.Effect<A> =>
  Effect.map(Effect.context<never>(), context => ask(Context.getUnsafe(context as Context.Context<Current>, Current), context))

/** The axes and buttons of a group on this tick. Of everybody it is the strongest axis, and any button that is down. */
export const valuesOf = (group: Group, whose: Whose) => asking((node, context) => {
  const { tree } = node, { beat } = rest(node), player = whose(node, context)
  if (!beat) throw new TypeError("There is input only while the game ticks")
  const of = (player: string, action: string) => tree.hears(node, player, action) ? beat.level(player, action) : 0
  return Object.fromEntries(Object.entries(group).flatMap(([name, { id, control }]) => {
    if (control._tag === "Choice") return []
    const value = player !== undefined ? of(player, id)
      : beat.players.reduce((most, { id: other }) => {
        const next = of(other, id)
        return Math.abs(next) > Math.abs(most) ? next : most
      }, 0)
    return [[name, control._tag === "Axis" ? value : value !== 0]]
  }))
})

interface Press {
  readonly player: string
  readonly data: unknown
}

/** A press or a choice of the owner of the branch, with the data of the choice. */
export const ownPress = (action: Action): Effect.Effect<Heard<unknown>> => asking((node, context) => {
  const player = own(node, context)
  return player === undefined ? heardAs(signalOf<Press>(node.tree.channel(`${action.id}/`)), ({ data }) => data)
    : signalOf(node.tree.channel(`${action.id}/${player}`))
})

/** Press a button for a seat, as its key does. */
export const pressing = (input: Pressable, whose: Whose): Effect.Effect<void> =>
  asking((node, context) => pageOf(node).press(input, whose(node, context)))

/** Hold actions back from every node that is neither the one that is made nor below it. */
export const captured = (what: "all" | readonly (Action | Group)[], whose: Whose): Effect.Effect<void, never, Making> =>
  asking((node, context) => {
    const actions = what === "all" ? what : new Set(what.flatMap(one =>
      "id" in one && "control" in one ? [one as Action] : Object.values(one as Group)).map(({ id, control }) => {
        if (control._tag === "Button" && control.global) throw new TypeError(`Nobody can hold back a global action: ${id}`)
        return id
      }))
    Context.getUnsafe(context as Context.Context<Making>, Making).captures.push({ actions, player: whose(node, context) })
  })

/** Work the controls of the owner of the branch for as long as the node that is made lives. */
export const driving = (group: Group, think: Run<Readonly<Record<string, unknown>> | undefined>): Effect.Effect<void, never, Making> =>
  asking((node, context) => {
    if (node.tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and a bot plays in a game`)
    const { drives } = Context.getUnsafe(context as Context.Context<Making>, Making)
    drives.push({
      player: own(node, context), down: cellOf<readonly string[]>(node, []),
      think: Effect.map(think, said => said && doing(group, said))
    })
  })
