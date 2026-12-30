/**
 * Nodes that draw themselves in space: boxes, meshes, glTF models, particles, lights, fog and a camera. Add them to a node
 * of a page, most often to one that follows a node of a game, and put them on the page with `Browser.surface`.
 * `Three.layer` draws them. What `Draw2D` draws lies over them, on a canvas of its own from a renderer such as
 * `Canvas.layer`.
 *
 * Each of them is one object of Three.js for as long as its node lives, so a rollback of the game does not make it again.
 *
 * Every shape is drawn relative to the node that adds it, which is where `Node3D.place` or the game puts it. A game that
 * is flat has no such place in space. `Node3D.bind` puts a node where its data says.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D, Session } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 * import { Draw3D, Three } from "@arcadekit/three"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.gen(function*() {
 *     const at = yield* Node3D.place({ x: 0, y: 0, z: 0 })
 *     yield* Node.process(Effect.flatMap(Node.delta, dt => at.update(pose => ({ ...pose, x: pose.x + 0.6 * dt }))))
 *   })
 * }) {}
 *
 * class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
 *   make: (_: Node.Observed<typeof Buoy>) => Draw3D.Sphere.add("Float", { scale: 0.5, color: 0xeb796f, lit: true })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Session.add("Match", Node.simulation(Buoy))
 *     yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 2, 3], intensity: 3 })
 *     yield* Node.follow(Buoy, BuoyView, { in: match })
 *     yield* Eye.add("Eye")
 *   })
 * }) {}
 * class Eye extends Node.Service<Eye>()("Eye", {
 *   make: Effect.gen(function*() {
 *     yield* Node3D.place({ x: 0, y: 2, z: 6 })
 *     yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Browser.surface(Page, { size: "fill" }), document.body).pipe(
 *   Effect.provide(Three.layer), Effect.scoped
 * )
 * ```
 */
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as T from "three"
import { Node, type Node3D } from "arcadekit"
import { Renderer } from "arcadekit/browser"
import { type Bounds3, Quat } from "arcadekit/math"
import { Particles3D } from "arcadekit/particles"
import { lamp, meshed, modelled, solid, sun } from "./extents.js"
import type * as Three from "./Three.js"

/** What draws the nodes of this module. The program provides it, as `Three.layer`. */
export class Renderer3D extends Context.Service<Renderer3D, Renderer.Drawer<Three.Node, Node3D.Pose> & {
  readonly draw: Three.Draw
}>()("@arcadekit/three/Draw3D/Renderer3D") {}

const nodes = Renderer.nodes(Renderer3D)

/** Geometry that may still be loading. Nothing is drawn before it is there. */
interface Meshed {
  readonly geometry: T.BufferGeometry | undefined
  readonly material: T.Material | T.Material[] | undefined
}
export interface MeshProps extends Three.Transform, Meshed {}
export interface InstancesProps extends Three.Transform, Meshed {
  readonly count: number
  /** Write one transformation per instance, before each displayed frame. The matrix is reused and reset to identity. */
  readonly write: (matrix: T.Matrix4, index: number) => void
}
/** A model in its own pose, or in that of its `clips`. */
export interface ModelProps extends Three.ModelProps {
  /** What `Node.load(Three.gltf(url))` gives. It is drawn once that is there. */
  readonly model: Three.Model | undefined
  readonly joints?: never
}
/** A model with its joints where the page puts them. */
export interface JointsProps extends Omit<Three.ModelProps, "clips"> {
  /** What `Three.joints` gives for a model, with its clips. It is drawn once that is there. */
  readonly joints: Three.Joints | undefined
  readonly model?: never
  readonly clips?: never
}

/** A box that is 1 wide, high and deep. `scale` gives it another size. */
export class Box extends Node.Service<Box>()("Box", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.box(key, props), solid)
}) {}
/** A sphere with a diameter of 1. */
export class Sphere extends Node.Service<Sphere>()("Sphere", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.sphere(key, props), solid)
}) {}
/** A square with sides of 1 that faces along z. */
export class Plane extends Node.Service<Plane>()("Plane", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.plane(key, props), solid)
}) {}
/** A geometry and a material of your own. Whoever made them disposes of them, so nodes can share them. */
export class Mesh extends Node.Service<Mesh>()("Mesh", {
  make: nodes.shape<MeshProps>(({ draw }, key, { geometry, material, ...props }) =>
    geometry && material ? draw.mesh(key, geometry, material, props) : null, meshed)
}) {}
/** Many copies of one mesh, for a crowd that is no node each. */
export class Instances extends Node.Service<Instances>()("Instances", {
  make: nodes.shape<InstancesProps>(({ draw }, key, { geometry, material, count, write, ...props }) =>
    geometry && material ? draw.instances(key, geometry, material, count, write, props) : null)
}) {}
/** A glTF model, in the pose that its `clips` or its `joints` give it. */
export class Model extends Node.Service<Model>()("Model", {
  make: nodes.shape<ModelProps | JointsProps>(({ draw }, key, all) => {
    if (all.joints) {
      const { joints, model: _, ...props } = all
      return draw.model(key, joints, props)
    }
    const { model, joints: _, ...props } = all
    return model ? draw.model(key, model, props) : null
  }, modelled)
}) {}

export interface ParticlesProps extends Omit<Particles3D.Config, "rate"> {
  /** Mean births per tick. Bind it to let smoke come only while something burns. It is 0 unless this says otherwise. */
  readonly rate?: Renderer.Bound<number>
  /**
   * What each of them shows, in place of a plain square, such as what `Node.load(Three.texture("/smoke.png"))` gives.
   * Without a value it is still loading, and none is drawn.
   */
  readonly map?: Renderer.Bound<T.Texture | undefined>
  /** `"add"` makes what is behind them brighter, for sparks and flames. */
  readonly blend?: Renderer.Bound<"normal" | "add">
  /** Whether they are drawn. They go on moving either way. */
  readonly visible?: Renderer.Bound<boolean>
}
/**
 * Sparks, smoke and other small things that face the camera, without a node each. They are born where this node is and
 * then stay behind in the picture, whatever carries the node. `rate` lets them flow, and `burst` emits many at once. They
 * take one step on each tick and are drawn on their way between two.
 *
 * They end with the node. Give `drain` to `Node.ending`, and the node stays until the last of them is gone.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Draw3D } from "@arcadekit/three"
 *
 * class Craft extends Node.Service<Craft>()("Craft", {
 *   make: Effect.gen(function*() {
 *     const place = yield* Node3D.place({ x: 0, y: 1, z: 0 }), speed = yield* Node.state(12)
 *     yield* Node.process(Effect.gen(function*() {
 *       const step = (yield* speed.get) * (yield* Node.delta)
 *       yield* place.update(at => ({ ...at, z: at.z - step }))
 *     }))
 *     return { speed: speed.get }
 *   })
 * }) {}
 *
 * export class CraftView extends Node.Service<CraftView>()("CraftView", {
 *   make: Effect.fn(function*(craft: Node.Observed<typeof Craft>) {
 *     yield* Draw3D.Box.add("Hull", { scale: [1, 0.4, 2], lit: true })
 *     const flame = yield* Draw3D.Particles.add("Flame", {
 *       capacity: 400, rate: Effect.map(craft.speed, speed => speed / 3), lifetime: [10, 25], speed: [0.02, 0.06],
 *       direction: { x: 0, y: 0, z: 1 }, spread: 0.6, size: [0.3, 0], colors: [0xffb23c, 0xff5533], blend: "add"
 *     })
 *     yield* Node.ending(flame.drain)
 *   })
 * }) {}
 * ```
 */
export class Particles extends Node.Service<Particles>()("Particles", {
  make: nodes.particles<ParticlesProps>()(
    Particles3D.make, ({ x, y, z, rotation = Quat.identity }: Node3D.At): Node3D.Pose => ({ x, y, z, rotation }),
    ({ draw }, key, emitter, props) => {
      const { map, blend = "normal", visible = true, alpha } = props
      return "map" in props && map === undefined ? null
        : draw.billboards(key, visible ? emitter.count : 0, (out, index) => emitter.write(out, index, alpha), { blend, ...(map && { map }) })
    }
  )
}) {}

/** Light from everywhere. It throws no shadow. */
export class AmbientLight extends Node.Service<AmbientLight>()("AmbientLight", {
  make: nodes.shape<Three.AmbientLight>(({ draw }, key, props) => draw.ambientLight(key, props))
}) {}
/**
 * Light like that of the sun. It comes `from` the same direction everywhere, so it does not matter for the light where its
 * node is. Its shadows are around the node, at least as far as the `reach` of its `shadow`. In a world larger than that, add it to a
 * node that goes where the player looks.
 *
 * What throws a shadow has `castShadow`, and what it falls on has `receiveShadow` and is `lit`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Draw3D } from "@arcadekit/three"
 *
 * export class Daylight extends Node.Service<Daylight>()("Daylight", {
 *   make: Effect.fn(function*({ around }: { readonly around: Node.Reading<Node3D.At> }) {
 *     yield* Node3D.bind(around)
 *     yield* Draw3D.DirectionalLight.add("Sun", { from: [1, 3, 2], intensity: 3, shadow: { reach: 30 } })
 *   })
 * }) {}
 * ```
 */
export class DirectionalLight extends Node.Service<DirectionalLight>()("DirectionalLight", {
  make: nodes.shape<Three.DirectionalLight>(({ draw }, key, props) => draw.directionalLight(key, props), sun)
}) {}
/** Light from one point into all directions, as far as its `reach`. It needs one to throw a shadow. */
export class PointLight extends Node.Service<PointLight>()("PointLight", {
  make: nodes.shape<Three.PointLight>(({ draw }, key, props) => draw.pointLight(key, props), lamp)
}) {}
/**
 * Light in a cone, such as that of a torch or of a lamp on a ceiling. It shines along -z of its node, as a camera looks, or
 * at a point of the world with `lookAt`.
 */
export class SpotLight extends Node.Service<SpotLight>()("SpotLight", {
  make: nodes.shape<Three.SpotLight>(({ draw }, key, props) => draw.spotLight(key, props), lamp)
}) {}
/**
 * Fog in the whole picture, wherever its node is. It has a `density`, or goes from `near` to `far`. The first one of a
 * picture is used, and the next one when that is gone. A {@link layer} has its own, or none.
 */
export class Fog extends Node.Service<Fog>()("Fog", {
  make: nodes.shape<Three.Fog>(({ draw }, key, props) => draw.fog(key, props))
}) {}

/** How a camera sees. Where it is and which way it looks is up to the node that adds it. */
export interface CameraProps extends Renderer.Look3D, Pick<Three.Camera, "panel"> {}

const camera = nodes.camera(Renderer.optics3D)
/**
 * Looks from where the node is that adds it, so one in the node of a car goes with the car. A surface and a {@link layer}
 * are each seen through one camera, the current one. That is the first in the tree, until another one says `makeCurrent`.
 *
 * It takes one step on each tick, after everything else has moved, and is drawn on its way between two.
 *
 * In a handler it answers for the picture that was drawn last, which is what the player saw. In a prop or a paint it
 * answers for the one that is being drawn.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Input, Node, Node3D, Seat } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 * import { Vec3 } from "arcadekit/math"
 * import { Draw3D } from "@arcadekit/three"
 *
 * const Pad = Input.actions("Lookout", { Tap: Input.button() })
 *
 * export class Lookout extends Node.Service<Lookout>()("Lookout", {
 *   make: Effect.gen(function*() {
 *     const goal = yield* Node.state(Vec3.zero)
 *     yield* Node3D.place({ x: 0, y: 6, z: 12 })
 *     const camera = yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0], fov: 45 })
 *     yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fn(function*() {
 *       const at = yield* Browser.pointer
 *       if (!at) return
 *       const { origin, direction } = yield* camera.ray(at)
 *       // Where it meets the ground, which is at y = 0.
 *       const far = -origin.y / direction.y
 *       if (far > 0) yield* goal.set(Vec3.add(origin, Vec3.scale(direction, far)))
 *     }))
 *     return { goal: goal.get }
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export class Camera extends Node.Service<Camera>()("Camera", {
  make: (props: Renderer.Props<CameraProps>) => camera(props)
}) {}

/**
 * Make what this node and those below it draw a picture of its own, over everything outside of it, such as the weapon in
 * the hand or a small map. It has a camera, lights and depth of its own, so nothing outside covers it. Its node is at the
 * origin of that picture, whatever carries it.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const layer = nodes.layer

/**
 * Say in which box this node and all below it are drawn, with the shadows they throw left out, as it is seen from the node.
 * While no camera shows any of that, none of them is asked what it draws, whatever they are and wherever they move in it.
 *
 * Without it that is decided for each node that moves, from the sizes of its shapes, meshes and models. What
 * {@link paint} draws, {@link Instances}, lights and a model with `joints` have no size to go by, so a node with one of
 * those is asked in each frame until it has bounds.
 *
 * Give `"everywhere"` to what has to be drawn wherever it is, such as what a mirror shows that you draw yourself.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Bounds3, Vec3 } from "arcadekit/math"
 * import { Draw3D, Three } from "@arcadekit/three"
 *
 * export class GuardView extends Node.Service<GuardView>()("GuardView", {
 *   make: Effect.gen(function*() {
 *     yield* Draw3D.bounds(Bounds3.make(Vec3.make(-1, 0, -1), Vec3.make(1, 2.2, 1)))
 *     const model = yield* Node.load(Three.gltf("/guard.glb"))
 *     yield* Draw3D.Model.add("Body", { joints: Effect.map(model, model => model && Three.joints(model)) })
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const bounds: (box: Bounds3.Bounds3 | "everywhere") => Effect.Effect<void, never, Node.Making | Node.OnPage | Renderer3D> = nodes.bounds

/**
 * Know whether the picture that this node is in shows some of a box, as it is seen from the node. `now` is true or false,
 * and `entered` and `left` are heard at the first tick after a frame that changed it. It is false before the first frame.
 * What stands in front of the box is not taken into account, and a shadow does not count.
 *
 * It belongs to the page, so it is for what a player sees. A game cannot ask, because each player looks at something else.
 * There, use `Node.active` with `Spatial3D.within`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Bounds3, Vec3 } from "arcadekit/math"
 * import { Draw3D } from "@arcadekit/three"
 *
 * export class FountainView extends Node.Service<FountainView>()("FountainView", {
 *   make: Effect.gen(function*() {
 *     const screen = yield* Draw3D.onScreen(Bounds3.make(Vec3.make(-2, 0, -2), Vec3.make(2, 5, 2)))
 *     // The water stands still while nobody sees it.
 *     yield* Node.active(screen.now)
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const onScreen: (box: Bounds3.Bounds3) => Effect.Effect<Renderer.OnScreen, never, Node.Making | Node.OnPage | Renderer3D> = nodes.onScreen

/**
 * Draw this node and all below it only while it is this far from the camera: at `from` or more, and closer than `to`. Without
 * one of them there is no limit on that side. Give a detailed model and a simple one ranges that meet, and only one of them
 * is there at any distance.
 *
 * What is not drawn stays loaded, so going back and forth does not make it again. Without a camera all is drawn.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Draw3D, Three } from "@arcadekit/three"
 *
 * export class TreeView extends Node.Service<TreeView>()("TreeView", {
 *   make: Effect.gen(function*() {
 *     const near = yield* Node.load(Three.gltf("/tree.glb")), far = yield* Node.load(Three.gltf("/tree-far.glb"))
 *     yield* Node.box("Near", Draw3D.range({ to: 40 }), Draw3D.Model.add("Tree", { model: near }))
 *     yield* Node.box("Far", Draw3D.range({ from: 40, to: 400 }), Draw3D.Model.add("Tree", { model: far }))
 *   })
 * }) {}
 * ```
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const range: (range: { readonly from?: number; readonly to?: number }) => Effect.Effect<void, never, Node.Making | Node.OnPage | Renderer3D> = nodes.range
