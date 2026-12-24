import { freeze } from "../internal/data.js"
import { level, restOf, scalar } from "../internal/input.js"
import type { Action, Axis, Group, Values } from "./actions.js"
import type { Frame } from "./frame.js"

type Axes<G> = { [K in keyof G]: G[K] extends Action<string, Axis> ? K : never }[keyof G]

/** What becomes of one seat's frame on its way into a session. `map` makes one. */
export interface Mapping {
  readonly "~arcadekit/Mapping": (frame: Frame, seat: number) => Frame
}

/**
 * Turn the axes of a group into what a session should be sent, such as a stick turned by the camera of the player who
 * holds it. Give it to `Session.local`, `Session.online` or `Session.replica` as `input`.
 *
 * It runs when the host ticks, on the frame the session is about to be sent, so the wire, a rollback and a replay hold
 * its result and never run it again. It may therefore read what only this machine knows. A control another scene
 * captured reads as released there. An axis it leaves out stays as it was. Buttons can be read and not changed,
 * because a press belongs to the device that made it.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 * import { Vec2 } from "arcadekit/math"
 *
 * const Pad = Input.actions("Pad", {
 *   MoveX: Input.axis([Input.keys("KeyA", "KeyD")]),
 *   MoveY: Input.axis([Input.keys("KeyW", "KeyS")])
 * })
 *
 * export const facing = (yaw: number) => Input.map(Pad, ({ MoveX, MoveY }) => {
 *   const { x, y } = Vec2.rotate(Vec2.make(MoveX, MoveY), yaw)
 *   return { MoveX: x, MoveY: y }
 * })
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export function map<const G extends Group>(
  group: G, change: (values: Values<G>, seat: number) => { readonly [K in Axes<G>]?: number }
): Mapping {
  const named = Object.entries(group).filter(([, { control }]) => control._tag !== "Choice")
  /** The axes the change gives a value, by action id. `at` says where each action stands. */
  function changed(at: (action: string) => number, seat: number): Readonly<Record<string, number>> {
    const values = Object.fromEntries(named.map(([name, { id, control }]) =>
      [name, control._tag === "Axis" ? at(id) : at(id) !== 0]))
    return Object.fromEntries(Object.entries(change(values as Values<G>, seat)).flatMap(([name, value]) => {
      if (value === undefined) return []
      const action = group[name]
      if (action?.control._tag !== "Axis") {
        throw new TypeError(`${action?.id ?? name} is not an axis. Only an axis can be mapped`)
      }
      return [[action.id, scalar(value as number, action.control.steps)]]
    }))
  }
  return Object.freeze({
    "~arcadekit/Mapping": (frame: Frame, seat: number): Frame => {
      const now = changed(action => level(frame.actions[action]), seat)
      const actions = { ...frame.actions, ...now }
      if (frame.turned === undefined) return freeze({ ...frame, actions })
      // What a wheel does counts for one tick only, so every axis it makes a difference to says where it stands without.
      const still = changed(action => restOf(frame, action), seat)
      const turned = { ...frame.turned }
      for (const action of Object.keys({ ...now, ...still })) {
        const at = still[action] ?? restOf(frame, action)
        if (level(actions[action]) === at) delete turned[action]
        else turned[action] = at
      }
      return freeze({ ...frame, actions, turned })
    }
  })
}
