/** The places of an action that hold one key each, and what happens to the group when a player puts another key there. */
import { type Action, type Binding, type ButtonSource, type Defaults, type Source, sourcesOf, type StickSource } from "./actions.js"

/** A key, a button or a stick that a player can exchange for another. */
export type Exchangeable = ButtonSource | StickSource

/** Where one key of an action is. */
export interface Place {
  /** Which end of an axis two keys drive: -1 or 1. A button and a stick have none. */
  readonly end?: -1 | 1
  readonly source: Exchangeable
}

interface Found extends Place {
  readonly index: number
}

/**
 * A press of a finger or a pen, where a pointer is and how far a wheel turned are no keys, so they have no place and stay
 * when a player changes the others.
 */
function placesOf(source: Source, index: number): readonly Found[] {
  switch (source._tag) {
    case "Key":
    case "Pad":
    case "PadAxis":
      return [{ index, source }]
    case "PointerDown":
      return source.device === "any" || source.device === "mouse" ? [{ index, source }] : []
    case "Keys":
      return ([[-1, source.negative], [1, source.positive]] as const).map(([end, code]) =>
        ({ index, end, source: Object.freeze({ _tag: "Key" as const, code }) }))
    case "Pointer":
    case "Wheel":
      return []
    default: {
      const never: never = source
      throw new TypeError(`Unknown source ${JSON.stringify(never)}`)
    }
  }
}

export const places = (sources: readonly Source[]): readonly Found[] => sources.flatMap(placesOf)

/** Whether one press or push does both. How a stick is shaped does not matter. */
export function same(one: Exchangeable, other: Exchangeable): boolean {
  switch (one._tag) {
    case "Key": return other._tag === "Key" && other.code === one.code
    case "Pad": return other._tag === "Pad" && other.button === one.button
    case "PadAxis": return other._tag === "PadAxis" && other.axis === one.axis
    case "PointerDown":
      return other._tag === "PointerDown" && other.button === one.button &&
        (one.device === other.device || one.device === "any" || other.device === "any")
    default: {
      const never: never = one
      throw new TypeError(`Unknown source ${JSON.stringify(never)}`)
    }
  }
}

export const at = (one: Place, other: Place) => one.end === other.end && same(one.source, other.source)

/** The source with another key at one of its places, or nothing when that key does not fit there. */
function put(source: Source, end: -1 | 1 | undefined, to: Exchangeable): Source | undefined {
  if (source._tag === "Keys") {
    return to._tag !== "Key" ? undefined : Object.freeze(end === -1 ? { ...source, negative: to.code } : { ...source, positive: to.code })
  }
  if (source._tag !== "PadAxis") return to._tag === "PadAxis" ? undefined : to
  // The dead zone and the curve belong to the action, so another stick answers in the same way.
  return to._tag === "PadAxis" ? Object.freeze({ ...source, ...to }) : undefined
}

/** The stick alone, for an action that shapes it in its own way. */
const bare = (source: Exchangeable): Exchangeable =>
  source._tag === "PadAxis" ? Object.freeze({ _tag: "PadAxis" as const, axis: source.axis }) : source

const groupOf = ({ id }: Action) => id.slice(0, id.indexOf("."))
export const grouped = (actions: readonly Action[], action: Action) => actions.filter(other => groupOf(other) === groupOf(action))

/** What a seat has, with what it changed. */
export interface Table {
  readonly actions: readonly Action[]
  readonly defaults: Defaults
  readonly seat: number
  readonly changed: readonly Binding[]
}

const equal = (one: readonly Source[], other: readonly Source[]) => JSON.stringify(one) === JSON.stringify(other)

/** Say what a seat drives some actions with. What is as by default again is not kept, so it follows the next release. */
export function change(table: Table, next: ReadonlyMap<Action, readonly Source[]>): readonly Binding[] {
  const { changed, seat } = table
  const others = changed.filter(entry => entry.seat !== seat || ![...next.keys()].some(({ id }) => id === entry.action))
  return [...others, ...[...next].flatMap(([action, sources]) =>
    equal(sources, sourcesOf(table.defaults, action, seat, others)) ? [] : [{ action: action.id, sources, seat }])]
}

/**
 * Put another key where `from` is. Whatever else in the group has the new key gets the old one, so that no action loses
 * its key and none is pressed along with another. Nothing when `from` is not there, or when one of the two does not fit.
 */
export function exchange(
  table: Table, action: Action, from: Place, to: Exchangeable, stays: (other: Action) => boolean = () => false
): readonly Binding[] | undefined {
  const now = (one: Action) => sourcesOf(table.defaults, one, table.seat, table.changed)
  // A caller that names a key of an axis does not say which end it is.
  const mine = places(now(action)).find(one => same(one.source, from.source) && (from.end === undefined || from.end === one.end))
  if (!mine || !table.actions.some(({ id }) => id === action.id)) return undefined
  const next = new Map<Action, readonly Source[]>()
  for (const one of grouped(table.actions, action)) {
    const before = now(one), after = [...before]
    for (const { index, end, source } of places(before)) {
      const here = one.id === action.id && index === mine.index && end === mine.end
      if (!here && (!same(source, to) || stays(one))) continue
      const fits = put(after[index]!, end, here ? to : bare(mine.source))
      if (!fits) return undefined
      after[index] = fits
    }
    if (!equal(before, after)) next.set(one, after)
  }
  return change(table, next)
}

/** Give an action one more key. Nothing when another action of the group has it, because there is no key to give for it. */
export function add(table: Table, action: Action, to: Exchangeable): readonly Binding[] | undefined {
  if (!takes(undefined, action, to) || !table.actions.some(({ id }) => id === action.id)) return undefined
  const has = (one: Action) => places(sourcesOf(table.defaults, one, table.seat, table.changed)).some(({ source }) => same(source, to))
  if (has(action)) return table.changed
  if (grouped(table.actions, action).some(has)) return undefined
  return change(table, new Map([[action, [...sourcesOf(table.defaults, action, table.seat, table.changed), to]]]))
}

/**
 * Give an action its default keys back. An action of the group that took one of them gets what this one had for it, and
 * one that has it by default keeps it.
 */
export function restore(table: Table, action: Action): readonly Binding[] {
  const { seat } = table
  const without = (changed: readonly Binding[]) => changed.filter(entry => !(entry.action === action.id && entry.seat === seat))
  const declared = sourcesOf(table.defaults, action, seat, without(table.changed))
  let { changed } = table
  for (const [nth, { source: to }] of places(declared).entries()) {
    const from = places(sourcesOf(table.defaults, action, seat, changed))[nth]
    const others = changed
    changed = from && exchange({ ...table, changed: others }, action, from, to, other =>
      places(sourcesOf(table.defaults, other, seat, others.filter(entry => entry.action !== other.id))).some(({ source }) => same(source, to))) || changed
  }
  return without(changed)
}

/** Whether a slot can hold what the player just used: a key for a key, a button of the gamepad for one, a stick for a stick. */
export function takes(slot: Place | undefined, action: Action, to: Exchangeable): boolean {
  if (!slot) return action.control._tag === "Button" && to._tag !== "PadAxis"
  switch (slot.source._tag) {
    case "Key":
    case "PointerDown":
      return to._tag === "Key" || to._tag === "PointerDown" && slot.end === undefined
    case "Pad":
    case "PadAxis":
      return to._tag === slot.source._tag
    default: {
      const never: never = slot.source
      throw new TypeError(`Unknown source ${JSON.stringify(never)}`)
    }
  }
}
