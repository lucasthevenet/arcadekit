/** Two scenes in the API of `c/api.ts`, checked by TypeScript against it. Neither says a size, a binding, a pass or a copy. */
import { Camera3D, Viewport } from "arcadekit/camera"
import type { Vec3 } from "arcadekit/math"
import * as Vgpu from "./api.ts"

// ---- 200 cubes with a sun, as in small.ts. Only `glow` is left out
const cubeWorld = Vgpu.given({
  camera: Vgpu.eye(),
  sun: Vgpu.eye({ size: [1024, 1024] }),
  cubes: Vgpu.list({ at: "vec3f", turn: "angle", color: "color", heat: "f32" })
})
const cubes = Vgpu.thing({
  each: cubeWorld.cubes,
  shape: Vgpu.box(),
  color: ({ each, at, normal }) => Vgpu.wgsl`
    let facing = max(dot(${normal}, ${cubeWorld.sun.toward}(${at})), 0.);
    let light = .15 + facing * ${cubeWorld.sun.lit}(${at}, ${normal});
    return ${each.color} * (light + 6. * ${each.heat});`
})
export const cubePicture = Vgpu.picture({
  given: cubeWorld, sees: { camera: [cubes], sun: [cubes] },
  show: Vgpu.paint({ name: "screen", color: ({ uv }) => Vgpu.wgsl`vec4f(sqrt(${cubeWorld.camera}(${uv}).rgb), 1.)` })
})
export const cubeSun = { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 17 } as const
const eye = (screen: Vgpu.Size, eye: Vec3.Vec3, target: Vec3.Vec3, far: number) =>
  Camera3D.make({ viewport: Viewport.make(...screen), eye, target, near: 1, far, projection: { kind: "perspective", fov: 0.9 } })
export const cubeData = (time: number, count: number, screen: Vgpu.Size): Vgpu.Data<typeof cubeWorld> => ({
  camera: eye(screen, { x: 0, y: 13, z: 21 }, { x: 0, y: 0, z: 0 }, 100),
  sun: cubeSun,
  cubes: Array.from({ length: count }, (_, i) => ({
    at: [(i % 20) - 9.5, 1 + Math.sin(time * 2 + i), Math.floor(i / 20) * 2 - 9],
    turn: time + i, color: i % 7 ? 0x3380e6 : 0xff801a, heat: i % 7 ? 0 : 1
  }))
})

// ---- a world that comes, is dug and goes away, with a crowd of any size. Nobody says how much there will be
const block = { position: "vec3f", shade: "f32" } as const
export interface Chunk { readonly id: string; readonly corner: readonly [number, number, number]; readonly ground: Vgpu.MeshData<typeof block> | null }
export interface Critter { readonly id: number; readonly at: readonly [number, number, number]; readonly wide: number; readonly tint: number }
export interface Land { readonly x: number; readonly glow: number; readonly chunks: readonly Chunk[]; readonly critters: readonly Critter[] }
const world = Vgpu.given({
  camera: Vgpu.eye(),
  sun: Vgpu.eye({ size: [1024, 1024] }),
  day: { light: "color", glow: "f32" },
  chunks: Vgpu.list({ at: "vec3f", ground: Vgpu.mesh(block) }, ({ corner, ground }: Chunk) => ({ at: corner, ground })),
  critters: Vgpu.list({ at: "vec3f", size: "f32", tint: "color" }, ({ at, wide, tint }: Critter) => ({ at, size: wide, tint }))
})
const lit = Vgpu.wgsl`fn lit(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  return albedo * ${world.day.light} * (.3 + max(dot(n, ${world.sun.toward}(p)), 0.) * ${world.sun.lit}(p, n));
}`
const ground = Vgpu.thing({
  each: world.chunks, shape: "ground",
  color: ({ mesh, at, normal }) => Vgpu.wgsl`${lit}(vec3f(.3, .6, .2) * ${mesh.shade}, ${at}, ${normal})`
})
const critters = Vgpu.thing({
  each: world.critters, shape: Vgpu.box(),
  color: ({ each, at, normal }) => Vgpu.wgsl`${lit}(${each.tint} * (1. + ${world.day.glow}), ${at}, ${normal})`
})
export const landPicture = Vgpu.picture({
  given: world, sees: { camera: [ground, critters], sun: [ground, critters] },
  show: Vgpu.paint({ name: "screen", color: ({ uv }) => Vgpu.wgsl`vec4f(sqrt(${world.camera}(${uv}).rgb), 1.)` })
})
export const landSun = { sun: [0.5, 1, 0.3], around: [0, 0, -60], reach: 90 } as const
export const landData = ({ x, glow, chunks, critters }: Land, screen: Vgpu.Size): Vgpu.Data<typeof world> => ({
  camera: eye(screen, { x, y: 60, z: 40 }, { x, y: 0, z: -60 }, 600),
  sun: { ...landSun, around: [Math.round(x / 32) * 32, 0, -60] },
  day: { light: "#fff4e0", glow }, chunks, critters
})

// ---- a town at night: a thousand lamps, a ground that stands still, and somebody who walks through
export interface Light { readonly id: number; readonly at: readonly [number, number, number]; readonly far: number; readonly tint: number }
const night = Vgpu.given({
  camera: Vgpu.eye(),
  sun: Vgpu.eye({ size: [1024, 1024] }),
  chunks: Vgpu.list({ at: "vec3f", ground: Vgpu.mesh(block) }, ({ corner, ground }: Chunk) => ({ at: corner, ground })),
  walkers: Vgpu.list({ at: "vec3f", size: "f32", tint: "color" }, ({ at, wide, tint }: Critter) => ({ at, size: wide, tint })),
  lamps: Vgpu.list({ at: "vec3f", reach: "f32", tint: "color" }, ({ at, far, tint }: Light) => ({ at, reach: far, tint }))
})
const shine = Vgpu.sum(night.lamps, { normal: "vec3f" }, ({ each, at, normal }) => Vgpu.wgsl`
  let way = ${each.at} - ${at};
  let near = max(1. - length(way) / ${each.reach}, 0.);
  return ${each.tint} * 3. * near * near * max(dot(normalize(way), ${normal}), 0.);`)
const dim = Vgpu.wgsl`fn dim(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  return albedo * (.1 + .3 * max(dot(n, ${night.sun.toward}(p)), 0.) * ${night.sun.lit}(p, n) + ${shine}(p, n));
}`
const street = Vgpu.thing({
  each: night.chunks, shape: "ground", color: ({ mesh, at, normal }) => Vgpu.wgsl`${dim}(vec3f(.5) * ${mesh.shade}, ${at}, ${normal})`
})
const walkers = Vgpu.thing({
  each: night.walkers, shape: Vgpu.box(), color: ({ each, at, normal }) => Vgpu.wgsl`${dim}(${each.tint}, ${at}, ${normal})`
})
export const nightPicture = Vgpu.picture({
  given: night, sees: { camera: [street, walkers], sun: [street, walkers] },
  show: Vgpu.paint({ name: "screen", color: ({ uv }) => Vgpu.wgsl`vec4f(sqrt(${night.camera}(${uv}).rgb), 1.)` })
})
export const nightData = (chunks: readonly Chunk[], walkers: readonly Critter[], lamps: readonly Light[], screen: Vgpu.Size): Vgpu.Data<typeof night> => ({
  camera: eye(screen, { x: 0, y: 60, z: 40 }, { x: 0, y: 0, z: -60 }, 600), sun: landSun, chunks, walkers, lamps
})

// ---- mistakes that TypeScript cannot see. The browser finds them in `load`, and they are traced back to the piece
export const mistakes = {
  "a vec2f where a vec3f belongs": Vgpu.thing({ each: world.chunks, shape: "ground", color: ({ at }) => Vgpu.wgsl`${at}.xy * 2.` }),
  "a word that is not there, in a shared function": Vgpu.thing({
    each: world.chunks, shape: "ground",
    color: ({ at }) => Vgpu.wgsl`${Vgpu.wgsl`fn fog(p: vec3f) -> vec3f {
      let far = length(p);
      return vec3f(fra * .1);
    }`}(${at})`
  })
}
export const spoiled = (name: keyof typeof mistakes) =>
  Vgpu.picture({ given: world, sees: { camera: [mistakes[name]], sun: [] }, show: Vgpu.paint({ name: "screen", color: ({ uv }) => Vgpu.wgsl`${world.camera}(${uv})` }) })
