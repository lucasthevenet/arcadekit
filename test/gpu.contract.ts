import { Effect, Schema } from "effect"
import { Scene } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"

// ---- A whole first game

const Cubes = Scene.simulation({ name: "Cubes", model: Schema.Struct({ time: Schema.Finite }) })
const CubesLogic = Cubes.logic({ init: () => ({ time: 0 }), step: $ => $.evolve({ time: t => t + $.dt }) })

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

const cubesView = (loaded: Gpu.Loaded<typeof world>) => Gpu.scene(CubesLogic).make({
  size: "fill",
  view: h => h.show("cubes", loaded.with(({ screen }) => ({
    camera: Camera3D.make({
      viewport: Viewport.make(...screen), eye: Vec3.make(0, 13, 21), target: Vec3.zero, near: 1, far: 100,
      projection: { kind: "perspective", fov: 0.9 }
    }),
    sun: { sun: [0.5, 1, 0.3], around: [0, 0, 0], reach: 17 },
    air: { color: "#8fb7ff", thick: 0.01 },
    time: h.lerp(model => model.time),
    noise: { width: 1, height: 1, data: new Uint8Array(4) },
    statue: null,
    cubes: Array.from({ length: 200 }, (_, i) => ({ at: [i % 20, 1, i / 20], turn: i, color: 0x3380e6, heat: 0 })),
    chunks: null,
    lamps: [{ id: "moon", at: [0, 9, 0], reach: 20, color: 0x99aaff }]
  })))
})
Effect.gen(function*() {
  const loaded = yield* Gpu.load(picture)
  yield* Browser.run(Browser.game(cubesView(loaded)), document.body, { actions: [] })
}).pipe(Effect.scoped)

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
// @ts-expect-error a list is no image
Gpu.picture({ given: world, sees: { camera: [], sun: [] }, show: world.cubes })

declare const small: Gpu.Loaded<Gpu.Given<{ readonly camera: ReturnType<typeof Gpu.eye>; readonly heat: "f32" }>>
// @ts-expect-error everything that is declared is given
small.with(() => ({ camera: null }))
// @ts-expect-error a number is a number
small.with(() => ({ camera: null, heat: "hot" }))
small.with(() => ({ camera: null, heat: 1 }))

Gpu.scene(CubesLogic).make({
  size: [320, 180],
  // @ts-expect-error a picture has to be loaded before it is shown
  view: h => h.show("cubes", picture)
})
