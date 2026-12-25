import { dice, level, samples, Stereo, trim } from "./dsp.mjs"
import { place } from "./room.mjs"
import { bed, insects, rain, shore, thunder, wind } from "./weather.mjs"

const seconds = 16
/** Beds loop without a seam, because everything in them wraps around. */
const loops = [
  [
    "wind",
    8,
    () => {
      const random = dice("wind")
      return bed(shore(wind(random, seconds, {}), random, seconds, { perSecond: 0.7, gain: 0.35 }), -31)
    }
  ],
  [
    "night",
    7,
    () => {
      const random = dice("night")
      const calls = place(insects(new Stereo(samples(seconds), true), random, seconds), { lake: 0.6 })
      const air = bed(wind(random, seconds, { low: 130, high: 330, howl: 0.08 }), -34)
      return bed(shore(air.layer(calls, 0, 0.13), random, seconds, { perSecond: 0.5, gain: 0.05 }), -32)
    }
  ],
  [
    "rain",
    8,
    () => {
      const random = dice("rain")
      return bed(
        rain(random, seconds, {}).layer(bed(wind(random, seconds, { low: 200, high: 900, howl: 0.35 }), -30), 0, 0.6),
        -27
      )
    }
  ]
].map(([name, quality, render]) => ({ name, quality, render }))

const far = [1400, 1900, 1100].map((away, i) => ({
  name: `thunder-far-${i + 1}`,
  quality: 7,
  render: () => {
    const sound = place(thunder(dice(`far:${i}`), { away, seconds: 6.5, width: 1.3 }), { lake: 0.5 })
    return trim(level(sound, -19), 0.001, 0.8)
  }
}))

export const ambience = [...loops, ...far]
