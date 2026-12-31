/** Where a page lacks something that the room has. Such an area is neither ground nor a hole, and nobody knows what is there. */
import type { Vec3 } from "../../math/Vec3.js"

/** Everything from one corner to the other. One of ground has no end above or below. */
export interface Area {
  readonly min: Vec3
  readonly max: Vec3
}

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
