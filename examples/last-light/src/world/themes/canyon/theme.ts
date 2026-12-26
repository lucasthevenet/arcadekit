import { constants } from "../../code.ts"
import type { Theme } from "../../themes.ts"
import { plants } from "./plants.ts"
import rock from "./rock.wgsl?raw"
import soil from "./soil.wgsl?raw"
import strata from "./strata.wgsl?raw"
import { dip, walls } from "./walls.ts"

/** A road blasted through red rock: walls of slanting beds, sand on the shoulders, and scrub that lives on little. */
export const canyon: Theme = {
  soil: `${constants({ LIE: dip })}\n${soil}`,
  paints: { rock, strata },
  dust: [0.25, 0.156, 0.102],
  country: { corner: [-4096, -4700], side: 8192 },
  rocks: ({ course, ground }) => [walls(course, ground)],
  plants,
  grass: null,
  roadside: { rail: () => false, poles: null, fence: () => false, reflectors: true },
  sea: null
}
