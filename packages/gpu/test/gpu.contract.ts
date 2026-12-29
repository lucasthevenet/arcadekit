import { Context, Effect, Layer } from "effect"
import { Node, Node3D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import type { Vec3 } from "arcadekit/math"
import { Quality } from "arcadekit/quality"
import { Story } from "arcadekit/testing"
import { Gpu } from "@arcadekit/gpu"

// ---- A whole first game

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
    const color = yield* Node.state(0x99aaff)
    yield* Node3D.place({ x, y: 9, z: 0 })
    return { color: color.get }
  })
}) {}
class Cubes extends Node.Service<Cubes>()("Cubes", {
  make: Effect.fnUntraced(function*() {
    const time = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => time.update(now => now + dt)))
    yield* Lamp.add("Lamp", { x: 0 })
    return { time: time.get }
  })
}) {}

interface Chunk {
  readonly id: string
  readonly corner: Vec3.Vec3
  readonly ground: Gpu.MeshData<typeof soil>
  readonly skin: Gpu.Bitmap
}
const soil = { position: "vec3f", shade: "f32" } as const
const world = Gpu.given({
  camera: Gpu.eye(),
  sun: Gpu.eye({ size: [2048, 2048] }),
  air: { color: "color", thick: "f32" },
  time: "f32",
  noise: Gpu.image({ tiles: true, numbers: true }),
  statue: Gpu.mesh({ position: "vec3f", normal: "vec3f" }),
  cubes: Gpu.list({ at: "vec3f", turn: "angle", color: "color", heat: "f32" }),
  chunks: Gpu.list(
    { at: "vec3f", ground: Gpu.mesh(soil), skin: Gpu.image({ size: [64, 64] }) },
    ({ corner, ground, skin }: Chunk) => ({ at: corner, ground, skin })
  ),
  lamps: Gpu.list({ at: "vec3f", reach: "f32", color: "color" })
})
const glimmer = Gpu.sum(world.lamps, { normal: "vec3f" }, ({ each, at, normal }) => Gpu.wgsl`
  let way = ${each.at} - ${at};
  return ${each.color} * max(1. - length(way) / ${each.reach}, 0.) * max(dot(normalize(way), ${normal}), 0.);`)
const lit = Gpu.wgsl`fn lit(albedo: vec3f, p: vec3f, n: vec3f) -> vec3f {
  return albedo * (.15 + max(dot(n, ${world.sun.toward}(p)), 0.) * ${world.sun.lit}(p, n) + ${glimmer}(p, n));
}`
const cubes = Gpu.thing({
  each: world.cubes, shape: Gpu.box(),
  color: ({ each, at, normal }) => Gpu.wgsl`${lit}(${each.color}, ${at}, ${normal}) + ${each.color} * ${each.heat} * 6.`
})
const ground = Gpu.thing({
  each: world.chunks, shape: "ground", carry: { height: "f32" }, moves: 1,
  corner: ({ mesh, place, carry }) => Gpu.wgsl`
    let p = ${place}(${mesh.position}); ${carry.height} = p.y;
    return p + vec3f(0., sin(${world.time} + p.x) * .1, 0.);`,
  color: ({ each, mesh, at, normal, carry, away }) => Gpu.wgsl`
    let far = 1. - exp(-${away} * ${world.air.thick});
    let c = ${each.skin}(${at}.xz).rgb * ${mesh.shade} * ${world.noise}(${at}.xz + ${carry.height}).r;
    return mix(${lit}(c, ${at}, ${normal}), ${world.air.color}, far);`
})
const statue = Gpu.thing({ shape: world.statue, color: ({ at, normal }) => Gpu.wgsl`${lit}(vec3f(.6), ${at}, ${normal})` })
const smoke = Gpu.thing({
  each: world.lamps, shape: Gpu.square(), blend: "over", sides: "both",
  holes: ({ mesh }) => Gpu.wgsl`distance(${mesh.uv}, vec2f(.5)) > .5`,
  color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .2)`
})
const show = Gpu.paint({
  name: "sky", color: ({ uv, pixel, size }) => Gpu.wgsl`
    let c = ${world.camera}(${uv}); let own = ${world.camera.pixel}(${pixel});
    return vec4f(c.rgb + (1. - c.a) * vec3f(.2, .4, ${size}.y / ${world.camera.size}.y) + own.rgb * 0., 1.);`
})
const picture = Gpu.picture({
  given: world, sees: { camera: [cubes, ground, statue, smoke], sun: [cubes, ground, statue] }, show: Gpu.glow(show)
})

class LampView extends Node.Service<LampView>()("LampView", {
  make: (lamp: Node.Observed<typeof Lamp>) => Gpu.row(world.lamps, { reach: 20, color: lamp.color })
}) {}
const { load, layer } = Gpu.configure(Quality.adaptive())
class Town extends Context.Service<Town>()("Town", { make: load(picture) }) {}
class CubesView extends Node.Service<CubesView>()("CubesView", {
  make: (cubes: Node.Observed<typeof Cubes>) => Effect.flatMap(Town, town => Gpu.show(town, {
    camera: Gpu.fromNodes,
    sun: { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 17 },
    air: { color: "#8fb7ff", thick: 0.01 },
    time: cubes.time,
    noise: { width: 1, height: 1, data: new Uint8Array(4) },
    statue: null,
    cubes: Effect.map(cubes.time, time => Array.from({ length: 200 }, (_, i) => ({ at: [i % 20, 1, i / 20], turn: time + i, color: 0x3380e6, heat: 0 }))),
    chunks: null,
    lamps: Gpu.fromNodes
  }))
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 13, z: 21 })
    yield* Gpu.look(world.camera, { target: [0, 0, 0], near: 1, far: 100, projection: { kind: "perspective", fov: 0.9 } })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Node.simulation(Cubes))
    yield* Node.follow(Cubes, CubesView, { in: match })
    yield* Node.follow(Lamp, LampView, { in: match })
    yield* Eye.add("Eye")
  })
}) {}
Browser.run(Browser.surface(Page, { size: "fill" }), document.body).pipe(
  Effect.provide(Layer.merge(layer, Layer.effect(Town, Town.make))), Effect.scoped
)

// ---- What it refuses

declare const seconds: number
// @ts-expect-error a number of the game would be read once and stay so
Gpu.wgsl`sin(${seconds})`
// @ts-expect-error a string is a name that nobody checks
Gpu.wgsl`${"cubes"}`
// @ts-expect-error "vec3" is no kind of number
Gpu.list({ at: "vec3" })
// @ts-expect-error `at` is a place
Gpu.list({ at: "f32" })
// @ts-expect-error an image in a list needs a size
Gpu.list({ skin: Gpu.image() })
// @ts-expect-error a row has every field
Gpu.list({ at: "vec3f", heat: "f32" }, (_: Chunk) => ({ at: [0, 0, 0] }))
// @ts-expect-error a mesh has a position
Gpu.mesh({ place: "vec3f" })
// @ts-expect-error numbers for every corner
Gpu.mesh(soil, { position: new Float32Array(9), indices: new Uint16Array(3) })
// @ts-expect-error no such list
void world.cars
// @ts-expect-error only what has a `reach` adds up at a point
Gpu.sum(world.cubes, ({ each }) => Gpu.wgsl`${each.color}`)

Gpu.thing({
  each: world.cubes, shape: Gpu.box(),
  // @ts-expect-error the rows have no such field
  color: ({ each }) => Gpu.wgsl`${each.tint}`
})
Gpu.thing({
  each: world.chunks, shape: "ground",
  // @ts-expect-error the mesh of the ground has no uv
  color: ({ mesh }) => Gpu.wgsl`vec3f(${mesh.uv}, 0.)`
})
Gpu.thing({
  each: world.chunks,
  // @ts-expect-error a field, but no mesh
  shape: "skin",
  color: () => Gpu.wgsl`vec3f(1.)`
})
// @ts-expect-error how far `corner` moves things decides what is left out
Gpu.thing({ shape: Gpu.box(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position}`, color: () => Gpu.wgsl`vec3f(1.)` })
Gpu.thing({
  shape: Gpu.box(),
  // @ts-expect-error `place` works on corners and not on pixels
  color: ({ place }) => Gpu.wgsl`${place}(vec3f(0.))`
})
// @ts-expect-error every eye is told what it sees
Gpu.picture({ given: world, sees: { camera: [cubes] }, show: world.camera })
Gpu.picture({ given: world, sees: { camera: [cubes, [smoke, ground], statue], sun: [] }, show: world.camera })
// @ts-expect-error a list in a list is one step in the order, and has none of its own
Gpu.picture({ given: world, sees: { camera: [[[smoke]]], sun: [] }, show: world.camera })
// @ts-expect-error a list is no image
Gpu.picture({ given: world, sees: { camera: [], sun: [] }, show: world.cubes })

const dots = Gpu.list({ at: "vec3f", heat: "f32" })
declare const small: Gpu.Loaded<Gpu.Given<{
  readonly camera: ReturnType<typeof Gpu.eye>; readonly heat: "f32"; readonly dots: typeof dots
}>>
// @ts-expect-error everything that is declared is given
Gpu.show(small, { camera: null, dots: null })
// @ts-expect-error a number is a number
Gpu.show(small, { camera: null, heat: "hot", dots: null })
// @ts-expect-error also one that is asked for before each frame
Gpu.show(small, { camera: null, heat: Effect.succeed("hot"), dots: null })
// @ts-expect-error nodes give rows and eyes, and no numbers
Gpu.show(small, { camera: Gpu.fromNodes, heat: Gpu.fromNodes, dots: Gpu.fromNodes })
Gpu.show(small, { camera: Gpu.fromNodes, heat: Effect.succeed(1), dots: Gpu.fromNodes })
// @ts-expect-error a picture has to be loaded before it is shown
Gpu.show(picture, {})

Gpu.row(world.cubes, { color: 0x3380e6, heat: 1 })
// @ts-expect-error a node says where a row stands, and nothing says how hot it is
Gpu.row(world.cubes, { color: 0x3380e6 })
// @ts-expect-error the rows have no such field
Gpu.row(world.cubes, { color: 0x3380e6, heat: 1, tint: 2 })
// @ts-expect-error an eye is no list
Gpu.row(world.camera, {})
Gpu.look(world.sun, { sun: [0.5, 1, 0.3], reach: 17 })
// @ts-expect-error a camera has a projection
Gpu.look(world.camera, { near: 1, far: 100 })
// @ts-expect-error a list does not look
Gpu.look(world.cubes, { sun: [0.5, 1, 0.3], reach: 17 })

const sprayed = Gpu.given({ dots })
const spray = { capacity: 100, lifetime: [10, 20], speed: [0.1, 0.2], size: [1, 0] } as const
Gpu.particles(sprayed.dots, { ...spray, rate: Effect.succeed(2), row: ({ size, ...at }) => ({ at, heat: size }) })
// @ts-expect-error a row has every field
Gpu.particles(sprayed.dots, { ...spray, row: at => ({ at }) })
// @ts-expect-error nobody says how a particle becomes a row
Gpu.particles(sprayed.dots, spray)

class Score extends Node.Service<Score>()("Score", { make: () => Draw2D.layer }) {}
class Both extends Node.Service<Both>()("Both", {
  make: Effect.fnUntraced(function*() {
    yield* Gpu.row(world.cubes, { color: 0x3380e6, heat: 1 })
    yield* Score.add("Score")
  })
}) {}
const both = Effect.scoped(Story.run(Browser.surface(Both, { size: "fill" })))
Effect.runPromise(Effect.provide(both, Gpu.layer))
// @ts-expect-error a canvas draws the plane, and nothing draws the world
Effect.runPromise(Effect.provide(both, Canvas.layer))
