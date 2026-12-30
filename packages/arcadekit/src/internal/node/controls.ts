/** What players do, as a node asks for it: for one that it names, for the owner of its branch, or for everybody. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Action, Button, Group } from "../../input/actions.js"
import type { Act } from "../../input/frame.js"
import type { FromPlayer, Sent } from "../../Message.js"
import { partsOf, strongest } from "../parts.js"
import { acting, isFromPlayer } from "../said.js"
import { type Doing, doing, sending } from "./bots.js"
import { cellOf, type Heard, heardAs, signalOf } from "./cell.js"
import { nobody } from "./known.js"
import { deltaOf } from "./time.js"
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

/** What the actions of a group read on this tick. Of everybody it is the strongest axis, the longest vector and any button that is down. */
export const valuesOf = (group: Group, whose: Whose) => asking((node, context) => {
  const { tree } = node, { beat } = rest(node), player = whose(node, context)
  if (!beat) throw new TypeError("There is input only while the game ticks")
  const all = (player === undefined ? beat.players.map(({ id }) => id) : [player]).map(player =>
    (action: string) => tree.hears(node, player, action) ? beat.level(player, action) : 0)
  return Object.fromEntries(Object.entries(group).map(([name, action]) => [name, strongest(action, all)]))
})

interface Did {
  readonly player: string
  readonly data: unknown
}

/** One player presses this button or sends this message, by its id or tag. It is heard with the data of the message. */
export const didOf = (name: string, whose: Whose): Effect.Effect<Heard<unknown>> => asking((node, context) => {
  const player = whose(node, context)
  return player === undefined ? heardAs(signalOf<Did>(node.tree.did(name)), ({ data }) => data)
    : signalOf(node.tree.did(name, player))
})

/** The same of everybody, with who it was. */
export const didAny = (name: string): Effect.Effect<Heard<Did>> => asking(node => signalOf(node.tree.did(name)))

/**
 * When a button was pressed, in seconds of the node that hears it. A press says nothing of it when no device made it,
 * such as that of a bot, and then it was at the end of this tick.
 */
const whenOf = (ticks: unknown, node: Live) => ({ ago: (ticks as number | undefined ?? 0) * deltaOf(node) || 0 })

/** One player presses this button. */
export const pressed = ({ id }: Action<string, Button>, whose: Whose): Effect.Effect<Heard<unknown>> =>
  Effect.flatMap(didOf(id, whose), heard => asking(node => heardAs(heard, ticks => whenOf(ticks, node))))
/** The same of everybody, with who it was. */
export const pressedAny = <By>({ id }: Action<string, Button>, by: (player: string) => By): Effect.Effect<Heard<unknown>> =>
  Effect.flatMap(didAny(id), heard => asking(node => heardAs(heard, ({ player, data }) =>
    ({ by: by(player), ...whenOf(data, node) }))))

/** What the owner of the branch tells the game. */
export const ownTold = ({ tag }: FromPlayer): Effect.Effect<Heard<unknown>> => didOf(tag, (node, context) => {
  if (node.tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and ${tag} is for a game. A view can call a method of the node`)
  return own(node, context)
})

/** Press a button or send a message for a seat, as a click does. */
export const acts = (act: Act, whose: Whose): Effect.Effect<void> =>
  asking((node, context) => pageOf(node).act(acting(act), whose(node, context)))

/** Hold actions and messages back from every node that is neither the one that is made nor below it. */
export const captured = (what: "all" | readonly (Action | Group | FromPlayer)[], whose: Whose): Effect.Effect<void, never, Making> =>
  asking((node, context) => {
    const actions = what === "all" ? what : new Set(what.flatMap(one => {
      if (isFromPlayer(one)) return [one.tag]
      return ("id" in one && "control" in one ? [one as Action] : Object.values(one as Group)).flatMap(partsOf).map(({ id, control }) => {
        if (control._tag === "Button" && control.global) throw new TypeError(`Nobody can hold back a global action: ${id}`)
        return id
      })
    }))
    Context.getUnsafe(context as Context.Context<Making>, Making).captures.push({ actions, player: whose(node, context) })
  })

/** Work the controls of the owner of the branch for as long as the node that is made lives. */
export const driving = (group: Group, think: Run<Readonly<Record<string, unknown>> | undefined>) =>
  bot(think, said => doing(group, said))

/** Send the messages of the owner of the branch for as long as the node that is made lives. */
export const telling = (think: Run<readonly Sent[] | undefined>) => bot(think, (sent, node) => sending(node.tree.plays.keys(), sent))

const bot = <A>(think: Run<A | undefined>, does: (said: A, node: Live) => Doing): Effect.Effect<void, never, Making> =>
  asking((node, context) => {
    if (node.tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and a bot plays in a game`)
    const { drives } = Context.getUnsafe(context as Context.Context<Making>, Making)
    const down = cellOf<readonly string[]>(node, [])
    // Who sees the node of a bot sees what it does, and not which buttons it holds.
    if (node.tree.secret) node.hidden.push({ cell: down.at, who: nobody })
    drives.push({
      player: own(node, context), down,
      think: Effect.map(think, said => said === undefined ? undefined : does(said, node))
    })
  })
