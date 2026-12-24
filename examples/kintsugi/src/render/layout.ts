/** Mirrors `shaders/scene.wgsl`. Every number is a 32-bit float, counted from the start of the struct. */
export const limits = { parts: 64, groups: 6, lights: 12, cords: 192, wounds: 48 } as const

const vec4 = 4
export const strides = {
  camera: 4 * vec4, group: 2 * vec4, part: 9 * vec4, light: 2 * vec4, cord: 3 * vec4, wound: 2 * vec4
} as const

let cursor = 0
const take = (floats: number) => {
  const at = cursor
  cursor += floats
  return at
}
export const offsets = {
  camera: take(strides.camera),
  before: take(strides.camera),
  size: take(vec4),
  clock: take(vec4),
  sun: take(vec4),
  sunColor: take(vec4),
  ambient: take(vec4),
  fog: take(vec4),
  weather: take(vec4),
  stage: take(vec4),
  counts: take(vec4),
  cordBox: take(2 * vec4),
  groups: take(limits.groups * strides.group),
  parts: take(limits.parts * strides.part),
  lights: take(limits.lights * strides.light),
  cords: take(limits.cords * strides.cord),
  wounds: take(limits.wounds * strides.wound)
} as const
export const sceneFloats = cursor
