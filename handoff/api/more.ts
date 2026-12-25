/**
 * What a neutral reader said the first draft could not do, or did wrong: cloth in rounds, water and tracks at the pace of
 * the game, lamps with shadows, a quality menu without loading, a sticker on a body that moves, birds that keep apart.
 */
import type { Camera3D } from "arcadekit/camera"
import type { Quat, Vec3 } from "arcadekit/math"
import * as Gpu from "./api.ts"

// ---- What the game knows

interface Flag { readonly id: number; readonly at: Vec3.Vec3; readonly wind: number }
interface Lantern { readonly id: number; readonly at: Vec3.Vec3; readonly far: number }
interface Hero { readonly id: number; readonly at: Vec3.Vec3; readonly heading: number; readonly pose: Float32Array }
interface Badge { readonly id: number; readonly hero: number; readonly tint: number }
interface Foot { readonly id: number; readonly at: Vec3.Vec3 }
interface Village {
  readonly flags: readonly Flag[]
  readonly lanterns: readonly Lantern[]
  readonly heroes: readonly Hero[]
  readonly badges: readonly Badge[]
  readonly feet: readonly Foot[]
  readonly flocks: readonly { readonly id: number; readonly at: Vec3.Vec3; readonly birds: number }[]
}

// ---- What a shader can read

const usual = { position: "vec3f", normal: "vec3f", uv: "vec2f" } as const
const heroes = Gpu.list(
  { at: "vec3f", turn: "angle", bones: ["mat4x4f"] },
  ({ at, heading, pose }: Hero) => ({ at, turn: heading, bones: pose })
)
const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  body: Gpu.mesh({ ...usual, joints: "vec4u", weights: "vec4f" }),
  flags: Gpu.list({ at: "vec3f", wind: "f32" }, ({ at, wind }: Flag) => ({ at, wind })),
  /** Each lantern brings the eye that sees its shadows. */
  lanterns: Gpu.list(
    { at: "vec3f", reach: "f32", around: Gpu.eye({ size: [256, 256] }) },
    ({ at, far }: Lantern) => ({ at, reach: far, around: { lamp: at, reach: far } })
  ),
  heroes,
  badges: Gpu.list({ hero: Gpu.of(heroes), tint: "color" }, ({ hero, tint }: Badge) => ({ hero, tint })),
  feet: Gpu.list({ at: "vec3f", reach: "f32" }, ({ at }: Foot) => ({ at, reach: 0.4 })),
  flocks: Gpu.list({ at: "vec3f", birds: "u32" }, ({ at, birds }: Village["flocks"][number]) => ({ at, birds }))
})

// ---- Light: a sun, and any number of lanterns that all throw shadows. A pixel asks only those that reach it

const glimmer = Gpu.sum(world.lanterns, { normal: "vec3f" }, ({ each, at, normal }) => Gpu.wgsl`
  let near = max(1. - distance(${at}, ${each.at}) / ${each.reach}, 0.);
  let facing = max(dot(${normal}, ${each.around.toward}(${at})), 0.);
  return vec3f(4., 2., .7) * near * near * facing * ${each.around.lit}(${at}, ${normal});`)
const lit = Gpu.wgsl`fn lit(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  return albedo * (.1 + max(dot(n, ${world.sun.toward}(p)), 0.) * ${world.sun.lit}(p, n) + ${glimmer}(p, n));
}`

// ---- Snow: feet press it down, and it stays so. The same picture at 60 and at 144 pictures a second

const wide = Gpu.constant(64)
const pressed = Gpu.sum(world.feet, ({ each, at }) => Gpu.wgsl`vec3f(step(distance(${at}.xz, ${each.at}.xz), ${each.reach}))`)
const snow = Gpu.grid({
  name: "snow", size: [1024, 1024], fields: { deep: "f32" },
  start: ({ each }) => Gpu.wgsl`${each.deep} = 1.;`,
  step: ({ uv, each, dt }) => Gpu.wgsl`
    let p = vec3f((${uv}.x - .5) * ${wide}, 0., (${uv}.y - .5) * ${wide});
    ${each.deep} = min(${each.deep} + ${dt} * .01, 1.) * (1. - min(${pressed}(p).x, 1.));`
})
const field = Gpu.thing({
  shape: Gpu.square(256, 256), moves: "anywhere", sides: "both", carry: { deep: "f32" },
  corner: ({ mesh, normal, carry }) => Gpu.wgsl`
    ${carry.deep} = ${snow.deep}(${mesh.uv}).x;
    ${normal} = vec3f(0., 1., 0.);
    return vec3f((${mesh.uv}.x - .5) * ${wide}, ${carry.deep} * .2, (${mesh.uv}.y - .5) * ${wide});`,
  color: ({ at, normal, carry }) => Gpu.wgsl`${lit}(mix(vec3f(.5, .55, .7), vec3f(.95), ${carry.deep}), ${at}, ${normal})`
})

// ---- Water: waves that run, in two numbers for each cell

const water = Gpu.grid({
  name: "water", size: [256, 256], fields: { high: "f32", speed: "f32" }, rounds: 2,
  step: ({ cell, each, before }) => Gpu.wgsl`
    let c = vec2i(${cell});
    let around = ${before.high}(c + vec2i(1, 0)) + ${before.high}(c - vec2i(1, 0)) + ${before.high}(c + vec2i(0, 1)) + ${before.high}(c - vec2i(0, 1));
    ${each.speed} = (${each.speed} + (around * .25 - ${each.high}) * .5) * .995;
    ${each.high} += ${each.speed};`
})
const pond = Gpu.thing({
  shape: Gpu.square(64, 64), blend: "over",
  color: ({ mesh, uv, behind }) => Gpu.wgsl`
    let push = ${water.high}(${mesh.uv}).x * .1;
    return vec4f(${behind}(${uv} + push).rgb * vec3f(.6, .8, .9), 1.);`
})

// ---- Cloth: 16 by 16 points for each flag that hold each other, twelve rounds in a tick. The flag is one mesh that asks them

const cloth = Gpu.swarm({
  of: world.flags, count: 256, rounds: 12,
  fields: { at: "vec3f", last: "vec3f" },
  start: ({ owner, index, each }) => Gpu.wgsl`
    ${each.at} = ${owner.at} + vec3f(f32(${index} % 16u), -f32(${index} / 16u), 0.) * .1;
    ${each.last} = ${each.at};`,
  step: ({ owner, index, each, before, round, dt }) => Gpu.wgsl`
    let x = ${index} % 16u; let y = ${index} / 16u;
    if (x == 0u) { return; }
    if (${round} == 0u) {
      let next = ${each.at} * 2. - ${each.last} + vec3f(${owner.wind}, -9.8, 0.) * ${dt} * ${dt};
      ${each.last} = ${each.at}; ${each.at} = next;
    }
    let left = ${before.at}(${index} - 1u);
    ${each.at} = left + normalize(${each.at} - left) * .1;`
})
const flags = Gpu.thing({
  each: world.flags, shape: Gpu.square(15, 15), sides: "both", moves: "anywhere",
  corner: ({ mesh }) => Gpu.wgsl`
    let p = vec2u(round(${mesh.uv} * 15.));
    return ${cloth.mine.at}(p.y * 16u + p.x);`,
  color: ({ mesh, at, normal }) => Gpu.wgsl`${lit}(mix(vec3f(.8, .1, .1), vec3f(.9), step(.5, ${mesh.uv}.x)), ${at}, ${normal})`
})

// ---- Birds that keep apart: a sum over the swarm itself

const birds = Gpu.swarm({
  of: world.flocks, count: "birds", fields: { at: "vec3f", speed: "vec3f", reach: "f32", size: "f32" },
  start: ({ owner, index, each }) => Gpu.wgsl`
    ${each.at} = ${owner.at} + vec3f(f32(${index} % 10u), f32(${index} / 100u), f32(${index} / 10u % 10u));
    ${each.speed} = vec3f(1., 0., 0.); ${each.reach} = 1.5; ${each.size} = .1;`,
  step: ({ owner, each, dt }) => Gpu.wgsl`
    ${each.speed} += (${apart}(${each.at}) + (${owner.at} - ${each.at}) * .2) * ${dt};
    ${each.at} += ${each.speed} * ${dt};`
})
const apart: Gpu.Hole = Gpu.sum(birds, ({ each, at }) => Gpu.wgsl`
  let way = ${at} - ${each.at};
  return way / (dot(way, way) + .01);`)
const flock = Gpu.thing({
  each: birds, shape: Gpu.box(), color: ({ at, normal }) => Gpu.wgsl`${lit}(vec3f(.1), ${at}, ${normal})`
})

// ---- A sticker on a body that moves: the same mesh again, with the bones of its hero

const fighters = Gpu.thing({
  each: world.heroes, shape: world.body, color: ({ at, normal }) => Gpu.wgsl`${lit}(vec3f(.7), ${at}, ${normal})`
})
const badges = Gpu.thing({
  each: world.badges, shape: world.body, blend: "multiply", moves: 2,
  corner: ({ each, mesh, normal }) => Gpu.wgsl`
    let bones = ${each.hero.bones}(${mesh.joints}.x) * ${mesh.weights}.x + ${each.hero.bones}(${mesh.joints}.y) * ${mesh.weights}.y;
    let c = cos(${each.hero.turn}); let s = sin(${each.hero.turn});
    let p = (bones * vec4f(${mesh.position} + ${normal} * .003, 1.)).xyz;
    return ${each.hero.at} + vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s);`,
  color: ({ each, mesh }) => Gpu.wgsl`vec4f(${each.tint}, 1. - step(.05, distance(${mesh.uv}, vec2f(.3, .6))))`
})

const solid = [field, flags, fighters, flock]
export const picture = Gpu.picture({
  given: world,
  sees: { camera: [...solid, badges, pond], sun: solid, "lanterns.around": solid },
  show: Gpu.glow(world.camera)
})

// ---- The view. The menu is numbers, so nothing is loaded for it

declare const h: Gpu.Handle
declare const now: Village
declare const loaded: Gpu.Loaded<typeof world>
declare const camera: Camera3D.Camera
declare const body: Gpu.Data<typeof world>["body"]
declare const settings: { readonly quality: "low" | "high" }
export type Turned = Quat.Quat

export const view = () => {
  const low = settings.quality === "low"
  return h.show("village", loaded.with(() => ({
    camera: { look: camera, size: low ? 0.6 : 1, detail: low ? 0.5 : 1 },
    sun: { look: { sun: [0.4, 1, 0.2], around: [0, 0, 0], reach: 40 }, size: low ? [1024, 1024] : [2048, 2048], every: low ? 2 : 1 },
    body, flags: now.flags, lanterns: now.lanterns, heroes: now.heroes, badges: now.badges, feet: now.feet, flocks: now.flocks
  })))
}
