import { finite } from "./internal.js"

// floor((π / 2) * 2^1152). Even for the largest finite angle, 128 bits of precision remain.
// Derived from π / 2 = 8 atan(1/5) - 2 atan(1/239) using the alternating series.
const quarter = 0x1921fb54442d18469898cc51701b839a252049c1114cf98e804177d4c76273644a29410f31c6809bbdf2a33679a748636605614dbe4be286e9fc26adadaa3848bc90b6aecc4bcfd8de89885d34c6fdad617feb96de80d6fdbdc70d7f6b5133f4b5d3e4822f8963fcc9250cca3d9c8b67b8400f97142c77e0b31b4906c38aba734d22c7f51fa499ebf06caba47b9475b2cn

/** Reduce very large positive angles without losing low bits to a floating-point product. */
function large(value: number): [number, number] {
  const scaled = Number.isInteger(value) ? BigInt(value) << 1152n : BigInt(value * 2 ** 32) << 1120n
  const turns = (scaled + quarter / 2n) / quarter
  const reduced = Number((scaled - turns * quarter) >> 640n) * 2 ** -512
  return [Number(turns % 4n), reduced]
}

/** Native transcendental functions can differ by one bit across JS engines. Use the same arithmetic for every tick. */
export function sinCos(angle: number): readonly [number, number] {
  const value = Math.abs(finite(angle))
  if (value === 0) return [0, 1]
  let n: number, x: number
  if (value <= 2 ** 20) {
    n = Math.round(value / (Math.PI / 2))
    // Split π/2 after 31 fractional bits so the first product is exact.
    x = (value - n * 1.5707963267341256) - n * 6.077100506506192e-11
  } else {
    const reduced = large(value)
    n = reduced[0]
    x = reduced[1]
  }
  // Taylor series on [-π/4, π/4], through x^17 and x^18 respectively.
  const z = -x * x
  let s = 1, c = 1
  for (let i = 8; i >= 1; i--) {
    s = 1 + z * s / ((2 * i) * (2 * i + 1))
    c = 1 + z * c / ((2 * i + 1) * (2 * i + 2))
  }
  s *= x
  c = 1 + z * c / 2
  const sign = angle < 0 ? -1 : 1
  switch (n % 4) {
    case 0: return [sign * s, c]
    case 1: return [sign * c, -s]
    case 2: return [-sign * s, -c]
    default: return [-sign * c, s]
  }
}

export const sin = (angle: number) => sinCos(angle)[0]
export const cos = (angle: number) => sinCos(angle)[1]

/** Principal angle of the vector (x, y). The zero vector has angle zero. */
export function atan2(y: number, x: number) {
  const a = Math.abs(finite(x)), b = Math.abs(finite(y))
  if (a === 0 && b === 0) return 0
  // Two half-angle reductions put the argument of the series below 0.2.
  let u = Math.min(a, b) / Math.max(a, b)
  for (let i = 0; i < 2; i++) u /= 1 + Math.sqrt(1 + u * u)
  let result = 0
  for (let k = 25; k >= 1; k -= 2) result = 1 / k - u * u * result
  result *= 4 * u
  if (b > a) result = Math.PI / 2 - result
  if (x < 0) result = Math.PI - result
  return y < 0 ? -result : result
}
