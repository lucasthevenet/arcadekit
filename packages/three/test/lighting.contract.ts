import { Effect } from "effect"
import { Node, Node3D } from "arcadekit"
import { Draw3D, RenderGraph, Three } from "@arcadekit/three"
import { bloom, glow, outline } from "./fixtures/lighting/lighting-three.ts"

Three.configure({ shadows: false, graph: glow })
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

// What a game writes, one light after the other.
export class Lit extends Node.Service<Lit>()("Lit", {
  make: Effect.fnUntraced(function*({ player, tense }: { readonly player: Node.Reading<Node3D.At>; readonly tense: Node.Reading<boolean> }) {
    yield* Draw3D.DirectionalLight.add("Board", { from: [-1, 2, 1], intensity: 2, shadow: { reach: 0.34 } })
    yield* Node3D.bind(player)
    yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 3, 2], intensity: 3, shadow: { reach: 40, mapSize: 2048, softness: 0.3 } })
    yield* Draw3D.SpotLight.add("Torch", { reach: 25, angle: 0.4, intensity: 200, shadow: {} })
    yield* Draw3D.SpotLight.add("Lamp", { position: [0, 3, 0], lookAt: [0, 0, 0], reach: 8, intensity: Effect.map(tense, tense => tense ? 0 : 40) })
    yield* Draw3D.PointLight.add("Bulb", { reach: 8, shadow: Effect.map(tense, tense => tense ? undefined : { mapSize: 256 }) })
    // @ts-expect-error A sun has to say how far around its node there are shadows.
    yield* Draw3D.DirectionalLight.add("Endless", { from: [0, 1, 0], shadow: {} })
    const old = { position: [1, 2, 3], intensity: 3 } as const
    // @ts-expect-error Old props do not become a sun that stands straight above, also when they come from elsewhere.
    yield* Draw3D.DirectionalLight.add("Kept", old)
    // @ts-expect-error A sun stands in a direction and not at a place.
    yield* Draw3D.DirectionalLight.add("Placed", { position: [1, 2, 3] })
    // @ts-expect-error A sun has to say where it stands.
    yield* Draw3D.DirectionalLight.add("Nowhere", { intensity: 3 })
    yield* Draw3D.PointLight.add("Flash", { intensity: 3 })
    // @ts-expect-error A lamp has to say how far it shines before it can throw a shadow.
    yield* Draw3D.PointLight.add("Dim", { intensity: 3, shadow: {} })
    // @ts-expect-error Light from everywhere throws no shadow.
    yield* Draw3D.AmbientLight.add("Sky", { shadow: {} })
    // @ts-expect-error A light has `shadow`, and only what stands in its way has `castShadow`.
    yield* Draw3D.SpotLight.add("Old", { reach: 3, castShadow: true })
  })
}) {}
