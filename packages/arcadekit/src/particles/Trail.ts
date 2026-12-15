import type { Vec2 } from "../math/Vec2.js"

/** Advance once per view tick. Omit the point to let the trail expire. */
export function make(options: { readonly capacity: number; readonly lifetime: number; readonly minDistance?: number }) {
  const { capacity, lifetime, minDistance = 0 } = options
  if (![capacity, lifetime].every(n => Number.isSafeInteger(n) && n >= 1) || !Number.isFinite(minDistance) || minDistance < 0) {
    throw new RangeError("Invalid trail configuration")
  }
  const x = new Float64Array(capacity), y = new Float64Array(capacity), born = new Float64Array(capacity)
  let tick = 0, head = 0, count = 0
  function drop() { head = (head + 1) % capacity; count-- }
  function step(point?: Vec2) {
    if (point && (!Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new RangeError("Invalid trail position")
    tick++
    while (count && tick - born[head]! >= lifetime) drop()
    if (!point) return
    const last = (head + count - 1) % capacity
    if (count && Math.hypot(point.x - x[last]!, point.y - y[last]!) < minDistance) return
    if (count === capacity) drop()
    const i = (head + count) % capacity
    x[i] = point.x
    y[i] = point.y
    born[i] = tick
    count++
  }
  function forEach(f: (x: number, y: number, strength: number, index: number) => void) {
    for (let i = 0; i < count; i++) {
      const j = (head + i) % capacity
      f(x[j]!, y[j]!, 1 - (tick - born[j]!) / lifetime, i)
    }
  }
  return { get count() { return count }, step, forEach, reset() { tick = head = count = 0 } }
}
