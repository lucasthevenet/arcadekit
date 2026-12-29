/**
 * The arithmetic of `moveTowards`, `clampLength` and `accelerate`, once for numbers and vectors. A `Vec2` has a `z` of 0.
 *
 * All of it is + - * / and a square root, so every JavaScript engine gives the same bits.
 */
import { finite, magnitude, unit } from "./internal.js"
import type { Handling } from "./Scalar.js"

/**
 * Whether a step of `by` gets there. Twelve steps of a twelfth can end just short of 1, and then it would take a tick more.
 * In ten seconds at 240 ticks per second that adds up to 1.6e-10 of a step.
 */
const reaches = (by: number, left: number) => left <= by * (1 + 1e-9)

function amount(by: number, what: string) {
  if (!(by >= 0)) throw new RangeError(`${what} is 0 or more`)
  return by
}

/** What part of the way to a target `far` away a step of `by` goes. 1 is there. */
export const part = (far: number, by: number) => reaches(amount(by, "A step"), far) ? 1 : by / far

/** What to multiply a vector with so that it is no longer than `max`. 1 when it is short enough. */
export function shorten(x: number, y: number, z: number, max: number) {
  const length = finite(magnitude(x, y, z))
  if (length <= amount(max, "A length")) return 1
  let k = max / length
  // The division and the products round, so it can be a last bit too long. Whoever compares it with `max` would hear so.
  while (magnitude(x * k, y * k, z * k) > max) {
    const less = k * (1 - 2 ** -52)
    // Among the smallest numbers a product does not get smaller.
    k = less < k ? less : 0
  }
  return k
}

/** How much the speed changes in a step. */
interface Changes { readonly gain: number; readonly fall: number; readonly lose: number }

function changes({ speed, accelerate, brake, turn = Math.min(accelerate, brake) }: Handling, dt: number, grip: number): Changes | undefined {
  if (!(speed > 0 && speed < Infinity)) throw new RangeError("The speed of a handling is more than 0. To stand still, steer 0")
  if (!(accelerate >= 0 && brake >= 0 && turn >= 0)) throw new RangeError("A time of a handling is 0 seconds or more")
  if (!(dt >= 0 && dt < Infinity)) throw new RangeError("A step is 0 seconds or more")
  if (!(grip >= 0 && grip < Infinity)) throw new RangeError("A grip is 0 or more")
  // Ice with a grip of 0.1 is a floor on which a tenth of the time goes by.
  const time = dt * grip, change = (whole: number) => whole === Infinity ? 0 : whole === 0 ? Infinity : speed * time / whole
  return time === 0 ? undefined : { gain: change(accelerate), fall: change(brake), lose: change(turn) }
}

/**
 * One step, seen along the way that it steers. `along` is the speed on that way, and less than 0 against it. `across` is the
 * speed to the side, 0 or more. `wanted` is the speed that it steers for.
 */
function step(along: number, across: number, wanted: number, { gain, fall, lose }: Changes): readonly [along: number, across: number] {
  const side = reaches(lose, across) ? 0 : across - lose
  if (along > wanted) return [reaches(fall, along - wanted) ? wanted : along - fall, side]
  let left = 1
  if (along < 0) {
    if (!reaches(lose, -along)) return [along + lose, side]
    // It stands still in the middle of the step, and speeds up for what is left of it.
    left = Math.max(0, 1 + along / lose)
    if (side > 0) across = Math.max(side, across - lose * (1 - left))
    along = 0
  }
  const more = left > 0 ? gain * left : 0, next = reaches(more, wanted - along) ? wanted : along + more
  if (side === 0) return [next, 0]
  // The new way builds up before the old one is gone. Both together must not be faster than what it steers for, or than it
  // was. After a dash it slows down first, so that is the slowest it was in this step: where the line of its velocity comes
  // nearest to 0.
  const less = lose * left, all = magnitude(more, less)
  const at = all === 0 || all === Infinity ? 0 : share((less / all * across - more / all * along) / all)
  const most = Math.max(wanted, magnitude(along + (at === 0 ? 0 : at * more), across - at * less))
  return [Math.min(next, Math.max(along, Math.sqrt(Math.max(0, most - side)) * Math.sqrt(most + side))), side]
}
const share = (n: number) => Math.min(1, Math.max(0, n))

/** `Scalar.accelerate`. */
export function line(velocity: number, steer: number, how: Handling, dt: number, grip: number) {
  const by = changes(how, dt, grip), v = finite(velocity), wanted = Math.min(1, Math.abs(finite(steer))) * how.speed
  if (!by) return v
  // When it steers nowhere, it slows down along the way that it goes.
  const sign = Math.sign(steer) || Math.sign(v) || 1
  return finite(step(v * sign, 0, wanted, by)[0] * sign)
}

/** `accelerate` of a vector, or nothing when the velocity stays as it is. */
export function space(
  x: number, y: number, z: number, a: number, b: number, c: number, how: Handling, dt: number, grip: number
): readonly [number, number, number] | undefined {
  const by = changes(how, dt, grip), speed = finite(magnitude(x, y, z)), length = finite(magnitude(a, b, c))
  // When it steers nowhere, it slows down along the way that it goes, and nothing goes across.
  const way = by && (unit(a, b, c) ?? unit(x, y, z))
  if (!way) return undefined
  const [i, j, k] = way, wanted = Math.min(1, length) * how.speed
  const along = length === 0 ? speed : x * i + y * j + z * k
  const p = x - i * along, q = y - j * along, r = z - k * along, across = length === 0 ? 0 : magnitude(p, q, r)
  const [next, side] = step(along, across, wanted, by)
  // On what it steers for it has the same bits whatever way it came, so from then on nothing changes.
  if (next === wanted && side === 0) return [i * wanted, j * wanted, k * wanted]
  // What changed is added, so a part that nothing changes keeps its bits.
  const more = next - along, keep = across === 0 ? 0 : side / across - 1
  return [x + i * more + p * keep, y + j * more + q * keep, z + k * more + r * keep]
}
