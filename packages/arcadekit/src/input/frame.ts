import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import { isChosen, isPress, restOf, turnOf } from "../internal/input.js"
import type { Action, Axis, Button, Pressable, Value } from "./actions.js"

/** `pressed` is the edge found when the device was sampled. A tap shorter than a tick is pressed and not held. */
export interface Press {
  readonly held: boolean
  readonly pressed: boolean
}

/** What a frame holds for one action: a number for an axis, a `Press` for a button, the data of every choice made. */
export type Entry = number | Press | readonly Schema.Json[]

/**
 * One seat's input for one tick, by action id. An action that is absent is neutral: `0` for an axis, released for a
 * button and no choice.
 *
 * `turned` names the axes a wheel moved in this tick, each with where it stands without the wheel. Any other source says
 * where an axis is. A wheel says how far it went, and that counts once, like a press.
 * `groups` holds the press groups: for each physical button that went down and drives several actions, those actions.
 * `messages` holds what is no input: each `Message.authority` the session's authority sends, with its address.
 */
export interface Frame {
  readonly actions: Readonly<Record<string, Entry>>
  readonly turned?: Readonly<Record<string, number>>
  readonly groups: readonly (readonly string[])[]
  readonly messages: readonly Schema.Json[]
}

/** No action, no press group and no message. */
export const neutral: Frame = freeze({ actions: {}, groups: [], messages: [] })

const press = Schema.Struct({ held: Schema.Boolean, pressed: Schema.Boolean })

/**
 * The wire, recording and checkpoint form of a frame. Axes are quantized when they are sampled, not here.
 *
 * @category Schemas
 * @since 1.0.0-alpha.3
 */
export const Frame: Schema.Codec<Frame> = Schema.Struct({
  actions: Schema.Record(Schema.String, Schema.Union([Schema.Finite, press, Schema.Array(Schema.Json)])),
  turned: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  groups: Schema.Array(Schema.Array(Schema.String)),
  messages: Schema.Array(Schema.Json)
})

/**
 * The best guess for a frame that has not arrived: held values and axes continue, and nothing happens twice.
 * A prediction therefore never repeats a press or a choice, and carries no press group and no message. An axis that a
 * wheel moved goes back to where it stands without the wheel.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function predict(frame: Frame): Frame {
  const actions: Record<string, Entry> = {}
  for (const [action, value] of Object.entries(frame.actions)) {
    if (!isChosen(value)) actions[action] = isPress(value)
      ? { held: value.held, pressed: false }
      : restOf(frame, action)
  }
  return freeze({ actions, groups: [], messages: [] })
}

/**
 * One seat's frame with input that no device made: a button a view was clicked on, or a choice with its data. From here
 * on it is routed, recorded and rolled back as a key press is.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button([Input.key("Space")]) })
 * Input.raise(Input.neutral, Sail.Boost).actions // { "Sail.Boost": { held: false, pressed: true } }
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export function raise(frame: Frame, ...input: readonly Pressable[]): Frame {
  if (input.length === 0) return frame
  const actions: Record<string, Entry> = { ...frame.actions }
  for (const one of input) {
    const now = actions[one.id]
    actions[one.id] = "data" in one ? [...isChosen(now) ? now : [], one.data]
      : { held: isPress(now) && now.held, pressed: true }
  }
  return freeze({ ...frame, actions })
}

/**
 * Two consecutive samples of one seat as one frame, for a host tick that submits fewer frames than it sampled.
 *
 * The later sample says what is held and where an axis stands, and a press of either sample survives, so a tick a
 * pacer skips loses no press. Choices, press groups and messages of both are carried, each exactly once.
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
    if (isChosen(before) || isChosen(after)) {
      actions[action] = [...isChosen(before) ? before : [], ...isChosen(after) ? after : []]
    } else if (isPress(before) || isPress(after)) {
      actions[action] = {
        held: isPress(after) ? after.held : after !== undefined && after !== 0,
        pressed: (isPress(before) && before.pressed) || (isPress(after) && after.pressed)
      }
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
    groups: [...first.groups, ...second.groups],
    messages: [...first.messages, ...second.messages]
  })
}

/**
 * Read one action: the axis value, or whether the button was down for any part of this tick, so that a tap
 * shorter than a tick still reads as down.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export function read<const A extends Action<string, Axis | Button>>(frame: Frame, action: A): Value<A> {
  const value = frame.actions[action.id]
  if (action.control._tag === "Axis") return (typeof value === "number" ? value : 0) as Value<A>
  return (isPress(value) && (value.held || value.pressed)) as Value<A>
}

/**
 * Whether a button was pressed in this frame. A scene handles at most one press of each action per tick.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export function pressed(frame: Frame, action: Action<string, Button>): boolean {
  const value = frame.actions[action.id]
  return isPress(value) && value.pressed
}
