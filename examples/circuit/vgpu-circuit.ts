/**
 * Coral Loop on vgpu. The same scene and course as the other two, with a WGSL background behind the track.
 */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Actions } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Screen } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { Art, GarageLogic, Pad, SprintLogic } from "../assets/assets.ts"

// Prepare once outside the view. A production build can import a precompiled WGSL module.
const coast = prepareShader(`
  @group(0) @binding(0) var<uniform> time: f32;

  @fragment fn fs_main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let uv = pos.xy / vec2f(960, 400);
    let sun = vec2f((uv.x - 0.70) * 2.4, uv.y - 0.35);
    var sky = mix(vec3f(0.13, 0.10, 0.32), vec3f(1.0, 0.45, 0.38), uv.y * 2.2);
    sky += 0.14 * exp(-4.0 * length(sun));
    if (length(sun) < 0.23 && (uv.y < 0.29 || fract(uv.y * 35.0) > 0.22)) {
      sky = vec3f(1.0, 0.94 - uv.y * 0.7, 0.52);
    }
    let x = uv.x * 19.0 + 0.15 * time;
    if (uv.y > 0.38 + 0.04 * sin(x) + 0.027 * sin(3.2 * x)) {
      sky = vec3f(0.29, 0.19, 0.41);
    }
    if (uv.y > 0.44) {
      let line = floor(uv.y * 110.0);
      let wave = sin(0.9 * time + 41.0 * line);
      let glint = abs(sun.x + 0.09 * wave) < 0.16 && wave > 0.05;
      sky = select(vec3f(0.11, 0.47, 0.54) + 0.04 * wave, vec3f(1.0, 0.65, 0.42), glint);
    }
    return vec4f(sky, 1.0);
  }
`)

export const panel = Vgpu.configure({ pixelRatio: 2, scaleMode: "nearest" })
  .scene(SprintLogic)
  .withAssets({ car: Art.car })
  .make({
    size: [480, 200],
    view(h) {
      const { start, finish } = h.props.course
      const x = h.lerp(m => m.x)
      return [
        h.effect("coast", coast, { time: h.tick / 60 }),
        h.rect("road", { x: 0, y: 118, width: 480, height: 82, fill: 0x20233f }),
        h.rect("rail", { x: 0, y: 121, width: 480, height: 3, fill: 0xffbb79 }),
        h.batch("lane", null, 16, (out, i) => {
          out.x = i * 30
          out.y = 174
          out.width = 16
          out.height = 2
          out.tint = 0x747c98
        }),
        h.batch("finish", null, 8, (out, i) => {
          out.x = finish + 7 * (i % 2)
          out.y = 124 + 7 * i
          out.width = out.height = 7
          out.tint = 0xfffae1
        }),
        h.sprite("car", h.assets.car, { x, y: 134, width: 48, height: 32 }),
        h.rect("progress", { x: 0, y: 196, width: 480 * (x - start) / (finish - start), height: 4, fill: 0x68ebe2 })
      ]
    }
  })


/** The page around the track, and the root that selects the sprint once the garage has its course. */
export const sprint = Screen.scene(SprintLogic).make({
  view: h => h.div(h.viewport(panel, { label: "Coral Loop on vgpu. Press Space to send the car back to the start." }))
})

export const screen = Screen.scene(GarageLogic).make({
  view: h => h.main(h.children.sprint(sprint))
})

const bindings = Layer.provide(Actions.layerBindings({ key: "vgpu-circuit" }), KeyValueStore.layerMemory)

export const play = (element: HTMLElement) =>
  Screen.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(bindings), Effect.provide(Asset.layer()))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
