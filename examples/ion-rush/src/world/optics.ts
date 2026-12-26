import { RenderGraph } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import { Context } from "effect"
import type { Scene } from "three"
import { projectedSun, sunlight } from "./lighting.ts"
import scattering from "./scattering.glsl?raw"
import reflections from "./reflections.glsl?raw"
import composite from "./composite.glsl?raw"

// One scene render feeds both effects. Keep depth and intermediate textures
// on the GPU and let the adapter resize and release them with the race panel.
export function optics(hdr: boolean) {
  const quality = Quality.adaptive({ scales: [0.5, 0.7, 1], window: 24, budgetMs: 24 })
  const sun = sunlight()
  let boost = 0
  let enclosure = 0
  const panel = RenderGraph.panel({ hdr })
  const bounce = RenderGraph.shader({
    scale: 0.5,
    uniforms: {
      picture: panel.color,
      depthMap: panel.depth,
      lens: ({ camera }) => camera.projectionMatrix,
      quality: quality.resolution
    },
    fragment: reflections
  })

  // Extract bright light before blurring so a thin strip can light its surround.
  const highlights = RenderGraph.shader({
    scale: 0.25,
    uniforms: { picture: panel.color },
    fragment: /* glsl */ `
      vec3 bright(vec2 uv) {
        vec4 sampleColor = texture2D(picture, uv);
        vec3 c = sampleColor.rgb * smoothstep(0.35, 0.8, sampleColor.a);
        return min(c, vec3(2.5)) * smoothstep(0.72, 1.05, max(c.r, max(c.g, c.b)));
      }
      vec4 shade(vec2 uv) {
        vec2 d = 0.25 / resolution;
        return vec4(0.25 * (bright(uv+d) + bright(uv-d) + bright(uv+vec2(d.x,-d.y))
                          + bright(uv+vec2(-d.x,d.y))), 1.0);
      }`
  })
  const glare = RenderGraph.shader({
    scale: 0.25,
    uniforms: {
      highlights,
      depthMap: panel.depth,
      sun: ({ camera }) => projectedSun(camera),
      lens: ({ camera }) => camera.projectionMatrix
    },
    fragment: scattering
  })
  const graph = RenderGraph.shader({
    uniforms: { picture: panel.color, bounce, glare, boost: () => boost },
    fragment: composite
  })
  // The camera supplies these two readings when its panel is drawn. The
  // native Three callbacks consume them after the node tree has been painted.
  function expose(power: number, inside: number) {
    boost = power
    enclosure = inside
    return panel
  }
  function beforeRender(scene: Scene) {
    scene.environmentIntensity = 0.88 - 0.6 * enclosure
    sun.aim(scene)
  }
  return { hdr, quality, sun, graph, expose, beforeRender }
}

export class Lens extends Context.Service<Lens, ReturnType<typeof optics>>()("ion-rush/Lens") {}
