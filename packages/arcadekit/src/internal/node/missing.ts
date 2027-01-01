/** What a page lacks of what its room told it of, because geometry takes longer to get there than the rest. */
import type { Vec3 } from "../../math/Vec3.js"

/** It never changes, so two commits with the same one lack the same. */
export interface Lacks {
  /** Where something is that is not here. Such an area is neither ground nor a hole, and nobody knows what is there. */
  readonly areas: readonly Area[]
  /** What has more nodes than are here: the classes of those that are held back, and the parts that they have, such as a body. For a part, {@link ofClass} says of what class too. */
  readonly classes: ReadonlySet<string>
  /** Each value of a cell that names geometry that is not here, with the last one of that cell that had all of it. */
  readonly values: ReadonlyMap<unknown, unknown>
}
/** A part that nodes of one class have. What a mode declares is of the node that has the mode, and that one is here when only the mode is held back. */
export const ofClass = (part: string, type: string) => `${part} of ${type}`
/** What every tree lacks that is no page of a room, and most of the time a page too. */
export const nothing: Lacks = Object.freeze({ areas: Object.freeze([]), classes: new Set<string>(), values: new Map() })

/** Everything from one corner to the other. One of ground has no end above or below. */
export interface Area {
  readonly min: Vec3
  readonly max: Vec3
}

/** The same as the one before, when a page lacks nothing else now. */
export function lacking(before: Lacks, now: Lacks): Lacks {
  const { areas, classes, values } = now
  if (areas.length + classes.size + values.size === 0) return nothing
  const same = before.areas.length === areas.length && before.classes.size === classes.size && before.values.size === values.size &&
    [...values].every(([value, last]) => before.values.has(value) && before.values.get(value) === last) &&
    [...classes].every(name => before.classes.has(name)) &&
    areas.every((area, i) => numbersOf(area).every((one, at) => one === numbersOf(before.areas[i]!)[at]))
  return same ? before : Object.freeze(now)
}

/** The box around all that reaches so far from a place, however that is turned. */
export const areaAround = ({ x, y, z }: Vec3, reach: number): Area =>
  ({ min: { x: x - reach, y: y - reach, z: z - reach }, max: { x: x + reach, y: y + reach, z: z + reach } })

/** A box as the numbers of a packet. The heights are left out where it has no end. */
export const numbersOf = ({ min, max }: Area): readonly number[] =>
  min.y === -Infinity ? [min.x, min.z, max.x, max.z] : [min.x, min.y, min.z, max.x, max.y, max.z]
export function areaOf(numbers: readonly number[]): Area | undefined {
  if (numbers.length === 4) {
    const [left, near, right, far] = numbers as [number, number, number, number]
    return Object.freeze({ min: { x: left, y: -Infinity, z: near }, max: { x: right, y: Infinity, z: far } })
  }
  if (numbers.length !== 6) return undefined
  const [left, low, near, right, high, far] = numbers as [number, number, number, number, number, number]
  return Object.freeze({ min: { x: left, y: low, z: near }, max: { x: right, y: high, z: far } })
}
