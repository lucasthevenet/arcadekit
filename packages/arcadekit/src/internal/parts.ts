/**
 * How an action is read from the numbers of a frame, and written into one. An axis and a button have one entry there, and a
 * vector has two axes: `Walk.Move.x` and `Walk.Move.y`.
 */
import type { Action, Axis, Button, LevelOf, Value, VectorAction } from "../input/actions.js"
import type { Vec2 } from "../math/Vec2.js"
import { magnitude } from "../math/internal.js"
import { freeze } from "./data.js"

/** An action that has one entry in a frame. */
export type Part = Action<string, Axis | Button>
type Read = number | boolean | Vec2

const isVector = (action: Action): action is VectorAction => action.control._tag === "Vector"

/** The entries of an action in a frame, in a fixed order. */
export const partsOf = (action: Action): readonly Part[] => isVector(action) ? [action.x, action.y] : [action as Part]

/** A direction that is no longer than 1. It keeps where it points. */
export function short(x: number, y: number): Vec2 {
  const length = magnitude(x, y)
  return freeze(length > 1 ? { x: x / length, y: y / length } : { x, y })
}

/** What an action reads as. `at` is the number of an entry. A vector is shortened here, so nobody walks faster by what they send. */
export function readOf<A extends Action>(action: A, at: (id: string) => number): Value<A>
export function readOf(action: Action, at: (id: string) => number): Read {
  const { control, id } = action
  switch (control._tag) {
    case "Axis": return at(id)
    case "Button": return at(id) !== 0
    case "Vector": return short(at((action as VectorAction).x.id), at((action as VectorAction).y.id))
    default: {
      const never: never = control
      throw new TypeError(`Unknown control ${JSON.stringify(never)}`)
    }
  }
}

const size = (value: Read) => typeof value === "object" ? magnitude(value.x, value.y) : Math.abs(Number(value))

/** What an action reads as when several hold it: any button that is down, the strongest axis and the longest vector. */
export const strongest = (action: Action, all: readonly ((id: string) => number)[]): Read =>
  all.reduce<Read>((most, at) => {
    const next: Read = readOf(action, at)
    return size(next) > size(most) ? next : most
  }, readOf(action, () => 0))

/** Where each entry of an action stands when the action has this value. */
export const levels = (action: Action, value: LevelOf<Action>): readonly (readonly [part: Part, level: number])[] => {
  const each = typeof value === "number" ? [value] : [value.x, value.y]
  return partsOf(action).map((part, i) => [part, each[i] ?? 0])
}
