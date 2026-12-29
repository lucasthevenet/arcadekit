import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { down, isPress, isTold, pressOf, restOf, turnOf } from "../internal/input.js"
import { acting, said } from "../internal/said.js"
import type { Sent } from "../Message.js"
import type { Pressable } from "./actions.js"

/** `pressed` is the edge found when the device was sampled. A tap shorter than a tick is pressed and not held. */
export interface Press {
  readonly held: boolean
  readonly pressed: boolean
  /** How many ticks before the end of this tick a press was. Below 0 it was after that, and without it at the end. */
  readonly ago?: number
}

/**
 * What a frame holds under one name: a number for an axis, a `Press` for a button. Under the tag of a `Message.player` it
 * is the data of each one that the player sent, in order.
 */
export type Entry = number | Press | readonly Schema.Json[]

/**
 * What one seat does in one tick, by action id and by the tag of a message. What is absent is neutral: `0` for an axis,
 * released for a button and no message.
 *
 * `turned` names the axes a wheel moved in this tick, each with where it stands without the wheel. Any other source says
 * where an axis is. A wheel says how far it went, and that counts once, like a press.
 * `groups` holds the press groups: for each physical button that went down and drives several actions, those actions.
 */
export interface Frame {
  readonly actions: Readonly<Record<string, Entry>>
  readonly turned?: Readonly<Record<string, number>>
  readonly groups: readonly (readonly string[])[]
}

/** What no device made and a player does once: press a button, or send a message. */
export type Act = Pressable | Sent

/** No action and no press group. */
export const neutral: Frame = freeze({ actions: {}, groups: [] })

const press = Schema.Struct({ held: Schema.Boolean, pressed: Schema.Boolean, ago: Schema.optionalKey(Schema.Finite) })

/**
 * The wire, recording and checkpoint form of a frame. Axes are quantized when they are sampled, not here.
 *
 * @category Schemas
 * @since 1.0.0-alpha.3
 */
export const Frame: Schema.Codec<Frame> = Schema.Struct({
  actions: Schema.Record(Schema.String, Schema.Union([Schema.Finite, press, Schema.Array(Schema.Json)])),
  turned: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  groups: Schema.Array(Schema.Array(Schema.String))
})

/**
 * The best guess for a frame that has not arrived: held values and axes continue, and nothing happens twice.
 * A prediction therefore never repeats a press or a message, and carries no press group. An axis that a
 * wheel moved goes back to where it stands without the wheel.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function predict(frame: Frame): Frame {
  const actions: Record<string, Entry> = {}
  for (const [action, value] of Object.entries(frame.actions)) {
    if (!isTold(value)) actions[action] = isPress(value)
      ? { held: value.held, pressed: false }
      : restOf(frame, action)
  }
  return freeze({ actions, groups: [] })
}

/**
 * One seat's frame with what no device made: a button that a view was clicked on, or a `Message.player`. From here on it
 * is routed, recorded and rolled back as a key press is.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button() })
 * Input.raise(Input.neutral, Sail.Boost).actions // { "Sail.Boost": { held: false, pressed: true } }
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export function raise(frame: Frame, ...input: readonly Act[]): Frame {
  if (input.length === 0) return frame
  const actions: Record<string, Entry> = { ...frame.actions }
  for (const act of input) {
    const one = acting(act)
    if (said in one) {
      const { id, data } = one[said], before = actions[id]
      actions[id] = [...isTold(before) ? before : [], data]
    } else {
      const now = actions[one.id]
      const held = isPress(now) && now.held
      actions[one.id] = pressOf(held, now, down(held))
    }
  }
  return freeze({ ...frame, actions })
}

/**
 * Two consecutive samples of one seat as one frame, for a host tick that submits fewer frames than it sampled.
 *
 * The later sample says what is held and where an axis stands, and a press of either sample survives, so a tick a
 * pacer skips loses no press. Messages and press groups of both are carried, each exactly once. Of two presses
 * of a button the first one counts, with its `ago`.
 *
 * What a wheel turned in both adds up, so it may pass the full step an axis moves in one tick. A session takes one step
 * a tick and carries the rest into the next. An axis that a wheel moved in one sample and something else holds in the
 * other shows the turn in this tick and the hold from the next one on.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function merge(first: Frame, second: Frame): Frame {
  const actions: Record<string, Entry> = {}
  const turned: Record<string, number> = {}
  for (const action of new Set([...Object.keys(first.actions), ...Object.keys(second.actions)])) {
    const before = first.actions[action]
    const after = second.actions[action]
    if (isTold(before) || isTold(after)) {
      actions[action] = [...isTold(before) ? before : [], ...isTold(after) ? after : []]
    } else if (isPress(before) || isPress(after)) {
      actions[action] = pressOf(isPress(after) ? after.held : after !== undefined && after !== 0, before, after)
    } else {
      const by = turnOf(first, action) + turnOf(second, action)
      const at = restOf(second, action)
      actions[action] = by || at
      if (by !== 0) turned[action] = at
    }
  }
  return freeze({
    actions,
    ...(Object.keys(turned).length > 0 && { turned }),
    groups: [...first.groups, ...second.groups]
  })
}
