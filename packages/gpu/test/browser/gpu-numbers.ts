/** Numbers that the tests of `@arcadekit/gpu` read out of a picture, and the eyes that look at them. */
import { expect } from "@effect/vitest"
import { Gpu } from "@arcadekit/gpu"
import { screen, type Shot } from "./gpu-pictures.ts"

export type Four = readonly [number, number, number, number]
export type Three = readonly [number, number, number]
export const [wide, high] = screen
const byte = Gpu.wgsl`fn byte(n: u32) -> f32 {
  let c = f32(n) / 255.;
  return select(pow((c + .055) / 1.055, 2.4), c / 12.92, c <= .04045);
}`
/** The size of the canvas for `told`: four pictures of `screen` beside each other. */
export const four = [wide * 4, high] as const
/**
 * Shows four numbers for each pixel of `screen`, one in each quarter of the canvas. A pixel has 24 bits for a number between
 * `-most` and `most`. `value` is a function of `uv` that returns a `vec4f`. The first pixel says how far `camera` has shifted.
 */
export const told = (value: Gpu.Hole, most: number, camera?: Gpu.Eye) => Gpu.paint({ name: "told", color: ({ pixel }) => Gpu.wgsl`
  let size = vec2u(${Gpu.constant(screen)});
  let uv = (vec2f(${pixel} % size) + .5) / vec2f(size); let part = ${pixel}.x / size.x;
  var n = ${value}(uv)[part] / ${Gpu.constant(most)};
  if (all(${pixel} % size == vec2u(0u))) { n = vec4f(${camera ? camera.shift : Gpu.constant([0, 0])} * 64., 0., 0.)[part]; }
  let k = u32(clamp(round(n * 8388607.) + 8388608., 0., 16777215.));
  return vec4f(${byte}(k >> 16u), ${byte}((k >> 8u) & 255u), ${byte}(k & 255u), 1.);` })
/** What `told` says at a place of `screen`. */
export const tells = (shot: Shot, most: number) => (x: number, y: number) =>
  [0, 1, 2, 3].map(k => {
    const [r, g, b] = shot.at((Math.floor(x * wide) + 0.5 + k * wide) / shot.width, (Math.floor(y * high) + 0.5) / shot.height)
    return ((r! * 65536 + g! * 256 + b!) - 8388608) / 8388607 * most
  }) as unknown as Four
/** What place a pixel shows, for the pixel that `x` and `y` lie in. That is its middle, unless the image is shifted. */
export function middleOf(x: number, y: number, shot?: Shot) {
  const [right, down] = shot ? tells(shot, 1 / 64)(0, 0) : [0, 0]
  return [(Math.floor(x * wide) + 0.5) / wide - right, (Math.floor(y * high) + 0.5) / high - down] as const
}
export function near(found: readonly number[], right: readonly number[], off: number) {
  expect(found.map((n, i) => Math.abs(n - right[i]!) <= off ? "" : `${n} is not ${right[i]}`).join(" ").trim()).toBe("")
}
/** Straight along -z, so a wall that faces it is equally deep everywhere. */
export const straight = (at: Three, projection: Gpu.Camera["projection"], near = 0.5): Gpu.Camera => ({
  eye: at, target: [at[0], at[1], at[2] - 1], near, far: 200, projection
})
export const lens = { kind: "perspective", fov: 1 } as const
/** What an eye says of motion, in pixels, and then the alpha and the red of its color. */
export const drift = (camera: Gpu.Eye) => Gpu.wgsl`fn value(uv: vec2f) -> vec4f {
  return vec4f(${camera.moved}(uv) * vec2f(${Gpu.constant(screen)}), ${camera.pixel}(vec2u(uv * vec2f(${Gpu.constant(screen)}))).ar);
}`
/** Twelve of the world across the image and eight down it, so a unit is 8 pixels. */
export const plain = (at: Three = [0, 0, 10]) => straight(at, { kind: "orthographic", height: 8 })
