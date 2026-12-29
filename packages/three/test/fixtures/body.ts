/**
 * Characters with a skeleton as many tools write it: the joints are in centimetres and lie on their back, and the node above
 * all of them scales and turns that. Each joint carries four corners of a skinned mesh, so what is drawn says where it is.
 */
import { Quat, Vec3 } from "arcadekit/math"
import { model } from "../triangle.ts"

export interface Bone {
  /** The name in the file. */
  readonly name?: string
  /** Where it is at rest, in metres, seen from the middle of the feet. */
  readonly at: Vec3.Vec3
  readonly turn?: Quat.Quat
  /** The index of the bone that it hangs on. */
  readonly above?: number
}
/** What a clip does in its one second: how far joints turn around their own axes, and where they move in their parent. */
export type Moves = Readonly<Record<string, Readonly<Record<number, { readonly turn?: Quat.Quat; readonly by?: Vec3.Vec3 }>>>>

const sizes = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 } as const
/** How far the corners of a joint are from it, along the axes of the model at rest. */
export const reach = 0.2
const corners = [Vec3.zero, Vec3.make(reach, 0, 0), Vec3.make(0, reach, 0), Vec3.make(0, 0, reach)]
const lying = Quat.fromAxisAngle(Vec3.unitX, Math.PI / 2), cm = 0.01

export function body(bones: readonly Bone[], moves: Moves = {}) {
  const accessors: object[] = [], views: object[] = [], bytes: number[] = []
  function data(type: keyof typeof sizes, values: readonly number[], short = false) {
    const array = short ? new Uint16Array(values) : new Float32Array(values), size = sizes[type]
    const range = (pick: (...list: number[]) => number) => Array.from({ length: size }, (_, i) => pick(...[...array].filter((_, n) => n % size === i)))
    accessors.push({
      bufferView: views.length, componentType: short ? 5123 : 5126, type, count: values.length / size,
      min: range(Math.min), max: range(Math.max)
    })
    views.push({ buffer: 0, byteOffset: bytes.length, byteLength: array.byteLength })
    bytes.push(...new Uint8Array(array.buffer))
    while (bytes.length % 4) bytes.push(0)
    return accessors.length - 1
  }
  const turnOf = ({ turn = Quat.identity }: Bone) => turn
  /** The node above all is 0, so bone `i` is node `i + 1`. */
  const locals = bones.map(bone => {
    const over = bone.above === undefined ? { at: Vec3.zero, turn: lying } : { at: bones[bone.above]!.at, turn: turnOf(bones[bone.above]!) }
    const back = Quat.inverse(over.turn)
    return { at: Vec3.scale(Quat.rotate(back, Vec3.subtract(bone.at, over.at)), 1 / cm), turn: Quat.multiply(back, turnOf(bone)) }
  })
  const below = (above: number | undefined) => bones.flatMap((bone, i) => bone.above === above ? [i + 1] : [])
  const nodes = [
    { name: "Armature", scale: [cm, cm, cm], rotation: Quat.toTuple(lying), children: below(undefined) },
    ...bones.map(({ name }, i) => ({
      ...name !== undefined && { name }, translation: Vec3.toTuple(locals[i]!.at), rotation: Quat.toTuple(locals[i]!.turn),
      ...below(i).length > 0 && { children: below(i) }
    })),
    { name: "Skin", mesh: 0, skin: 0 }
  ]
  const inverses = bones.flatMap(bone => {
    const back = Quat.inverse(turnOf(bone))
    const [x, y, z] = [Vec3.unitX, Vec3.unitY, Vec3.unitZ].map(axis => Vec3.scale(Quat.rotate(back, axis), 1 / cm))
    const at = Vec3.scale(Quat.rotate(back, bone.at), -1 / cm)
    return [x!.x, x!.y, x!.z, 0, y!.x, y!.y, y!.z, 0, z!.x, z!.y, z!.z, 0, at.x, at.y, at.z, 1]
  })
  const each = <A>(make: (bone: number, corner: Vec3.Vec3) => readonly A[]) => bones.flatMap((_, i) => corners.flatMap(corner => make(i, corner)))
  const second = data("SCALAR", [0, 1])
  const animations = Object.entries(moves).map(([name, joints]) => {
    const tracks = Object.entries(joints).flatMap(([at, { turn, by }]) => {
      const { at: rest, turn: own } = locals[Number(at)]!
      return [
        ...turn ? [{ path: "rotation", output: data("VEC4", [...Quat.toTuple(own), ...Quat.toTuple(Quat.multiply(own, turn))]) }] : [],
        ...by ? [{ path: "translation", output: data("VEC3", [...Vec3.toTuple(rest), ...Vec3.toTuple(Vec3.add(rest, by))]) }] : []
      ].map(track => ({ ...track, node: Number(at) + 1 }))
    })
    return {
      name, samplers: tracks.map(({ output }) => ({ input: second, output })),
      channels: tracks.map(({ node, path }, sampler) => ({ sampler, target: { node, path } }))
    }
  })
  const primitive = {
    attributes: {
      POSITION: data("VEC3", each((i, corner) => Vec3.toTuple(Vec3.add(bones[i]!.at, corner)))),
      JOINTS_0: data("VEC4", each(i => [i, 0, 0, 0]), true), WEIGHTS_0: data("VEC4", each(() => [1, 0, 0, 0]))
    },
    indices: data("SCALAR", bones.flatMap((_, i) => [0, 1, 2, 0, 3, 2].map(n => i * 4 + n)), true), material: 0
  }
  const skin = { joints: bones.map((_, i) => i + 1), inverseBindMatrices: data("MAT4", inverses) }
  return model({
    asset: { version: "2.0" }, extensionsUsed: ["KHR_materials_unlit"],
    scene: 0, scenes: [{ nodes: [0, bones.length + 1] }], nodes, meshes: [{ primitives: [primitive] }], skins: [skin],
    materials: [{ doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] }, extensions: { KHR_materials_unlit: {} } }],
    ...animations.length > 0 && { animations }, accessors, bufferViews: views,
    buffers: [{ byteLength: bytes.length, uri: "data:application/octet-stream;base64," + btoa(bytes.map(byte => String.fromCharCode(byte)).join("")) }]
  })
}

const { make } = Vec3, about = Quat.fromAxisAngle
/** Which bone is which in {@link player}. */
export const HIPS = 0, SPINE = 1, HEAD = 2, GUITAR = 6
/** Someone with a guitar. The bones have axes of their own, as those of a real model do. It looks along +z. */
export const player = body([
  { name: "Hips", at: make(0, 1, 0) },
  { name: "Spine", at: make(0, 1.2, 0), turn: about(Vec3.unitX, 0.2), above: 0 },
  { name: "mixamorig:Head", at: make(0, 1.6, 0), turn: about(Vec3.unitX, -0.4), above: 1 },
  { name: "Arm.L", at: make(0.2, 1.5, 0), turn: about(Vec3.unitZ, -Math.PI / 2), above: 1 },
  { name: "Elbow.L", at: make(0.5, 1.5, 0), turn: about(Vec3.unitZ, -1.4), above: 3 },
  { name: "Hand.L", at: make(0.8, 1.5, 0.05), turn: about(Vec3.unitY, 0.7), above: 4 },
  { name: "Guitar", at: make(0, 1.2, 0.2), turn: about(Vec3.unitZ, 0.3), above: 0 },
  { name: "Ear", at: make(-0.1, 1.7, 0), above: 2 },
  { name: "Ear", at: make(0.1, 1.7, 0), above: 2 },
  { at: make(0, 1.8, 0), above: 2 }
], {
  Walk: { [HIPS]: { by: make(0, 10, -8) }, [SPINE]: { turn: about(Vec3.unitY, 0.6) }, [HEAD]: { turn: about(Vec3.unitX, 0.5) } },
  Sway: { [GUITAR]: { turn: about(Vec3.unitX, 0.9), by: make(6, 5, 4) } }
})

/** 60 joints: a trunk of 12, and four limbs of 12 on its top. */
export const crowd = 60
export const many: readonly Bone[] = Array.from({ length: crowd }, (_, i) => {
  const limb = Math.floor(i / 12), along = i % 12
  return {
    name: `J${i}`, turn: about(make(1, i % 3, 0.5), i * 0.7),
    at: limb === 0 ? make(0, along * 0.1, 0) : make((limb < 3 ? 1 : -1) * (along + 1) * 0.1, 1.1, limb % 2 ? 0.2 : -0.2),
    ...i > 0 && { above: along > 0 ? i - 1 : 11 }
  }
})
export const dancer = body(many)
