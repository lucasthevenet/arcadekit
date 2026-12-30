/** How far a shape in space reaches, and where a light throws shadows. */
import * as T from "three"
import type { Renderer } from "arcadekit/browser"
import type { Model } from "./gltf.js"
import type { Joints } from "./joints.js"
import type { DirectionalLight, PointLight, SpotLight } from "./lights.js"
import type { ModelProps } from "./models.js"
import type { Shape, Transform } from "./Three.js"

const placed = ["position", "rotation", "quaternion", "scale", "castShadow"] as const
const place = new T.Vector3(), turn = new T.Quaternion(), size = new T.Vector3(), matrix = new T.Matrix4(), box = new T.Box3()
function through(around: T.Box3, { position = [0, 0, 0], rotation = [0, 0, 0], quaternion, scale = 1 }: Transform, casts: boolean) {
  if (quaternion) turn.set(...quaternion)
  else turn.setFromEuler(new T.Euler(...rotation))
  if (typeof scale === "number") size.setScalar(scale)
  else size.set(...scale)
  const { min, max } = box.copy(around).applyMatrix4(matrix.compose(place.set(...position), turn, size))
  return { min: { x: min.x, y: min.y, z: min.z }, max: { x: max.x, y: max.y, z: max.z }, casts }
}

const unit = new T.Box3(new T.Vector3(-0.5, -0.5, -0.5), new T.Vector3(0.5, 0.5, 0.5))
/** What is 1 wide, high and deep at most. */
export const solid: Renderer.Reaches<Shape> = { of: placed, extent: props => through(unit, props, props.castShadow === true) }

/** Points that move say nothing about where they go next. */
const settled = ({ morphAttributes, attributes: { position } }: T.BufferGeometry) =>
  position instanceof T.BufferAttribute && position.usage === T.StaticDrawUsage && position.version === 0 && !morphAttributes.position
export const meshed: Renderer.Reaches<Transform & { readonly geometry: T.BufferGeometry | undefined }> = {
  of: [...placed, "geometry"],
  extent({ geometry, ...props }) {
    if (!geometry || !settled(geometry)) return undefined
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    return through(geometry.boundingBox!, props, props.castShadow === true)
  }
}

interface Around { readonly box: T.Box3; readonly casts: boolean }
/** How far the origin of a joint can get from that of the model, and how much what is on it can grow. */
interface Swing { readonly far: number; readonly grown: number }

/** The most that any key of a model's clips moves each of its nodes from the one above it, or scales it. */
function furthest({ animations }: Model) {
  const moved = new Map<string, number>(), grown = new Map<string, number>()
  for (const { tracks, blendMode } of animations) for (const { name, times, values } of tracks) {
    const { nodeName, propertyName } = T.PropertyBinding.parseTrackName(name)
    const into = propertyName === "position" ? moved : propertyName === "scale" ? grown : undefined
    if (!into) continue
    // One that adds to a pose, and a curve between two keys, can get further than any key.
    if (blendMode !== T.NormalAnimationBlendMode || values.length !== times.length * 3) return undefined
    for (let i = 0; i < values.length; i += 3) {
      const [x, y, z] = [Math.abs(values[i]!), Math.abs(values[i + 1]!), Math.abs(values[i + 2]!)]
      into.set(nodeName, Math.max(into.get(nodeName) ?? 0, into === moved ? Math.hypot(x, y, z) : Math.max(x, y, z)))
    }
  }
  return { moved, grown }
}
/** A ball around a model in its own pose and in every pose of its clips, from the lengths of its limbs. */
function swept(model: Model): Around | undefined {
  const most = furthest(model)
  if (!most) return undefined
  const swings = new Map<T.Object3D, Swing>(), meshes: T.Mesh[] = []
  let known = true
  model.scene.traverse(node => {
    const above = swings.get(node.parent!) ?? { far: 0, grown: 1 }, name = T.PropertyBinding.sanitizeNodeName(node.name) || node.uuid
    const { x, y, z } = node.scale
    swings.set(node, {
      far: above.far + above.grown * Math.max(node.position.length(), most.moved.get(name) ?? 0),
      grown: above.grown * Math.max(Math.abs(x), Math.abs(y), Math.abs(z), most.grown.get(name) ?? 0)
    })
    if (node instanceof T.Mesh) meshes.push(node)
    // A light shines on what is around the model, and the rest has no size to go by.
    if (node instanceof T.Light || node instanceof T.Sprite || node instanceof T.InstancedMesh || !node.frustumCulled) known = false
    if ("geometry" in node && !(node instanceof T.Mesh && settled(node.geometry))) known = false
  })
  let radius = 0
  const point = new T.Vector3()
  const reach = ({ far, grown }: Swing) => { radius = Math.max(radius, far + grown * point.length()) }
  for (const mesh of known ? meshes : []) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes
    const bones = mesh instanceof T.SkinnedMesh ? mesh.skeleton.bones.map((bone, i) =>
      ({ swing: swings.get(bone), bind: new T.Matrix4().multiplyMatrices(mesh.skeleton.boneInverses[i]!, mesh.bindMatrix) })) : undefined
    for (let i = 0; i < position!.count; i++) {
      point.fromBufferAttribute(position!, i)
      if (!bones) {
        reach(swings.get(mesh)!)
        continue
      }
      for (let k = 0; k < 4; k++) {
        if (skinWeight!.getComponent(i, k) === 0) continue
        const bone = bones[skinIndex!.getComponent(i, k)]
        if (!bone?.swing) return undefined
        point.fromBufferAttribute(position!, i).applyMatrix4(bone.bind)
        reach(bone.swing)
      }
    }
  }
  if (!known) return undefined
  return { box: new T.Box3(new T.Vector3().setScalar(-radius), new T.Vector3().setScalar(radius)), casts: meshes.some(({ castShadow }) => castShadow) }
}
const models = new WeakMap<Model, Around | false>()
function around(model: Model) {
  let known = models.get(model)
  if (known === undefined) models.set(model, known = swept(model) ?? false)
  return known || undefined
}
export const modelled: Renderer.Reaches<ModelProps & { readonly model?: Model | undefined; readonly joints?: Joints | undefined }> = {
  of: [...placed, "model", "joints"],
  extent({ model, joints, ...props }) {
    // Joints can be put anywhere.
    const own = model && !joints ? around(model) : undefined
    return own && through(own.box, props, props.castShadow ?? own.casts)
  }
}

export const sun: Renderer.Reaches<DirectionalLight> = {
  of: ["shadow", "from"], shade: ({ shadow, from }) => shadow && { x: 0, y: 0, z: 0, radius: shadow.reach, from }
}
export const lamp: Renderer.Reaches<PointLight | SpotLight> = {
  of: ["position", "reach", "shadow"],
  shade: ({ position: [x, y, z] = [0, 0, 0], reach, shadow }) => shadow && reach !== undefined ? { x, y, z, radius: reach } : undefined
}
