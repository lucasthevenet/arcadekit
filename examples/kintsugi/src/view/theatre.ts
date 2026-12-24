import { Scene } from "arcadekit"
import { Schema } from "effect"
import { Duel } from "../fight/duel.ts"

/**
 * The picture, as a scene of its own. A view's WebGPU device lives as long as its scene is mounted, and every match is
 * a new session with new scenes. Drawing from here keeps the device, the baked sculptures and the compiled pipelines
 * from one match to the next. It watches whichever duel is running.
 */
export const Theatre = Scene.local({
  name: "Theatre",
  props: Schema.Struct({
    screen: Schema.Literals(["title", "setup", "duel", "pause", "photo", "results"]),
    boxes: Schema.Boolean, shake: Schema.Boolean, flashes: Schema.Boolean
  })
})
export const TheatreLogic = Theatre.logic({ uses: [Scene.optional(Duel)] })
