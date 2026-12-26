import type { Theme } from "../../themes.ts"
import { paints, plants } from "./plants.ts"
import soil from "./soil.wgsl?raw"

/** Old trees as thick as a car is long, ferns at their feet, and needles over everything. */
export const forest: Theme = {
  soil,
  paints,
  dust: [0.15, 0.1, 0.06],
  country: { corner: [-4096, -4700], side: 8192 },
  plants,
  grass: null,
  roadside: { rail: () => false, poles: null, fence: () => false, reflectors: true },
  sea: null
}
