/**
 * Coral Loop on vgpu. The same game and course as the other two, with a WGSL background behind the track.
 */
import { Effect, Fiber } from "effect"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Input, Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { Art, garageOf, type OnCourse, PadKeys, Sprint, SprintGame } from "../../../packages/arcadekit/test/fixtures/assets/assets.ts"

// Prepare once outside the node. A production build can import a precompiled WGSL module.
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

const Coral = Vgpu.configure({ pixelRatio: 2, scaleMode: "nearest" }).layer

class SprintView extends Node.Service<SprintView>()("SprintView", {
  make: Effect.fnUntraced(function*({ course: { start, finish }, x: at }: Node.Observed<typeof Sprint>) {
    const car = yield* Node.load(Art.car)
    yield* Vgpu.paint(Effect.fnUntraced(function*(h) {
      const x = yield* Node.between(at), picture = yield* car
      return [
        h.effect("coast", coast, { time: (yield* Node.tick) / 60 }),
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
        picture ? h.sprite("car", picture, { x, y: 134, width: 48, height: 32 }) : null,
        h.rect("progress", { x: 0, y: 196, width: 480 * (x - start) / (finish - start), height: 4, fill: 0x68ebe2 })
      ]
    }))
  })
}) {}

class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ course }: OnCourse) {
    const match = yield* Session.add("Match", SprintGame, { props: { course } })
    yield* Node.follow(Sprint, SprintView, { in: match })
    return { match }
  })
}) {}

const track = Browser.surface(Run, { size: [480, 200] })

/** The page around the track, and the root that shows it once the garage has its course. */
const RunView = Browser.node(Run, h =>
  h.div(h.viewport(track, { label: "Coral Loop on vgpu. Press Space to send the car back to the start." })))

export const screen = Browser.node(garageOf(Run), h => h.main(...h.nodes(RunView)))

export const play = (element: HTMLElement) =>
  Browser.run(screen, element).pipe(Effect.provide([Asset.layer(), Coral, Input.layer(PadKeys)]))

export const mount = (element: HTMLElement) => {
  const fiber = Effect.runFork(Effect.scoped(play(element)))
  window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
  return fiber
}
