/** A character with two bones, a skinned square and a morph target, as a glTF model for tests of clips. */
import { model } from "../triangle.ts"

const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as const
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

const accessors: object[] = []
const views: object[] = []
const bytes: number[] = []

/** Adds an array to the only buffer and returns the index of its accessor. */
function data(type: keyof typeof components, values: readonly number[], kind: "float" | "short" = "float") {
  const array = kind === "float" ? new Float32Array(values) : new Uint16Array(values)
  const size = components[type]
  const at = (list: readonly number[], i: number) => list.filter((_, n) => n % size === i)
  const range = (pick: (...list: number[]) => number) => Array.from({ length: size }, (_, i) => pick(...at([...array], i)))
  accessors.push({
    bufferView: views.length, componentType: kind === "float" ? 5126 : 5123, type, count: values.length / size,
    min: range(Math.min), max: range(Math.max)
  })
  views.push({ buffer: 0, byteOffset: bytes.length, byteLength: array.byteLength })
  bytes.push(...new Uint8Array(array.buffer))
  while (bytes.length % 4) bytes.push(0)
  return accessors.length - 1
}

const HIP = 0, HAND = 1, BODY = 2
const seconds = (...times: number[]) => data("SCALAR", times)

const clip = (name: string, node: number, path: string, input: number, output: number) => ({
  name, channels: [{ sampler: 0, target: { node, path } }], samplers: [{ input, output }]
})

const primitive = {
  attributes: {
    POSITION: data("VEC3", [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
    // The whole square hangs on the hand.
    JOINTS_0: data("VEC4", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], "short"),
    WEIGHTS_0: data("VEC4", [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])
  },
  targets: [{ POSITION: data("VEC3", [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]) }],
  indices: data("SCALAR", [0, 1, 2, 0, 2, 3], "short"),
  material: 0
}
const skin = { joints: [HIP, HAND], inverseBindMatrices: data("MAT4", [...identity, ...identity]) }

const animations = [
  // Along x over one second, and back to the start in the last key.
  clip("Reach", HAND, "translation", seconds(0, 1, 2), data("VEC3", [0, 0, 0, 2, 0, 0, 0, 0, 0])),
  clip("Lift", HAND, "translation", seconds(0, 1), data("VEC3", [0, 0, 0, 0, 4, 0])),
  // A quarter turn of the bone that has no name.
  clip("Turn", HIP, "rotation", seconds(0, 1), data("VEC4", [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2])),
  clip("Tilt", HIP, "rotation", seconds(0, 1), data("VEC4", [0, 0, 0, 1, Math.SQRT1_2, 0, 0, Math.SQRT1_2])),
  clip("Grin", BODY, "weights", seconds(0, 1), data("SCALAR", [0, 1])),
  // One key, so the clip has no length.
  clip("Pose", HAND, "translation", seconds(0), data("VEC3", [0, 3, 0])),
  clip("Twin", HAND, "translation", seconds(0), data("VEC3", [1, 0, 0])),
  clip("Twin", HAND, "translation", seconds(0), data("VEC3", [2, 0, 0]))
]

const { targets, ...plain } = primitive
const made = (mesh: object, clips: readonly object[]) => model({
  asset: { version: "2.0" }, extensionsUsed: ["KHR_materials_unlit"],
  scene: 0, scenes: [{ nodes: [HIP, BODY] }],
  nodes: [{ children: [HAND] }, { name: "Hand", translation: [0, 1, 0] }, { name: "Body", mesh: 0, skin: 0 }],
  meshes: [mesh],
  materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] }, extensions: { KHR_materials_unlit: {} } }],
  skins: [skin], animations: clips, accessors, bufferViews: views,
  buffers: [{ byteLength: bytes.length, uri: "data:application/octet-stream;base64," + btoa(String.fromCharCode(...bytes)) }]
})
/** The hand rests one unit above the hip. The square is red and has no lighting. */
export const puppet = made({ primitives: [primitive], weights: [0.25], extras: { targetNames: ["Smile"] } }, animations)
/** The same without a smile, so its clips say how far it reaches. */
export const dancer = made({ primitives: [plain] }, animations.filter(({ name }) => name !== "Grin"))
