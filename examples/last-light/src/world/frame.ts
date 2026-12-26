import type { Mat4 } from "./math.ts"

/** The fields of `Frame` in common.wgsl, in order, with their size in floats. */
const fields = {
  clip: 16,
  steady: 16,
  before: 16,
  sun_body: 16,
  sun_near: 16,
  sun_wide: 16,
  sun_still: 16,
  eye: 4,
  right: 4,
  up: 4,
  forward: 4,
  size: 4,
  sun: 4,
  sun_light: 4,
  zenith: 4,
  horizon: 4,
  glow: 4,
  ground: 4,
  wind: 4,
  player: 4,
  player_way: 4,
  rival: 4,
  rival_way: 4,
  down: 4,
  down_land: 4,
  bars: 32 * 8,
  cars: 4 * 8
} as const
export type Field = keyof typeof fields

let total = 0
const offsets = Object.fromEntries(
  Object.entries(fields).map(([name, size]) => {
    const at = total
    total += size
    return [name, at]
  })
) as Record<Field, number>

/** The numbers every shader shares for one picture. */
export function frameData() {
  const data = new Float32Array(total)
  return {
    data,
    set(name: Field, ...values: readonly number[]) {
      data.set(values, offsets[name])
    },
    matrix(name: Field, value: Mat4) {
      data.set(value, offsets[name])
    },
    fill(name: Field, values: Float32Array) {
      if (values.length > fields[name]) throw new RangeError(`Too many values for ${name}`)
      data.fill(0, offsets[name], offsets[name] + fields[name])
      data.set(values, offsets[name])
    }
  }
}
export type FrameData = ReturnType<typeof frameData>
