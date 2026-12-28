import { finite } from "./internal.js"

/*
 * The arithmetic of this file is that of `e_exp.c` of fdlibm, which asks to keep this notice:
 *
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 */
const ln2hi = 6.93147180369123816490e-01, ln2lo = 1.90821492927058770002e-10, invln2 = 1.44269504088896338700e+00
const P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05
const P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08

/** The double whose upper half is these 32 bits. A DataView has the same byte order on every machine. */
function from(high: number) {
  const bits = new DataView(new ArrayBuffer(8))
  bits.setUint32(0, high)
  return bits.getFloat64(0)
}
/** 2 to each whole power from -1022 to 1023, which a double holds exactly. To multiply by one loses nothing. */
const powers = Float64Array.from({ length: 2046 }, (_, i) => from((i + 1) << 20))
const pow2 = (k: number) => powers[k + 1022]!
// fdlibm compares the upper half of |x|. These are the same borders as numbers.
const huge = from(0x40862e42), half = from(0x3fd62e43), oneAndHalf = from(0x3ff0a2b2), small = from(0x3e300000)
const tiny = pow2(-1000)

/**
 * e to the power of x, with the same bits in every JavaScript engine. The last bit of `Math.exp` can differ, and a
 * rollback would then disagree with the machine it came from. IEEE 754 fixes what each + - * / of this one gives.
 *
 * @since 1.0.0-alpha.3
 */
export function exp(x: number): number {
  const size = Math.abs(finite(x)), negative = x < 0
  if (size >= huge) {
    if (x > 7.09782712893383973096e+02) throw new RangeError("Expected a finite number")
    if (x < -7.45133219101941108420e+02) return 0
  }
  let hi = 0, lo = 0, k = 0
  if (size >= half) {
    // More than half of ln 2: take out a whole power of 2. The first product is exact, as ln2hi ends in 32 zero bits.
    if (size < oneAndHalf) {
      hi = negative ? x + ln2hi : x - ln2hi
      lo = negative ? -ln2lo : ln2lo
      k = negative ? -1 : 1
    } else {
      k = Math.trunc(invln2 * x + (negative ? -0.5 : 0.5))
      hi = x - k * ln2hi
      lo = k * ln2lo
    }
    x = hi - lo
  } else if (size < small) return 1 + x
  const t = x * x
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))))
  if (k === 0) return 1 - ((x * c) / (c - 2) - x)
  const y = 1 - ((lo - (x * c) / (2 - c)) - hi)
  if (k >= -1021) return k === 1024 ? y * 2 * pow2(1023) : y * pow2(k)
  return y * pow2(k + 1000) * tiny
}
