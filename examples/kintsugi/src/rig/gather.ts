import { add, clamp, mix, mix3, scale, smooth, type Frame, type V3 } from "./math.ts"
import { partIndex, parts } from "./parts.ts"
import { chance } from "./shatter.ts"
import { between, frameAt, parity, spinOf, times, turning } from "./spin.ts"

/** The tick on which each piece finds its place, from the feet up. The mask is last. */
const arrivals: Readonly<Record<string, number>> = {
  footL: 92, footR: 97, shinL: 102, shinR: 106, thighL: 111, thighR: 115, pelvis: 121, skirtB: 124, skirtSideL: 126,
  skirtSideR: 128, skirtF: 130, belly: 132, chest: 138, shoulderL: 142, shoulderR: 144, upperArmL: 146, upperArmR: 148,
  forearmL: 150, forearmR: 152, fistL: 155, fistR: 157, neck: 159, crest: 163, head: 172
}
const flight = 26
export const whole = 172

/** The same piece on the other side of the body, or the piece itself. */
const other = parts.map(({ name }) => partIndex[name.replace(/[LR]$/, side => side === "L" ? "R" : "L")]!)

/**
 * The way back: every piece rises out of the water, goes once around the place where the fighter will stand and flies
 * home. `fallen` is how the pieces lie, `body` how they fit together now, `x` where that is.
 */
export function gather(fallen: readonly Frame[], body: readonly Frame[], x: number, seed: number, t: number): Frame[] {
  return parts.map(({ name }, i) => {
    const home = body[i]!
    // A fighter who comes back facing the other way is a mirror image, in which left and right pieces trade places.
    const same = parity(fallen[i]!) === parity(home)
    const found = fallen[same ? i : other[i]!]!
    const from = same ? found : { ...found, x: scale(found.x, -1) }
    const side = parity(home)
    const r = (n: number) => chance(seed, i * 5 + n)
    const starts = 4 + 26 * r(0)
    const lands = arrivals[name]!
    const risen = smooth(starts, starts + 44, t)
    const start = spinOf(from)
    const axis: V3 = [r(1) - 0.5, r(2) - 0.5, r(3) - 0.5]
    const drift = times(turning(scale(axis, Math.max(0, t - starts) * 0.045)), start)
    const way = Math.atan2(from.at[2], from.at[0] - x) + (t - starts) * 0.034 * smooth(starts, starts + 60, t)
    const wide = mix(0.62, 1.05, r(4))
    const high = 0.3 + 0.85 * home.at[1] + 0.07 * Math.sin(t * 0.06 + i)
    const orbit: V3 = [x + Math.cos(way) * wide, high, Math.sin(way) * wide * 0.75]
    const u = clamp((t - lands + flight) / flight)
    const pull = u ** 2.6
    // A tremble in the water before it lets go.
    const shiver = 0.006 * smooth(0, starts, t) * (1 - risen) * Math.sin(t * 1.9 + i * 2)
    const floating = add(mix3(from.at, orbit, risen), [0, shiver, 0])
    return u >= 1 ? home : frameAt(between(drift, spinOf(home), pull), side, mix3(floating, home.at, pull))
  })
}

/** 0..1, the light of the gold that joins the pieces: a flash for each one that arrives, fading when all are home. */
export function joining(t: number): number {
  let glow = 0
  for (const at of Object.values(arrivals)) if (t > at) glow = Math.max(glow, Math.exp(-(t - at) / 7))
  return 0.02 * smooth(0, 50, t) * (1 - smooth(whole, whole + 24, t)) + 0.045 * glow
}
