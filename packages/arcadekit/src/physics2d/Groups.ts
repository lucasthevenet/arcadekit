/** Both colliders must accept the other one's membership bits. */
export function make(membership: number, filter = 0xffff): number {
  if (![membership, filter].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffff)) {
    throw new RangeError("Expected two unsigned 16-bit masks")
  }
  return ((membership << 16) | filter) >>> 0
}

export const all = make(0xffff)
