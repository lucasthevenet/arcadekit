import * as Schema from "effect/Schema"
import { freeze } from "../internal/data.js"
import type { Action, Button, Value } from "./actions.js"

/** `pressed` is the edge found when the device was sampled. A tap shorter than a tick is pressed and not held. */
export interface Press {
  readonly held: boolean
  readonly pressed: boolean
}

/**
 * One seat's input for one tick. An action that is absent is neutral: `0` for an axis, released for a button.
 *
 * `groups` holds the press groups: for each physical button that went down and drives several actions, those actions.
 * `messages` is a placeholder until sessions carry player messages.
 */
export interface Frame {
  readonly actions: Readonly<Record<string, number | Press>>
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
  actions: Schema.Record(Schema.String, Schema.Union([Schema.Finite, press])),
  groups: Schema.Array(Schema.Array(Schema.String)),
  messages: Schema.Array(Schema.Json)
})

/**
 * The best guess for a frame that has not arrived: held values and axes continue, and nothing happens twice.
 * A prediction therefore never repeats a press, and carries no press group and no message.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function predict(frame: Frame): Frame {
  const actions = Object.entries(frame.actions).map(([action, value]) =>
    [action, typeof value === "number" ? value : { held: value.held, pressed: false }] as const)
  return freeze({ actions: Object.fromEntries(actions), groups: [], messages: [] })
}

/**
 * Two consecutive samples of one seat as one frame, for a host tick that submits fewer frames than it sampled.
 *
 * The later sample says what is held and where an axis stands, and a press of either sample survives, so a tick a
 * pacer skips loses no press. Press groups and player messages of both are carried, each exactly once.
 *
 * @category Rollback
 * @since 1.0.0-alpha.3
 */
export function merge(first: Frame, second: Frame): Frame {
  const actions: Record<string, number | Press> = {}
  for (const action of new Set([...Object.keys(first.actions), ...Object.keys(second.actions)])) {
    const before = first.actions[action]
    const after = second.actions[action]
    if (typeof before === "object" || typeof after === "object") {
      actions[action] = {
        held: typeof after === "object" ? after.held : after !== undefined && after !== 0,
        pressed: (typeof before === "object" && before.pressed) || (typeof after === "object" && after.pressed)
      }
    } else actions[action] = after ?? 0
  }
  return freeze({
    actions,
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
export function read<const A extends Action>(frame: Frame, action: A): Value<A> {
  const value = frame.actions[action.id]
  if (action.control._tag === "Axis") return (typeof value === "number" ? value : 0) as Value<A>
  return (typeof value === "object" && (value.held || value.pressed)) as Value<A>
}

/**
 * Whether a button was pressed in this frame. A scene handles at most one press of each action per tick.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export function pressed(frame: Frame, action: Action<string, Button>): boolean {
  const value = frame.actions[action.id]
  return typeof value === "object" && value.pressed
}
