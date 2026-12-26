import { clamp, halfWidth, mix, smooth } from "../../../road/road.ts"
import { fbm, noise } from "../../noise.ts"
import type { Theme } from "../../themes.ts"
import { plants } from "./plants.ts"
import { footprints, stacks } from "./seastacks.ts"
import soil from "./soil.wgsl?raw"

/** Dry hills above the sea: straw, cypresses that lean with the wind, and stacks in the surf. */
export const coast: Theme = {
  soil,
  dust: [0.3, 0.235, 0.16],
  country: {
    corner: [-9000, -13600],
    side: 16384,
    // Nobody looks back up the road, and the first crest hides most of what lies behind it.
    coarse: (x, z) => (z > 120 ? 2.4 : x > 557 && z > -1480 ? 2 : 1)
  },
  rocks: ({ ground }) => [stacks(ground)],
  plants,
  grass: {
    perMetre: 780,
    tall: 0.66,
    bunch: 0.72,
    pull: [0.55, 0.62],
    gaps: 0.7,
    // Thicker and longer on the side of the sea, where more water stays in the ground.
    grows({ x, z, out, side, fall }) {
      const left = side < 0
      const patch = noise(x * 0.17 + 7, z * 0.17)
      const lush = smooth(-0.3, 0.28, fbm(x * 0.24, z * 0.24 + 60, 3) + (left ? 0.16 : 0))
      const ragged = out + 0.9 * noise(x * 0.5, z * 0.5 + 9)
      const thick = left ? mix(0.3, 0.85, lush) : mix(0.42, 1, lush)
      const dense = smooth(0.2, 1.7, ragged) * (1 - smooth(0.8, 1.3, fall)) * thick
      const short = mix(0.35, 1, smooth(0.35, 1.7, out + 0.4 * patch)) * mix(0.5, 1, lush)
      const green = smooth(0.1, 0.75, noise(x * 0.06, z * 0.06 + 30) + 0.35 * noise(x * 0.7, z * 0.7))
      return [dense, short * (1 + 0.32 * patch) * (left ? 1.3 : 0.92), green]
    },
    straw: [[0.237, 0.178, 0.111], [0.415, 0.348, 0.243]],
    tip: [0.462, 0.4, 0.3],
    seeds: [0.34, 0.262, 0.177],
    husk: [0.15, 0.1, 0.062],
    foot: [[0.05, 0.034, 0.02], [0.062, 0.062, 0.026]],
    sap: [0.72, 0.86, 0.55],
    through: [0.98, 0.97, 0.88],
    bounced: [1.11, 0.95, 0.74]
  },
  roadside: {
    // Rails stand where a slip on a bend would end in the sea.
    rail: ({ road, profile }, s, side) =>
      side < 0 &&
      profile(s, -halfWidth - 10) < -3.6 &&
      [-10, 0, 10].some(ahead => road.curvature(clamp(s + ahead, 0, road.length)) > 1 / 75),
    poles: 1,
    // Fences run where the land beside the road is level enough to keep cattle on.
    fence({ profile }, s, side) {
      const u = side * (halfWidth + 5)
      return Math.abs(profile(s, u)) < 0.7 && Math.abs(profile(s, u + side * 4)) < 1.3
    },
    reflectors: true
  },
  sea: { window: { west: -1000, north: -2350, columns: 360, rows: 660 }, rocks: footprints }
}
