/**
 * Slow or wrong code. The numbers and letters in brackets are the findings against evolve-nodes in slow.ts and wrong.ts.
 *
 * 1. Refused by the types. Every `@ts-expect-error` is an error of api.ts.
 * 2. Compiles, and is refused by `load` or `check` with the line it stands in, before a player sees anything.
 * 3. Compiles and works, because the renderer does what the author did not think of.
 * 4. Compiles and is slow or looks wrong. Where the renderer can tell, `onReport` says so while you develop.
 */
import { Effect } from "effect"
import type { Camera3D } from "arcadekit/camera"
import * as Gpu from "./api.ts"
import noise from "./noise.wgsl"

interface Car { readonly id: number; readonly x: number; readonly kind: string }
declare const h: Gpu.Handle & {
  readonly between: <A, B>(read: (model: { readonly cars: readonly Car[] }) => A, mix: (was: A, now: A, share: number) => B) => B
}
declare const camera: Camera3D.Camera
declare const cars: readonly Car[]
declare const seconds: number
declare const device: GPUDevice
declare const encoder: GPUCommandEncoder
declare const form: Gpu.MeshData<{ position: "vec3f"; uv: "vec2f" }>
declare const paper: Gpu.Pixels

const kinds = Gpu.list(
  { near: Gpu.mesh({ position: "vec3f", uv: "vec2f" }), skin: Gpu.image({ size: [512, 512] }) },
  (kind: { readonly id: string }) => ({ near: kind.id ? form : null, skin: paper })
)
const world = Gpu.given({
  camera: Gpu.eye(), sun: Gpu.eye({ size: [2048, 2048] }), seconds: "f32", kinds,
  cars: Gpu.list({ at: "vec3f", kind: Gpu.of(kinds), hue: "color" }, ({ x, kind }: Car) => ({ at: [x, 0, 0], kind, hue: 0xff0000 })),
  lamps: Gpu.list({ at: "vec3f", reach: "f32" }),
  spots: Gpu.list({ at: "vec3f" })
})
const hall = Gpu.given({ camera: Gpu.eye(), doors: Gpu.list({ at: "vec3f", beyond: Gpu.eye() }) })
const traffic = Gpu.thing({ each: world.cars, shape: "kind.near", color: ({ each }) => Gpu.wgsl`${each.hue}` })
const picture = Gpu.picture({ given: world, sees: { camera: [traffic], sun: [traffic] }, show: world.camera })
declare const loaded: Gpu.Loaded<typeof world>
const given = { camera, sun: null, seconds, kinds: [], cars, lamps: [], spots: [] } satisfies Gpu.Data<typeof world>

// ======== 1. Refused by the types

// ---- the seam between the shader and TypeScript

// @ts-expect-error A field that no row has. In a .wgsl file this was a wrong name that nobody saw.
Gpu.thing({ each: world.cars, shape: "kind.near", color: ({ each }) => Gpu.wgsl`${each.hew}` })
// @ts-expect-error The mesh has no normals.
Gpu.thing({ each: world.cars, shape: "kind.near", color: ({ mesh }) => Gpu.wgsl`${mesh.normal}` })
// @ts-expect-error A kind has no mesh of that name.
Gpu.thing({ each: world.cars, shape: "kind.far", color: () => Gpu.wgsl`vec3f(1.)` })
// @ts-expect-error A number of the game that `given` does not name. It would have been a constant for ever.
Gpu.wgsl`${{ seconds }}`
// @ts-expect-error The same number without braces. A judge found that the first draft let it through, frozen for ever.
Gpu.wgsl`sin(${seconds})`
// @ts-expect-error A string would be a name that nobody checks.
Gpu.wgsl`${"camera"}(uv)`
// @ts-expect-error [N] A mesh that nothing can place, because it has no `position`.
Gpu.mesh({ uv: "vec2f" })
// @ts-expect-error A buffer of its own. The view hands over numbers, and there is no other way in.
Gpu.wgsl`${device.createBuffer({ size: 4, usage: 8 })}`
// @ts-expect-error The eye does not declare that things may leave something else on it.
Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`${world.camera.set.wet} = 1.; return vec3f(1.);` })
// @ts-expect-error What does not let light through cannot see what is behind it.
Gpu.thing({ shape: Gpu.box(), color: ({ behind, uv }) => Gpu.wgsl`${behind}(${uv}).rgb` })
// @ts-expect-error A corner that moves has to say how far, or it would vanish at the rim of the screen.
Gpu.thing({ shape: Gpu.box(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} * 9.`, color: () => Gpu.wgsl`vec3f(1.)` })
// @ts-expect-error A light has to say how far it shines. Without it every pixel would ask every lamp.
Gpu.sum(world.spots, ({ each }) => Gpu.wgsl`${each.at}`)

// ---- nothing is made, recorded or chosen in the view

// @ts-expect-error [2, 12] A picture that was not loaded. This also refuses every one that is declared in the view.
h.show("street", picture.with(() => given))
// @ts-expect-error Loading is an Effect, so it cannot be done on the way.
h.show("street", Gpu.load(picture))
// @ts-expect-error The view gives numbers, not a function that draws.
loaded.with(() => (pass: GPURenderPassEncoder) => pass.draw(3))
// @ts-expect-error There is no encoder to reach.
traffic.record(encoder)
// @ts-expect-error The numbers are ready when the picture is painted.
loaded.with(() => Promise.resolve(given))
// @ts-expect-error The device belongs to the renderer.
Gpu.configure({ init: { adapter: undefined } })
// @ts-expect-error So does the moment before it paints.
Gpu.configure({ beforeRender: () => {} })

// ---- everything is given, and everybody sees something

// @ts-expect-error Something is missing. `null` says that it is left out on purpose.
loaded.with(() => ({ camera, seconds, cars }))
// @ts-expect-error [A] An eye that nobody told what it sees.
Gpu.picture({ given: world, sees: { camera: [traffic] }, show: world.camera })
// @ts-expect-error An eye that each door has, and nobody told what is seen through it.
Gpu.picture({ given: hall, sees: { camera: [] }, show: hall.camera })
// @ts-expect-error A door says what is seen through it, or `null`. It cannot be taken from another list by a number.
Gpu.list({ beyond: Gpu.eye() }, () => ({}))
// @ts-expect-error A grid is as large as it says, and its numbers have names. A step that sets another one is refused.
Gpu.grid({ name: "snow", size: [64, 64], fields: { deep: "f32" }, step: ({ each }) => Gpu.wgsl`${each.depth} = 1.;` })
// @ts-expect-error A list wants the things of the game, and `from` makes the rows.
loaded.with(() => ({ ...given, cars: [{ at: [0, 0, 0], hue: 1 }] }))
// @ts-expect-error A list has no size to ask for, and so none that can be too small.
Gpu.list({ at: "vec3f" }, 5000)
// @ts-expect-error Images of rows lie in one stack, so all have one size, whatever the files have.
Gpu.list({ skin: Gpu.image() })
// @ts-expect-error [O] A loose image in a list of packed ones. They cannot lie in one stack.
Gpu.list({ skin: Gpu.image({ size: [512, 512], packed: true }) }, () => ({ skin: paper }))
// @ts-expect-error A swarm is owned by rows, or nobody would know when it ends.
Gpu.swarm({ count: 100_000, fields: { at: "vec3f" }, start: () => Gpu.wgsl`` })

// ======== 2. Refused by `load`, and by `check` in a test

/** WGSL that does not fit: `vec3f` and `vec2f`. The error names this line, because the renderer knows where it was read. */
export const mixed = Gpu.wgsl`${world.camera.at} + vec2f(1.)`
/** A function that the file does not have. */
export const missing = Gpu.from(noise, "hash34")
/** `each` of one thing carried off and used in another. */
let stolen: Gpu.Hole | undefined
Gpu.thing({ each: world.cars, shape: "kind.near", color: ({ each }) => Gpu.wgsl`${stolen = each.hue}` })
export const lost = Gpu.sky(() => Gpu.wgsl`${stolen!}`)
/** One test finds all of these without a screen. */
export const test = Effect.runPromise(Gpu.check(picture))

// ======== 3. Works, because the renderer does it

export const works = {
  /** [1, 14, 17] `sun` reads only the corners of the cars. A new `seconds` in `color` does not paint it again. */
  mapThatRests: Gpu.thing({
    each: world.cars, shape: "kind.near", color: ({ each }) => Gpu.wgsl`${each.hue} * sin(${world.seconds})`
  }),
  /** [3, 4, 5] 500 statues of the same words become rows of one. There are no passes to write, so there is none too many. */
  statues: Array.from({ length: 500 }, () => Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })),
  /** [6] One look at the grid of lamps for each pixel, whatever their number. */
  lamps: Gpu.sum(world.lamps, ({ each, at }) => Gpu.wgsl`vec3f(max(1. - distance(${at}, ${each.at}) / ${each.reach}, 0.))`),
  /** [8, 9] The smaller copies are filled once, after the last thing, and only because this reads them. */
  blurred: Gpu.paint({ name: "soft", color: ({ uv }) => Gpu.wgsl`${world.camera.blurred}(${uv}, 40.)` }),
  /** [C, D, 15] `before` is last picture's, always, and there is nothing to swap. */
  trail: Gpu.paint({ name: "trail", color: ({ uv, before }) => Gpu.wgsl`max(${world.camera}(${uv}), ${before}(${uv}) * .95)` }),
  /** [E] Smoke reads how far the wall behind it is, while it is painted onto the same image. */
  smoke: Gpu.thing({
    shape: Gpu.square(), faces: "eye", blend: "over",
    color: ({ uv, away, behind }) => Gpu.wgsl`vec4f(vec3f(.5), clamp(${behind.distance}(${uv}) - ${away}, 0., 1.))`
  }),
  /** [11] The list is new and 99,999 rows are not. Only the car that has moved goes up. */
  oneMoved: loaded.with(() => ({ ...given, cars: cars.map(car => car.id === 7 ? { ...car, x: seconds } : car) })),
  /** [13] What is not given for a while is kept for some seconds, as long as there is memory. */
  muzzle: loaded.with(() => ({ ...given, kinds: seconds % 1 < 0.1 ? [{ id: "flash" }] : [] })),
  /** [H, K] Off and on. Without a sun nothing throws a shadow, and it is there again when it is given again. */
  noSun: loaded.with(() => ({ ...given, sun: null })),
  /** A mesh of any size. One with more than 65,535 corners goes up as it is, with larger indices. */
  large: Gpu.mesh({ position: "vec3f" }, { position: new Float32Array(3 * 90_000), indices: new Uint32Array(3) }),
  /** An image read where only some pixels get to. The renderer picks its size so that this is allowed. */
  sometimes: Gpu.sky(({ way }) => Gpu.wgsl`
    if (${way}.y > 0.) { return ${world.camera.blurred}(${way}.xy, 8.).rgb; }
    return vec3f(0.);`),
  /** [I] What stands still has no motion, and a new key has no past. */
  cut: h.show(`street ${seconds > 5}`, loaded.with(() => given))
}
// [10] Sprites with two images in turn: `list` with `image({ size })` is one thing, however often the image changes.
// [B, F, J, L, M, O] Clearing, attachments, who paints first, the way depth is compared, how many groups are sent off and
// what a texture can be: there is no word for any of these in the API. [G] No array is handed over to be filled.
// A lost device: everything comes back in the next picture, because everything is given in every picture.

// ======== 4. Still slow or wrong

/** [7] 360 shaders, because each number is another text. `constant` has to be asked for, and it is reported at `load`: "360
 *  shaders from this line, make it a field." */
export const hues = Array.from({ length: 360 }, (_, hue) =>
  Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(${Gpu.constant(hue / 360)}, 0., 0.)` }))
/** [16] Twelve images as large as the screen. Each has a time in the report, under its name. */
export const layers = Array.from({ length: 12 }, (_, i) =>
  Gpu.paint({ name: `layer ${i}`, color: ({ uv }) => Gpu.wgsl`${world.camera}(${uv}) * ${Gpu.constant(i)}` }))
/** `from` reads something else than its thing, and old rows keep the old number. Now and then the renderer asks a few
 *  rows again while you develop and reports the first that differs. */
export const impure = Gpu.list({ at: "vec3f" }, (car: Car) => ({ at: [car.x + seconds, 0, 0] }))
/** Every car is a new object in every picture, so every one goes up. Reported from 10,000 rows on, with `glide` as the cure. */
export const allNew = loaded.with(() => ({ ...given, cars: cars.map(car => ({ ...car })) }))
/** The cure. Rows go up once for each tick, and only those that have moved. */
export const glides = loaded.with(() => ({ ...given, cars: h.between(m => m.cars, Gpu.glide) }))
/** Moves further than it says and vanishes at the rim of the screen. Reported: the renderer checks some corners. */
export const wild = Gpu.thing({
  shape: Gpu.box(), moves: 0.1,
  corner: ({ mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) + vec3f(0., 50. * sin(${world.seconds}), 0.)`,
  color: () => Gpu.wgsl`vec3f(1.)`
})
