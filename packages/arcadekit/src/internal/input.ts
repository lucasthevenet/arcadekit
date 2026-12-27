/** How the library reads what a player did. `Input` exports the declarations and leaves these out. */
import type * as Schema from "effect/Schema"
import type { Entry, Frame, Press } from "../input/frame.js"
import { freeze } from "./data.js"

export const isPress = (entry: Entry | undefined): entry is Press => typeof entry === "object" && "held" in entry
/** Whether these are the messages that a player sent, each as its data. */
export const isTold = (entry: Entry | undefined): entry is readonly Schema.Json[] => Array.isArray(entry)

/** Where a button of a mouse is in `buttons` of an event, which has the right one before the middle one. */
export const buttonBit = (button: number) => button === 1 ? 4 : button === 2 ? 2 : 1 << button

export const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0

/** Where an axis stands, held to its range and to the steps it was declared with. */
export function scalar(n: number, steps: number | undefined) {
  const value = clamp(n)
  return (steps ? Math.round(value * steps) / steps : value) || 0
}

/** An entry as a number: where an axis stands, or 1 for a button that was down for any part of the tick. */
export const level = (entry: Entry | undefined): number =>
  typeof entry === "number" ? entry : isPress(entry) ? Number(entry.held || entry.pressed) : 0

/** How far a wheel moved an axis in this frame. A frame names what it likes, so only a number counts. */
export function turnOf({ actions, turned }: Frame, action: string): number {
  const by = actions[action]
  return typeof turned?.[action] === "number" && typeof by === "number" ? by : 0
}

/** Where an axis stands once this frame is over: a wheel that moved it then moves it no further. */
export function restOf({ actions, turned }: Frame, action: string): number {
  const at = turned?.[action]
  return typeof at === "number" ? at : level(actions[action])
}

type Turn = readonly [action: string, by: number]

const turnsIn = (frame: Frame): readonly Turn[] =>
  Object.keys(frame.turned ?? {}).map(action => [action, turnOf(frame, action)])

/** A frame in which a wheel turned this far and nothing else happened. */
const turning = (turns: readonly Turn[]): Frame | undefined =>
  turns.length === 0 ? undefined : freeze({
    actions: Object.fromEntries(turns),
    turned: Object.fromEntries(turns.map(([action]) => [action, 0])),
    groups: []
  })

/** What a wheel turned in a frame, on the axes asked for and without anything else the frame says. */
export const turnedIn = (frame: Frame, axes: ReadonlySet<string>): Frame | undefined =>
  turning(turnsIn(frame).filter(([action, by]) => by !== 0 && axes.has(action)))

/**
 * What one tick takes of a frame, and what it leaves for the next one. An axis moves a full step in a tick at most, so
 * the turns of a wheel that were folded into one frame are spread over the ticks that follow, and none of them is lost.
 */
export function fit(frame: Frame): readonly [now: Frame, left: Frame | undefined] {
  const far = turnsIn(frame).filter(([, by]) => Math.abs(by) > 1)
  if (far.length === 0) return [frame, undefined]
  const step = Object.fromEntries(far.map(([action, by]) => [action, Math.sign(by)]))
  return [
    freeze({ ...frame, actions: { ...frame.actions, ...step } }),
    turning(far.map(([action, by]) => [action, by - Math.sign(by)]))
  ]
}

/**
 * What a frame says, as text. A neutral entry says the same as none, so it is left out. An axis that a wheel moved also
 * says where it goes from there.
 */
export const said = ({ actions, turned, groups }: Frame): string =>
  JSON.stringify([
    Object.entries(actions).filter(([, entry]) => isTold(entry) ? entry.length > 0 : level(entry) !== 0)
      .map(([action, entry]) => [action, entry, turned?.[action]]),
    groups
  ])
