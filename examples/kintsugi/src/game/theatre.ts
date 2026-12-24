import { Input, Scene } from "arcadekit"
import { Schema } from "effect"
import { Duel } from "../fight/duel.ts"
import { Screen } from "./menu.ts"

/** A photograph starts again whenever the camera moves, so a stick at rest has to read exactly 0. */
const resting = { deadZone: 0.2 }

/** The camera of photo mode: drag, wheel, keys or a stick. */
export const Lens = Input.actions("Lens", {
  Turn: Input.axis([
    Input.keys("KeyA", "KeyD"), Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", resting)
  ]),
  Tilt: Input.axis([
    Input.keys("KeyS", "KeyW"), Input.keys("ArrowUp", "ArrowDown"), Input.padAxis("LeftY", resting)
  ]),
  Dolly: Input.axis([Input.keys("KeyE", "KeyQ"), Input.wheel("y"), Input.padAxis("RightY", resting)]),
  /** Opens the aperture, which blurs what is out of focus. */
  Open: Input.axis([Input.keys("KeyZ", "KeyX"), Input.padAxis("RightX", resting)]),
  Drag: Input.button([Input.press({ surface: true })]),
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })])
})

const Photo = Schema.Struct({
  yaw: Schema.Finite, pitch: Schema.Finite, distance: Schema.Finite, aperture: Schema.Finite,
  /** Whether a drag was going on in the last tick, and where the pointer was. */
  dragged: Schema.Boolean, x: Schema.Finite, y: Schema.Finite
})
const opening = { yaw: 0.35, pitch: -0.03, distance: 3.6, aperture: 0.012, dragged: false, x: 0, y: 0 }

/**
 * The picture, as a scene of its own. A view's WebGPU device lives as long as its scene is mounted, and every match is
 * a new session with new scenes. Drawing from here keeps the device, the baked sculptures and the compiled pipelines
 * from one match to the next. It watches whichever duel is running.
 */
export const Theatre = Scene.local({
  name: "Theatre",
  props: Schema.Struct({
    /** Another match begins another film. */
    match: Schema.String,
    screen: Screen,
    shake: Schema.Boolean, flashes: Schema.Boolean
  }),
  input: Lens,
  model: Photo
})
const within = (low: number, high: number, n: number) => Math.min(high, Math.max(low, n))
export const TheatreLogic = Theatre.logic({
  uses: [Scene.optional(Duel)],
  init: () => opening,
  step($) {
    const { input, model, props } = $
    if (props.screen !== "photo") return model === opening ? $ : $.set(opening)
    // A drag adds up what the pointer moved since the last tick. The first tick of one only marks where it began,
    // because a finger is nowhere until it lands.
    const drag = input.Drag && model.dragged ? 1 : 0
    return $.set({
      yaw: model.yaw + input.Turn * 0.025 - drag * (input.X - model.x) * 1.8,
      pitch: within(-0.35, 1.35, model.pitch + input.Tilt * 0.018 + drag * (input.Y - model.y) * 1.2),
      distance: within(0.9, 9, model.distance * (1 + input.Dolly * 0.03)),
      aperture: within(0, 0.08, model.aperture + input.Open * 0.0006),
      dragged: input.Drag, x: input.X, y: input.Y
    })
  }
})
