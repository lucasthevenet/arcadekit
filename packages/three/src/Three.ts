import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as T from "three"
import { clone } from "three/addons/utils/SkeletonUtils.js"
import { type Node as Nodes, Node3D } from "arcadekit"
import { Renderer, Retained, WebGL } from "arcadekit/browser"
import type { Particles3D } from "arcadekit/particles"
import type * as RenderGraph from "./RenderGraph.js"
import { type BillboardProps, billboards } from "./billboards.js"
import * as Passes from "./passes.js"
import { poser, type Clip } from "./clips.js"
import { Renderer3D } from "./Draw3D.js"
import type { Model } from "./gltf.js"

export type { BillboardProps } from "./billboards.js"
export type { Clip } from "./clips.js"
export { gltf, type Model } from "./gltf.js"

export interface Settings extends WebGL.Options {
  /** Final color image for the surface, or for the camera bound to its source panel. */
  readonly graph?: RenderGraph.Color
  readonly shadows?: boolean
  /** Caller-owned environment map for physical materials. */
  readonly environment?: T.Texture
  /**
   * Runs before each frame, after reconciliation: once for what is in no layer, and once for every `h.layer`. The name of
   * the scene is the key of its layer.
   */
  readonly beforeRender?: (scene: T.Scene, camera: T.Camera, renderer: T.WebGLRenderer) => void
}

export type Vec3 = readonly [x: number, y: number, z: number]
export interface Transform {
  readonly position?: Vec3
  readonly rotation?: Vec3
  /** Unit quaternion in XYZW order. Supply either quaternion or Euler rotation. */
  readonly quaternion?: readonly [x: number, y: number, z: number, w: number]
  readonly scale?: number | Vec3
  readonly visible?: boolean
  readonly renderOrder?: number
  readonly castShadow?: boolean
  readonly receiveShadow?: boolean
}

export interface Camera extends Transform {
  /** Run the configured graph on what this camera draws. */
  readonly panel?: RenderGraph.Panel
  readonly projection?: "perspective" | "orthographic"
  readonly fov?: number
  /** Vertical span of an orthographic camera in world units. */
  readonly height?: number
  readonly near?: number
  readonly far?: number
  readonly lookAt?: Vec3
}

export interface Light extends Transform {
  readonly shadowBias?: number
  readonly shadowSize?: number
  readonly color?: number
  readonly intensity?: number
}

/**
 * What is far away takes on this color: more and more from here on with a `density`, or evenly from `near` to `far`. The
 * background has no fog, so give it a color that goes with this one.
 */
export type Fog =
  | { readonly color: number; readonly density: number; readonly near?: never; readonly far?: never }
  | { readonly color: number; readonly near: number; readonly far: number; readonly density?: never }

export interface Shape extends Transform {
  readonly color?: number
  readonly lit?: boolean
  readonly roughness?: number
  readonly metalness?: number
  readonly emissive?: number
  readonly opacity?: number
  readonly wireframe?: boolean
}

export interface ModelProps extends Transform {
  /** Animations that make up the pose. Without any the model has its own pose. */
  readonly clips?: readonly Clip[]
  /** Weights of morph targets by name. They win over a clip that moves the same target. */
  readonly morphs?: Readonly<Record<string, number>>
}

/** Select one distance band. Thresholds are inclusive and must start at zero. */
export function lod<A>(distance: number, bands: readonly (readonly [number, A])[]): A {
  if (!Number.isFinite(distance) || distance < 0 || bands[0]?.[0] !== 0) throw new RangeError("Invalid LOD distance")
  let value = bands[0][1]
  let last = -1
  for (const [threshold, next] of bands) {
    if (!Number.isFinite(threshold) || threshold <= last) throw new RangeError("Unordered LOD bands")
    if (distance >= threshold) value = next
    last = threshold
  }
  return value
}

type Material = T.Material | T.Material[]
type Write = (matrix: T.Matrix4, index: number) => void
type Face = (out: Particles3D.Billboard, index: number) => void
export type Node = { readonly key: string } & (
  | { readonly _tag: "Group"; readonly props: Transform; readonly children: readonly Node[] }
  | { readonly _tag: "Camera"; readonly props: Camera }
  | { readonly _tag: "Ambient" | "Directional" | "Point"; readonly props: Light }
  | { readonly _tag: "Fog"; readonly props: Fog }
  | { readonly _tag: "Box" | "Sphere" | "Plane"; readonly props: Shape }
  | { readonly _tag: "Mesh"; readonly props: Transform; readonly geometry: T.BufferGeometry; readonly material: Material }
  | { readonly _tag: "Instances"; readonly props: Transform; readonly geometry: T.BufferGeometry; readonly material: Material
      readonly count: number; readonly write: Write }
  | { readonly _tag: "Billboards"; readonly props: Transform & BillboardProps; readonly count: number; readonly write: Face }
  | { readonly _tag: "Model"; readonly props: ModelProps; readonly model: Model }
  | { readonly _tag: "Layer"; readonly children: readonly Node[] }
)

export interface Draw {
  readonly group: {
    <const C extends readonly Renderer.Child<Node>[]>(key: string, ...children: C): Renderer.Parent<Node, C[number]>
    <const C extends readonly Renderer.Child<Node>[]>(
      key: string, props: Transform, ...children: C
    ): Renderer.Parent<Node, C[number]>
  }
  /**
   * Draw a picture of its own over what comes before it in the list, such as a HUD or a weapon in the hand. It has its own
   * camera, lights and depth, so nothing below it can cover it. A layer has to be at the top level of a drawing. What is in
   * no layer is one picture as well, and lies below all of them.
   */
  readonly layer: <const C extends readonly Renderer.Child<Node>[]>(key: string, ...children: C) => Renderer.Parent<Node, C[number]>
  readonly camera: (key: string, props?: Camera) => Node
  readonly ambientLight: (key: string, props?: Light) => Node
  readonly directionalLight: (key: string, props?: Light) => Node
  readonly pointLight: (key: string, props?: Light) => Node
  /** Fog in the whole picture, wherever it is in the list. The first one is used. A layer has its own, or none. */
  readonly fog: (key: string, props: Fog) => Node
  readonly box: (key: string, props?: Shape) => Node
  readonly sphere: (key: string, props?: Shape) => Node
  readonly plane: (key: string, props?: Shape) => Node
  readonly mesh: (key: string, geometry: T.BufferGeometry, material: Material, props?: Transform) => Node
  readonly model: (key: string, model: Model, props?: ModelProps) => Node
  /** Write one transformation per instance. The scratch matrix is reused and reset to identity. */
  readonly instances: (key: string, geometry: T.BufferGeometry, material: Material,
    count: number, write: Write, props?: Transform) => Node
  /** Many small squares that face the camera, such as sparks. Write each of them. What that writes to is used again. */
  readonly billboards: (key: string, count: number, write: Face, props?: Transform & BillboardProps) => Node
}

const draw: Draw = {
  group(key, first: Transform | Node = {}, ...rest: Node[]) {
    const [props, children] = "_tag" in first ? [{}, [first, ...rest]] : [first, rest]
    return { _tag: "Group", key, props, children }
  },
  // What the children need is only in their types.
  layer: (key, ...children) => ({ _tag: "Layer", key, children }) as never,
  camera: (key, props = {}) => ({ _tag: "Camera", key, props }),
  ambientLight: (key, props = {}) => ({ _tag: "Ambient", key, props }),
  directionalLight: (key, props = {}) => ({ _tag: "Directional", key, props }),
  pointLight: (key, props = {}) => ({ _tag: "Point", key, props }),
  fog: (key, props) => ({ _tag: "Fog", key, props }),
  box: (key, props = {}) => ({ _tag: "Box", key, props }),
  sphere: (key, props = {}) => ({ _tag: "Sphere", key, props }),
  plane: (key, props = {}) => ({ _tag: "Plane", key, props }),
  mesh: (key, geometry, material, props = {}) => ({ _tag: "Mesh", key, props, geometry, material }),
  model: (key, model, props = {}) => ({ _tag: "Model", key, props, model }),
  instances(key, geometry, material, count, write, props = {}) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid instance count")
    return { _tag: "Instances", key, geometry, material, count, write, props }
  },
  billboards(key, count, write, props = {}) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid billboard count")
    return { _tag: "Billboards", key, count, write, props }
  }
}

function transform(object: T.Object3D, props: Transform) {
  object.position.set(...props.position ?? [0, 0, 0] as const)
  if (props.quaternion) {
    if (props.rotation) throw new TypeError("Specify either rotation or quaternion")
    object.quaternion.set(...props.quaternion)
  } else {
    object.rotation.set(...props.rotation ?? [0, 0, 0] as const)
  }
  const scale = props.scale ?? 1
  if (typeof scale === "number") object.scale.setScalar(scale)
  else object.scale.set(...scale)
  object.castShadow = props.castShadow ?? false
  object.receiveShadow = props.receiveShadow ?? false
  object.visible = props.visible ?? true
  object.renderOrder = props.renderOrder ?? 0
}

function place(parent: T.Object3D, child: T.Object3D, index: number) {
  if (child.parent !== parent) parent.add(child)
  const children = parent.children
  if (children[index] === child) return
  children.splice(children.indexOf(child), 1)
  children.splice(index, 0, child)
}

function project(camera: T.PerspectiveCamera | T.OrthographicCamera, props: Camera, aspect: number) {
  camera.near = props.near ?? 0.1
  camera.far = props.far ?? 2000
  if (camera instanceof T.OrthographicCamera) {
    const top = (props.height ?? 2) / 2
    camera.left = -top * aspect
    camera.right = top * aspect
    camera.top = top
    camera.bottom = -top
  } else {
    camera.fov = props.fov ?? 50
    camera.aspect = aspect
  }
  camera.updateProjectionMatrix()
  if (!props.position) camera.position.z = 5
  if (props.lookAt) camera.lookAt(...props.lookAt)
}

/** three.js gives each copied light a new target outside the copy. Aim it at the copy of its old target instead. */
function aim(copy: T.Object3D, original: T.Object3D) {
  const lights: (readonly [copy: T.DirectionalLight | T.SpotLight, target: T.Object3D])[] = []
  const copies = new Map<T.Object3D, T.Object3D>()
  const pair = (copy: T.Object3D, original: T.Object3D) => {
    copies.set(original, copy)
    if (copy instanceof T.DirectionalLight && original instanceof T.DirectionalLight ||
      copy instanceof T.SpotLight && original instanceof T.SpotLight) lights.push([copy, original.target])
    copy.children.forEach((child, i) => pair(child, original.children[i]!))
  }
  pair(copy, original)
  // A target outside the model has no copy, so the light keeps the one it has.
  for (const [light, target] of lights) light.target = copies.get(target) ?? light.target
}

type CameraObject = T.PerspectiveCamera | T.OrthographicCamera

interface Viewport {
  aspect: number
  camera: CameraObject | undefined
  panel: RenderGraph.Panel | undefined
  fog: T.Fog | T.FogExp2 | undefined
}

function item(node: Node, view: Viewport): Retained.Item<Node, T.Object3D> {
  let object: T.Object3D
  let release: (() => void) | undefined
  let compatible: ((next: Node) => boolean) | undefined
  let update: ((next: Node) => void) | undefined
  switch (node._tag) {
    case "Group":
      object = new T.Group()
      break
    case "Camera": {
      const ortho = node.props.projection === "orthographic"
      const camera = ortho ? new T.OrthographicCamera() : new T.PerspectiveCamera()
      object = camera
      compatible = next => next._tag === "Camera" && (next.props.projection === "orthographic") === ortho
      update = next => {
        if (next._tag !== "Camera") return
        if (view.camera) throw new TypeError("Expected one camera per layer. Put what another camera draws in an h.layer")
        project(camera, next.props, view.aspect)
        view.camera = camera
        view.panel = next.props.panel
      }
      break
    }
    case "Ambient":
    case "Directional":
    case "Point": {
      const light = node._tag === "Ambient" ? new T.AmbientLight()
        : node._tag === "Point" ? new T.PointLight() : new T.DirectionalLight()
      object = light
      update = next => {
        if (next._tag !== "Ambient" && next._tag !== "Directional" && next._tag !== "Point") return
        light.color.setHex(next.props.color ?? 0xffffff)
        light.intensity = next.props.intensity ?? 1
        if (!(light instanceof T.AmbientLight)) {
          const size = next.props.shadowSize ?? 512
          if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Invalid shadow resolution")
          light.shadow.bias = next.props.shadowBias ?? 0
          if (light.shadow.mapSize.x !== size) {
            light.shadow.map?.dispose()
            light.shadow.map = null
            light.shadow.mapSize.set(size, size)
          }
        }
        if (next._tag === "Directional" && !next.props.position) light.position.y = 1
      }
      release = () => light.dispose()
      break
    }
    case "Fog": {
      const dense = node.props.density !== undefined, fog = dense ? new T.FogExp2(0) : new T.Fog(0)
      // Fog belongs to the scene. This only keeps its place among the objects.
      object = new T.Object3D()
      compatible = next => next._tag === "Fog" && (next.props.density !== undefined) === dense
      update = next => {
        if (next._tag !== "Fog") return
        const { color, density, near, far } = next.props
        fog.color.setHex(color)
        if (fog instanceof T.FogExp2) fog.density = density!
        else {
          fog.near = near!
          fog.far = far!
        }
        view.fog ??= fog
      }
      break
    }
    case "Box":
    case "Sphere":
    case "Plane": {
      const geometry = node._tag === "Box" ? new T.BoxGeometry()
        : node._tag === "Sphere" ? new T.SphereGeometry(0.5) : new T.PlaneGeometry()
      const lit = node.props.lit ?? false
      const material = lit ? new T.MeshStandardMaterial() : new T.MeshBasicMaterial()
      object = new T.Mesh(geometry, material)
      compatible = next => (next._tag === "Box" || next._tag === "Sphere" || next._tag === "Plane")
        && (next.props.lit ?? false) === lit
      update = next => {
        if (next._tag !== "Box" && next._tag !== "Sphere" && next._tag !== "Plane") return
        material.color.setHex(next.props.color ?? 0xffffff)
        material.opacity = next.props.opacity ?? 1
        if (material.transparent !== (material.opacity < 1)) {
          material.transparent = material.opacity < 1
          material.needsUpdate = true
        }
        if (material instanceof T.MeshStandardMaterial) {
          material.roughness = next.props.roughness ?? 1
          material.metalness = next.props.metalness ?? 0
          material.emissive.setHex(next.props.emissive ?? 0)
        }
        material.wireframe = next.props.wireframe ?? false
      }
      release = () => { geometry.dispose(); material.dispose() }
      break
    }
    case "Mesh":
      object = new T.Mesh(node.geometry, node.material)
      compatible = next => next._tag === "Mesh" && next.geometry === node.geometry && next.material === node.material
      break
    case "Instances": {
      const capacity = Math.max(1, node.count)
      const mesh = new T.InstancedMesh(node.geometry, node.material, capacity)
      const matrix = new T.Matrix4()
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      mesh.frustumCulled = false
      object = mesh
      compatible = next => next._tag === "Instances" && next.geometry === node.geometry &&
        next.material === node.material && next.count <= capacity
      update = next => {
        if (next._tag !== "Instances") return
        mesh.count = next.count
        for (let i = 0; i < next.count; i++) {
          next.write(matrix.identity(), i)
          mesh.setMatrixAt(i, matrix)
        }
        mesh.instanceMatrix.needsUpdate = true
      }
      release = () => mesh.dispose()
      break
    }
    case "Billboards": {
      const { map, blend } = node.props, faces = billboards(node.props)
      object = faces.mesh
      compatible = next => next._tag === "Billboards" && !next.props.map === !map && next.props.blend === blend
      update = next => { if (next._tag === "Billboards") faces.update(next.props, next.count, next.write) }
      release = faces.dispose
      break
    }
    case "Model": {
      // Keep the imported root transform. Clones own poses, the asset owns shared geometry and materials.
      const copy = clone(node.model.scene)
      const pose = poser(node.model, copy)
      object = new T.Group().add(copy)
      compatible = next => next._tag === "Model" && next.model === node.model
      aim(copy, node.model.scene)
      const meshes: { mesh: T.Mesh; cast: boolean; receive: boolean; weights: number[] }[] = []
      copy.traverse(child => {
        if (child instanceof T.Mesh) meshes.push({
          mesh: child, cast: child.castShadow, receive: child.receiveShadow,
          weights: child.morphTargetInfluences?.slice() ?? []
        })
      })
      update = next => {
        if (next._tag !== "Model") return
        const { clips, morphs = {} } = next.props
        for (const { mesh, cast, receive, weights } of meshes) {
          mesh.castShadow = next.props.castShadow ?? cast
          mesh.receiveShadow = next.props.receiveShadow ?? receive
          weights.forEach((weight, i) => { mesh.morphTargetInfluences![i] = weight })
        }
        pose(clips)
        for (const { mesh } of meshes) {
          for (const [name, index] of Object.entries(mesh.morphTargetDictionary ?? {})) {
            const weight = morphs[name]
            if (weight !== undefined) mesh.morphTargetInfluences![index] = weight
          }
        }
      }
      release = () => copy.traverse(child => {
        if (child instanceof T.SkinnedMesh) child.skeleton.dispose()
        if (child instanceof T.InstancedMesh) child.dispose()
      })
      break
    }
    case "Layer":
      throw new TypeError(
        `The layer ${node.key} is in a group, in another layer or in the view of a placed node. `
        + "Return it at the top level of a view with a canvas"
      )
    default: {
      const never: never = node
      throw new TypeError(`Unknown node ${JSON.stringify(never)}`)
    }
  }
  object.name = node.key
  return {
    object, ...(compatible && { compatible }),
    update(next) {
      if (next._tag !== "Layer" && next._tag !== "Fog") transform(object, next.props)
      update?.(next)
    },
    destroy() {
      object.removeFromParent()
      release?.()
    }
  }
}

interface View {
  readonly scene: T.Scene
  readonly camera: CameraObject
  readonly effect: ReturnType<typeof Passes.open> | undefined
}

type Plan = ReturnType<typeof Passes.plan> | undefined

/** What one camera draws: one layer, or everything that is in none. */
function picture(name: string, plan: Plan) {
  let effect: View["effect"]
  const scene = new T.Scene()
  scene.name = name
  const fallback = new T.PerspectiveCamera()
  const view: Viewport = { camera: undefined, panel: undefined, fog: undefined, aspect: 1 }
  const graph = Retained.tree<Node, T.Object3D>(scene, node => item(node, view), place)
  return {
    update(nodes: readonly Node[], aspect: number): View {
      view.panel = undefined
      view.camera = undefined
      view.aspect = aspect
      const before = view.fog
      view.fog = undefined
      graph.update(nodes)
      // Without a fog in the drawing, the one that `beforeRender` may have set stays.
      if (view.fog !== before) scene.fog = view.fog ?? null
      if (!view.camera) project(fallback, {}, aspect)
      if (plan?.matches(view.panel)) effect ??= Passes.open(plan)
      else if (effect) {
        effect.dispose()
        effect = undefined
      }
      return { scene, camera: view.camera ?? fallback, effect }
    },
    destroy() {
      effect?.dispose()
      graph.destroy()
    }
  }
}

/** The pictures of one canvas, from the bottom to the top. A layer keeps its objects for as long as its key is there. */
function pictures(plan: Plan) {
  /** What is in no layer has no name. */
  const live = new Map<string | undefined, ReturnType<typeof picture>>()
  return {
    update(nodes: readonly Node[], aspect: number): View[] {
      const drawn = new Map<string | undefined, readonly Node[]>()
      const loose = nodes.filter(node => node._tag !== "Layer")
      if (loose.length > 0) drawn.set(undefined, loose)
      for (const node of nodes) {
        if (node._tag !== "Layer") continue
        if (drawn.has(node.key)) throw new TypeError(`Duplicate render key ${node.key}`)
        drawn.set(node.key, node.children)
      }
      for (const [key, one] of live) {
        if (drawn.has(key)) continue
        live.delete(key)
        one.destroy()
      }
      return Array.from(drawn, ([key, children]) => {
        let one = live.get(key)
        if (!one) {
          one = picture(key ?? "", plan)
          live.set(key, one)
        }
        return one.update(children, aspect)
      })
    },
    clear() {
      for (const one of live.values()) one.destroy()
      live.clear()
    }
  }
}

/**
 * Three rounds a drawing buffer down and its viewport to the nearest pixel. This is the length whose buffer has the
 * nearest whole pixel as well, so a size with a fraction neither loses its last row nor draws past it.
 */
function whole(length: number, ratio: number) {
  const pixels = Math.max(1, Math.round(length * ratio))
  return Math.floor(length * ratio) === pixels ? length : (pixels + 0.001) / ratio
}

interface Builder extends Renderer.Builder<Draw, Node, Node3D.Pose> {
  /** Draws the nodes of `Draw3D`, and what nodes {@link paint}, with these settings. */
  readonly layer: Layer.Layer<Renderer3D>
}

/**
 * Create Three.js builders with shared settings. Enable shadows here before configuring lights and meshes that cast them.
 *
 * @example
 * ```ts
 * import { Three } from "@arcadekit/three"
 *
 * export const renderer = Three.configure({ shadows: true })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function configure(settings: Settings = {}): Builder {
  const plan = settings.graph && Passes.plan(settings.graph)
  const at = ({ x, y, z, rotation: q }: Node3D.Pose) => ({ position: [x, y, z], quaternion: [q.x, q.y, q.z, q.w] }) as const
  const place = (key: string, pose: Node3D.Pose, nodes: readonly Node[]) => draw.group(key, at(pose), ...nodes)
  const adapter: Renderer.Adapter<Draw, Node, Renderer.Unavailable, Node3D.Pose> = {
    draw,
    nodes: { space: Node3D.space, place },
    open: (canvas, size, fade) => WebGL.open<Node>("Three.js", canvas, size, fade, settings, async ratio => {
      const layers = pictures(plan)
      let current = size
      let surface: ReturnType<typeof Passes.open> | undefined
      function fit(device: T.WebGLRenderer) {
        device.setPixelRatio(ratio)
        device.setSize(whole(current[0], ratio), whole(current[1], ratio), false)
      }
      function create() {
        const device = new T.WebGLRenderer({
          canvas, antialias: settings.antialias ?? false,
          preserveDrawingBuffer: settings.preserveDrawingBuffer ?? false
        })
        try {
          device.autoClear = false
          device.setClearColor(settings.background ?? 0)
          fit(device)
          device.shadowMap.enabled = settings.shadows ?? false
          if (plan?.source.scope === "surface") surface = Passes.open(plan)
          return device
        } catch (cause) {
          device.dispose()
          throw cause
        }
      }
      let device: T.WebGLRenderer | undefined = create()
      // Retire the old context's buffer listeners even on shared, caller-owned geometries.
      // Disposing those listeners after restoration would delete obsolete GL handles.
      function clear() {
        layers.clear()
        surface?.dispose()
        surface = undefined
        device?.dispose()
        device = undefined
      }
      return {
        setRatio(next) {
          ratio = next
          if (device) fit(device)
        },
        resize(size) {
          current = size
          if (device) fit(device)
        },
        present(nodes, _foreground, time) {
          const renderer = device ??= create()
          const views = layers.update(nodes, current[0] / current[1])
          for (const { scene, camera } of views) {
            if (settings.environment) scene.environment = settings.environment
            settings.beforeRender?.(scene, camera, renderer)
          }
          const render = () => views.forEach((view, index) => {
            if (index > 0) renderer.clearDepth()
            if (view.effect) view.effect.render(renderer, time / 1000, view)
            else renderer.render(view.scene, view.camera)
          })
          if (surface) surface.render(renderer, time / 1000, render)
          else { renderer.clear(); render() }
        },
        reset: clear,
        destroy: clear
      }
    })
  }
  return {
    ...Renderer.define(adapter),
    layer: Layer.succeed(Renderer3D, {
      draw, open: adapter.open,
      stage: {
        space: Node3D.space, place,
        camera: (key, look: Camera, pose, nodes) => [draw.camera(key, { ...look, ...at(pose) }), ...nodes],
        layer: (key, nodes) => draw.layer(key, ...nodes)
      }
    })
  }
}

const defaults = configure()
/**
 * Say how one class of nodes looks. A view with a `size` has a canvas of its own, which the page shows. Any other one is
 * drawn on the canvas of such a view, with `h.nodes`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Node3D } from "arcadekit"
 * import { Three } from "@arcadekit/three"
 *
 * class Buoy extends Node.Service<Buoy>()("Buoy", {
 *   make: () => Node3D.place({ x: 0, y: 1, z: 0 })
 * }) {}
 * class Bay extends Node.Service<Bay>()("Bay", {
 *   make: Effect.fnUntraced(function*() {
 *     yield* Buoy.add("Buoy")
 *   })
 * }) {}
 *
 * const BuoyView = Three.node(Buoy, h => h.sphere("float", { scale: 0.5, color: 0xeb796f }))
 * export const BayView = Three.node(Bay, { size: [320, 180] }, h => h.nodes(BuoyView))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export const node: Builder["node"] = defaults.node

/**
 * Draws the nodes of `Draw3D` with Three.js. Provide it to the program that runs the page. `Three.configure` gives one
 * with other settings.
 *
 * @category Layers
 * @since 1.0.0-alpha.3
 */
export const layer = defaults.layer

const drawn = Renderer.nodes(Renderer3D)

/** What a node paints with. A camera, fog and a layer are said by nodes: `Draw3D.Camera`, `Draw3D.Fog` and `Draw3D.layer`. */
export interface Painting extends Omit<Draw, "camera" | "fog" | "layer">, Renderer.Seen {}

/**
 * Draw something for this node by hand, where the node is. It runs before each displayed frame, so one node can draw
 * thousands of equal things with `h.instances`. Objects are kept from frame to frame by their key.
 *
 * @category Nodes
 * @since 1.0.0-alpha.3
 */
export const paint = <R = never>(
  view: (h: Painting) => Renderer.Content<Node> | Effect.Effect<Renderer.Content<Node>, never, R>
): Effect.Effect<void, never, Nodes.Making | Nodes.OnPage | Renderer3D | Nodes.Deferred<R>> => drawn.paint(({ draw }) => draw)(view)
