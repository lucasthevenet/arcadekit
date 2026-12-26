import { Draw3D, RenderGraph, Three } from "@arcadekit/three"
import { Effect, Option } from "effect"
import { Color } from "three"
import { Node, Node3D } from "arcadekit"
import { Hillside } from "./lighting.ts"

// Compare distances in world units, even when the projection or clip planes change.
export const outline = (options: { ink: Three.Vec3; threshold: number }) =>
  ({ color, depth }: RenderGraph.Panel) => RenderGraph.shader({
    uniforms: {
      picture: color, depthMap: depth, ink: options.ink, threshold: options.threshold,
      inverseProjection: ({ camera }) => camera.projectionMatrixInverse
    },
    fragment: `float distanceAt(vec2 uv) {
      float z = texture2D(depthMap, uv).r;
      vec4 p = inverseProjection * vec4(uv * 2. - 1., z * 2. - 1., 1.);
      return -p.z / p.w;
    }
    vec4 shade(vec2 uv) {
      vec4 c = texture2D(picture, uv);
      vec2 px = 1. / resolution;
      float farthest = max(
        max(distanceAt(uv + vec2(px.x, 0.)), distanceAt(uv - vec2(px.x, 0.))),
        max(distanceAt(uv + vec2(0., px.y)), distanceAt(uv - vec2(0., px.y)))
      );
      float edge = step(threshold, farthest - distanceAt(uv));
      return vec4(mix(c.rgb, ink * c.a, edge), c.a);
    }`
  })

// Both passes read the same picture. Only the halo runs at quarter resolution.
export function bloom<S extends RenderGraph.Scope>(picture: RenderGraph.Color<S>) {
  const halo = RenderGraph.shader({
    scale: .25, uniforms: { sourceMap: picture },
    fragment: `vec4 shade(vec2 uv) {
      vec3 light = vec3(0.);
      for(int i=-2;i<=2;i++) for(int j=-2;j<=2;j++){
        vec3 c = texture2D(sourceMap, uv + vec2(float(i), float(j))*1.3/resolution).rgb;
        light += max(c-0.55,vec3(0.));
      }
      return vec4(light/25.,1.);
    }`
  })
  return RenderGraph.shader({
    uniforms: { picture, halo },
    fragment: `vec4 shade(vec2 uv) {
      vec4 pixel = texture2D(picture, uv);
      vec3 c = pixel.rgb + 0.72 * texture2D(halo, uv).rgb;
      return vec4(c * (1.1 - 0.7 * dot(uv-0.5,uv-0.5)), pixel.a);
    }`
  })
}

const world = RenderGraph.panel()
export const glow = world.pipe(outline({ ink: [0.05, 0.05, 0.2], threshold: 0.5 }), bloom)

export const detail = (distance: number) => Three.lod(distance, [[0, "Full"], [10, "Low"]] as const)
function hill(h: Three.Painting, angle: number, night: boolean, distance: number): Three.Node[] {
  const full = detail(distance) === "Full"
  const light = night ? 0xffbb42 : 0x9ad5cc
  const roof = 0xc54e3b
  const box = (key: string, position: Three.Vec3, scale: Three.Vec3, color: number) =>
    h.box(key, { position, scale, lit: true, color, castShadow: true, receiveShadow: true })
  return [
    h.ambientLight("sky", { color: night ? 0x91aeff : 0xfff5dd, intensity: night ? .95 : 1.7 }),
    h.directionalLight("sun", { position: [-3, 5, 2], color: night ? 0x6fa8fd : 0xffe0a6,
      intensity: night ? 1.2 : 3, castShadow: true, shadowBias: -.0006, shadowSize: 512 }),
    h.pointLight("lamp", { color: 0xff963b, position: [0, .9, 1.2], intensity: night ? 5 : 0 }),
    box("soil", [0, -.47, 0], [5.6, .8, 3.7], 0x924d3d),
    box("grass", [0, -.06, 0], [5.8, .24, 3.9], 0x66a576),
    box("tower", [0, 1.17, 0], [1.4, 2.3, 1.35], 0xffebca),
    box("roof", [0, 2.38, 0], [1.64, .34, 1.6], roof),
    box("ridge", [0, 2.65, 0], [1.1, .27, 1.1], roof),
    box("door", [0, .46, .69], [.55, .84, .07], 0x713e43),
    h.box("window", { position: [0, .58, .74], scale: [.31, .31, .04], color: light }),
    h.group("rotor", { position: [0, 2.1, .94], rotation: [0, 0, angle] },
      h.sphere("hub", { scale: .32, color: light }),
      ...Array.from({ length: 4 }, (_, i) => h.group("arm" + i, { rotation: [0, 0, i * Math.PI / 2] },
        box("shaft", [0, .77, 0], [.085, 1.54, .085], 0x633136),
        box("sail", [.155, 1.04, 0], [.26, 1.05, .07], 0xffedd1)))),
    ...[-2.25, -1.42, 1.5, 2.26].map((x, i) => h.group("pine" + i,
      { position: [x, .05, i % 2 ? -.9 : .15], scale: i % 2 ? 1.1 : .78 },
      box("bark", [0, .33, 0], [.18, .7, .18], 0x774138),
      box("leaves", [0, .9, 0], [.78, .88, .78], 0x197666),
      ...(full ? [box("tip", [0, 1.48, 0], [.55, .48, .55], 0x4ea960)] : []))),
    ...(full ? Array.from({ length: 17 }, (_, i) => h.box("flower" + i, {
      position: [Math.sin(i * 8) * 2.48, .13, 1.38 + Math.cos(i * 11) * .36], scale: .12, color: i % 2 ? 0xffdb82 : 0xff8164
    })) : [])
  ]
}

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*({ distance }: { readonly distance: Node.Reading<number> }) {
    yield* Node3D.bind(Effect.map(distance, away => ({ x: away * .36, y: away * .43, z: away * .78 })))
    yield* Draw3D.Camera.add("Camera", { panel: world, fov: 54, lookAt: [0, 1.03, 0] })
  })
}) {}

const black = new Color(0x111834), blue = new Color(0x87c4d9)

/** The page: the hillside, and the island that shows its settings and its mill. */
export class Island extends Node.Service<Island>()("Island", {
  make: Effect.fnUntraced(function*() {
    const hillside = yield* Hillside.add("Hillside")
    const angle = Node.between(Effect.map(hillside.mill.predicted(mill => mill.angle), Option.getOrElse(() => 0)))
    // A renderer asks for its background outside the tree, so the chosen sky is kept here for it.
    let dark = false
    const { layer } = Three.configure({
      graph: glow, shadows: true, preserveDrawingBuffer: true,
      beforeRender(scene) { scene.background = dark ? black : blue }
    })
    yield* Eye.add("Eye", hillside).pipe(Effect.provide(layer))
    yield* Three.paint(Effect.fnUntraced(function*(h) {
      dark = yield* hillside.night
      return hill(h, yield* angle, dark, yield* hillside.distance)
    })).pipe(Effect.provide(layer))
    return hillside
  })
}) {}
