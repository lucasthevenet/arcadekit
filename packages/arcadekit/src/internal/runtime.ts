export function capacity(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Capacity must be a positive integer")
  return n
}
