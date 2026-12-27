/** What the branch of a seat makes of the axes that its match is sent, such as a stick turned by a camera. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Action, Group, LevelOf } from "../../input/actions.js"
import type { Frame } from "../../input/frame.js"
import { freeze } from "../data.js"
import { level, restOf, scalar } from "../input.js"
import { levels, readOf } from "../parts.js"
import { Current, type Live, Making, pathOf, type Run, Plays } from "./tree.js"

type Values = Readonly<Record<string, boolean | LevelOf<Action>>>
/** New values for the axes and the vectors of a group, by name. One that is left out stays as it was. */
export type Change = (values: Values) => Run<Readonly<Record<string, LevelOf<Action> | undefined>>>

/** A node that changes what one seat sends to one match. */
export interface Turn {
  readonly match: Live
  readonly seat: number
  readonly group: Group
  readonly change: Change
}

/** Change the axes that the seat of the branch sends to its match, for as long as the node that is made lives. */
export const mapping = (group: Group, change: Change): Effect.Effect<void, never, Making> => Effect.map(Effect.context<never>(), context => {
  const plays = Context.getOrUndefined(context as Context.Context<Plays>, Plays)
  if (!plays) {
    const node = Context.getUnsafe(context as Context.Context<Current>, Current)
    throw new TypeError(`${pathOf(node)} is in the branch of no seat that plays. Add it below Seat.each with a match, or Seat.follow`)
  }
  Context.getUnsafe(context as Context.Context<Making>, Making).turns.push({ ...plays, group, change })
})

/** The frame of a seat once a node has changed it. `ask` runs what the node asks for. */
export function steered(frame: Frame, { group, change }: Turn, ask: <A>(effect: Run<A>) => A): Frame {
  const named = Object.entries(group)
  /** The axes the change gives a value, by action id. `at` says where each action stands. */
  function changed(at: (action: string) => number): Readonly<Record<string, number>> {
    const values = Object.fromEntries(named.map(([name, action]) => [name, readOf(action, at)]))
    return Object.fromEntries(Object.entries(ask(change(values))).flatMap(([name, value]) => {
      if (value === undefined) return []
      const action = group[name]
      const control = action?.control
      if (!action || !control || control._tag === "Button") {
        throw new TypeError(`${action?.id ?? name} is not an axis. Only an axis or a vector can be mapped`)
      }
      return levels(action, value).map(([{ id }, level]) => [id, scalar(level, control.steps)])
    }))
  }
  const now = changed(action => level(frame.actions[action]))
  const actions = { ...frame.actions, ...now }
  if (frame.turned === undefined) return freeze({ ...frame, actions })
  // What a wheel does counts for one tick only, so every axis it makes a difference to says where it stands without.
  const still = changed(action => restOf(frame, action))
  const wheel = { ...frame.turned }
  for (const action of Object.keys({ ...now, ...still })) {
    const at = still[action] ?? restOf(frame, action)
    if (level(actions[action]) === at) delete wheel[action]
    else wheel[action] = at
  }
  return freeze({ ...frame, actions, turned: wheel })
}
