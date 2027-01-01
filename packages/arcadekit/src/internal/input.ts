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

/** A tick is cut into this many parts. Sums of them and of whole ticks are exact, so a moment has the same bits in any tick. */
const parts = 128
/**
 * A device says no more than this many ticks, before or after. A page runs five of them at most for one displayed frame. A
 * browser may tell of a press only after the frame that ends such a gap, and the next frame can come two ticks later.
 */
export const reach = 8

/** How many ticks before the end of its tick a press went down, as a frame has it. */
export const agoOf = (ticks: number) => Math.round(Math.min(reach, Math.max(-reach, ticks)) * parts) / parts || 0

/** A button that is pressed. A press at the end of the tick, such as one of a bot or a tool, has no `ago`. */
export const down = (held: boolean, ago = 0): Press => {
  const when = agoOf(ago)
  return when === 0 ? { held, pressed: true } : { held, pressed: true, ago: when }
}

/** A button of which several things are known. It was pressed when one of them says so, and the first one says when. */
export function pressOf(held: boolean, ...all: readonly (Entry | undefined)[]): Press {
  for (const one of all) if (isPress(one) && one.pressed) return one.ago === undefined ? { held, pressed: true } : { held, pressed: true, ago: one.ago }
  return { held, pressed: false }
}

/** Whether a button is pressed in both frames. One frame has room for one press of it. */
export const twice = (first: Frame, second: Frame): boolean => Object.entries(first.actions).some(([action, before]) => {
  const after = second.actions[action]
  return isPress(before) && before.pressed && isPress(after) && after.pressed
})

/** What the event of a press says of when it was, in ticks. */
export const momentOf = ({ ago }: Press) => ago === undefined ? undefined : { data: ago }

/** Change when the presses of a frame were. A frame without one is left as it is. */
function retimed(frame: Frame, change: (ago: number) => number): Frame {
  const presses = Object.entries(frame.actions).flatMap(([action, entry]) => isPress(entry) && entry.pressed ? [[action, entry] as const] : [])
  if (presses.length === 0) return frame
  return freeze({
    ...frame,
    actions: {
      ...frame.actions,
      ...Object.fromEntries(presses.map(([action, { held, ago = 0 }]) => {
        const now = change(ago)
        return [action, now === 0 ? { held, pressed: true } : { held, pressed: true, ago: now }]
      }))
    }
  })
}

/** What happened in a frame, heard this many ticks after the tick it was sent for. Every press keeps its moment. */
export const delayed = (frame: Frame, ticks: number): Frame => retimed(frame, ago => ago + ticks)

/**
 * A frame of a page, for a match that keeps pace with its room and so runs no tick or two in some ticks of the page. Then
 * the picture stands still for one, or moves twice as fast. A press has the moment of the match that its player saw:
 * `before` is how many ticks of the match the last tick of the page ran, and `after` how many this one runs.
 */
export const paced = (frame: Frame, before: number, after: number): Frame =>
  before === 1 && after === 1 ? frame : retimed(frame, ago => ago > 0
    ? Math.min(ago, 1) * before + Math.max(ago - 1, 0)
    : Math.max(ago, -1) * after + Math.min(ago + 1, 0))

/** The same entries with every number held to the range of an axis, or the same object when all of them are in it. */
const ranged = <E extends Entry>(entries: Readonly<Record<string, E>>): Readonly<Record<string, E | number>> =>
  Object.values(entries).some(entry => typeof entry === "number" && Math.abs(entry) > 1)
    ? Object.fromEntries(Object.entries(entries).map(([action, entry]) => [action, typeof entry === "number" ? clamp(entry) : entry]))
    : entries

/**
 * The frame of a machine that may lie, with only what a device can say: when a press was, how far an axis stands, and one
 * full step for a wheel.
 */
export function honest(frame: Frame): Frame {
  const actions = ranged(frame.actions), turned = frame.turned && ranged(frame.turned)
  const inRange = actions === frame.actions && turned === frame.turned
  return retimed(inRange ? frame : freeze({ ...frame, actions, ...(turned && { turned }) }), agoOf)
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

/**
 * What two sources did for one seat in the same tick. The stronger one says where an axis stands, and a button is down when
 * either holds it. One that is held already is not pressed again by the other.
 */
export function beside(own: Frame, other: Frame): Frame {
  const actions: Record<string, Entry> = { ...own.actions }, turned: Record<string, number> = { ...own.turned }
  for (const [action, entry] of Object.entries(other.actions)) {
    const before = actions[action], rest = turned[action]
    if (isPress(entry)) {
      const was = isPress(before) && before.held
      actions[action] = pressOf(was || entry.held, before, was ? undefined : entry)
    } else if (typeof entry === "number") {
      if (Math.abs(entry) > Math.abs(level(before))) {
        actions[action] = entry
        delete turned[action]
      } else if (rest !== undefined && Math.abs(entry) > Math.abs(rest)) turned[action] = entry
    }
  }
  return freeze({ actions, ...(Object.keys(turned).length > 0 && { turned }), groups: own.groups })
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
