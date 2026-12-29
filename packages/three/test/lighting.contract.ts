import { RenderGraph, Three } from "@arcadekit/three"
import { bloom, glow, outline } from "./fixtures/lighting/lighting-three.ts"

Three.configure({ shadows: true, graph: glow })
const panel = RenderGraph.panel()
const surface = RenderGraph.surface()
export const local: RenderGraph.Color<"panel"> = panel.color.pipe(bloom)
export const global: RenderGraph.Color<"surface"> = surface.pipe(bloom)
RenderGraph.shader({
  uniforms: {
    depthMap: panel.depth,
    planes: ({ camera, scene, target, renderer, time }) =>
      [camera.near, camera.far, scene.children.length, target.width * renderer.getPixelRatio() + time]
  },
  fragment: ""
})
RenderGraph.shader({
  uniforms: {
    picture: global,
    // @ts-expect-error A composited surface has no single camera.
    clip: ({ camera }) => camera.near
  },
  fragment: ""
})
RenderGraph.panel({ samples: 4, scale: .5, hdr: true })
RenderGraph.surface({ samples: 4 })
// @ts-expect-error A shader fills its whole image, so there is no edge of a shape to smooth.
RenderGraph.shader({ samples: 4, uniforms: { picture: surface }, fragment: "" })
const shared: RenderGraph.SourceOptions = { samples: 4, scale: .5 }
// @ts-expect-error Options that a source shares with a shader do not bring samples along.
RenderGraph.shader({ ...shared, uniforms: { picture: surface }, fragment: "" })
// @ts-expect-error A surface exposes color only.
surface.depth
// @ts-expect-error A shader output has no depth attachment.
glow.depth
// @ts-expect-error A camera binds to a panel, not to a shader output.
export const badCamera: Three.Camera = { panel: glow }
// @ts-expect-error A depth sampler cannot be the final color image.
Three.configure({ graph: panel.depth })
// @ts-expect-error A depth-aware effect needs a camera panel.
surface.pipe(outline({ ink: [0, 0, 0], threshold: 1 }))
// @ts-expect-error A draw-time callback cannot change the graph.
RenderGraph.shader({ uniforms: { picture: surface, late: () => panel.depth }, fragment: "" })
// @ts-expect-error A sampler needs an image reference.
RenderGraph.shader({ uniforms: { picture: "world" }, fragment: "" })
