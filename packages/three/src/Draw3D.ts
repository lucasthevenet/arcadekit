/**
 * Nodes that draw themselves in space: boxes, meshes, glTF models, lights, fog and a camera. Add them to a node of a page, most
 * often to one that follows a node of a game, and put a {@link surface} on the page that shows them. `Three.layer` draws
 * them.
 *
 * Each of them is one object of Three.js for as long as its node lives, so a rollback of the game does not make it again.
 *
 * Every shape is drawn relative to the node that adds it, which is where `Node3D.place` or the game puts it. A game that
 * is flat has no such place in space. `Node3D.bind` puts a view where its data says.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D, Session } from "arcadekit"
 * import { Browser } from "arcadekit/browser"
 * import { Draw3D, Three } from "@arcadekit/three"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: Effect.fnUntraced(function*() {
 *     const at = yield* Node3D.place({ x: 0, y: 0, z: 0 })
 *     yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + 0.01 })))
 *   })
 * }) {}
 *
 * class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
 *   make: (_: Node.Observed<typeof Buoy>) => Draw3D.Sphere.add("Float", { scale: 0.5, color: 0xeb796f, lit: true })
 * }) {}
 *
 * class Page extends Node.Service<Page>()("Page", {
 *   make: Effect.fnUntraced(function*() {
 *     const match = yield* Session.add("Match", Session.local(Node.simulation(Buoy)))
 *     yield* Draw3D.DirectionalLight.add("Sun", { position: [1, 2, 3], intensity: 3 })
 *     yield* Node.follow(Buoy, BuoyView, { in: match })
 *     yield* Eye.add("Eye")
 *   })
 * }) {}
 * class Eye extends Node.Service<Eye>()("Eye", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Node3D.place({ x: 0, y: 2, z: 6 })
 *     yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
 *   })
 * }) {}
 *
 * export const program = Browser.run(Draw3D.surface(Page, { size: "fill" }), document.body).pipe(
 *   Effect.provide(Three.layer), Effect.scoped
 * )
 * ```
 */
import * as Context from "effect/Context"
import type * as T from "three"
import { Node, type Node3D } from "arcadekit"
import { Renderer } from "arcadekit/browser"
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
export interface ModelProps extends Three.ModelProps {
  /** What `Node.load(Three.gltf(url))` gives. It is drawn once that is there. */
  readonly model: Three.Model | undefined
}

/** A box that is 1 wide, high and deep. `scale` gives it another size. */
export class Box extends Node.Service<Box>()("Box", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.box(key, props))
}) {}
/** A sphere with a diameter of 1. */
export class Sphere extends Node.Service<Sphere>()("Sphere", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.sphere(key, props))
}) {}
/** A square with sides of 1 that faces along z. */
export class Plane extends Node.Service<Plane>()("Plane", {
  make: nodes.shape<Three.Shape>(({ draw }, key, props) => draw.plane(key, props))
}) {}
/** A geometry and a material of your own. Whoever made them disposes of them, so nodes can share them. */
export class Mesh extends Node.Service<Mesh>()("Mesh", {
  make: nodes.shape<MeshProps>(({ draw }, key, { geometry, material, ...props }) =>
    geometry && material ? draw.mesh(key, geometry, material, props) : null)
}) {}
/** Many copies of one mesh, for a crowd that is no node each. */
export class Instances extends Node.Service<Instances>()("Instances", {
  make: nodes.shape<InstancesProps>(({ draw }, key, { geometry, material, count, write, ...props }) =>
    geometry && material ? draw.instances(key, geometry, material, count, write, props) : null)
}) {}
/** A glTF model, in the pose that its `clips` give it. */
export class Model extends Node.Service<Model>()("Model", {
  make: nodes.shape<ModelProps>(({ draw }, key, { model, ...props }) => model ? draw.model(key, model, props) : null)
}) {}

/** Light from everywhere. */
export class AmbientLight extends Node.Service<AmbientLight>()("AmbientLight", {
  make: nodes.shape<Three.Light>(({ draw }, key, props) => draw.ambientLight(key, props))
}) {}
/** Light like that of the sun. It shines from its `position` towards the origin of the picture, wherever its node is. */
export class DirectionalLight extends Node.Service<DirectionalLight>()("DirectionalLight", {
  make: nodes.shape<Three.Light>(({ draw }, key, props) => draw.directionalLight(key, props))
}) {}
/** Light from one point into all directions. */
export class PointLight extends Node.Service<PointLight>()("PointLight", {
  make: nodes.shape<Three.Light>(({ draw }, key, props) => draw.pointLight(key, props))
}) {}
/**
 * Fog in the whole picture, wherever its node is. It has a `density`, or goes from `near` to `far`. The first one of a
 * picture is used, and the next one when that is gone. A {@link layer} has its own, or none.
 */
export class Fog extends Node.Service<Fog>()("Fog", {
  make: nodes.shape<Three.Fog>(({ draw }, key, props) => draw.fog(key, props))
}) {}

/** How a camera sees. Where it is and which way it looks is up to the node that adds it. */
export interface CameraProps extends Omit<Three.Camera, keyof Three.Transform> {
  /** Look at this point of the picture. Without it, a camera looks along -z of its node. */
  readonly lookAt?: Three.Vec3
}
/**
 * Looks from where the node is that adds it, so one in the node of a car goes with the car. The first one of a picture is
 * used, and the next one when that is gone.
 */
export class Camera extends Node.Service<Camera>()("Camera", {
  make: nodes.camera<CameraProps>()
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
 * Show everything that a node of a page and the nodes below it draw. The page shows it like any HTML view.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const surface: Renderer.Nodes<Renderer3D, Renderer3D["Service"]>["surface"] = nodes.surface
