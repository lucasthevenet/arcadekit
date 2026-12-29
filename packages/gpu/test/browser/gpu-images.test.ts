/** Images, light and nodes in pictures of `@arcadekit/gpu`, read back as pixels from a real WebGPU device. */
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Node, Node3D } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import {
  above, apart, bitmap, blue, census, facing, green, hex, painted,
  play, red, room, screen, Shot, shown, white, field
} from "./gpu-pictures.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

// ---- Images and light

it.live("Gpu shows an image upright, as light, and as squares, tiles or numbers when it is told to", () => Effect.gen(function*() {
  const four = bitmap(2, 2, (x, y) => y ? x ? 0x808080 : blue : x ? green : red)
  const wall = Gpu.given({
    camera: Gpu.eye(), soft: Gpu.image(), hard: Gpu.image({ pixels: true }), tiles: Gpu.image({ pixels: true, tiles: true }),
    numbers: Gpu.image({ pixels: true, numbers: true }), which: "u32"
  })
  const thing = Gpu.thing({
    shape: Gpu.square(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} * 2.`, moves: 1,
    color: ({ mesh }) => Gpu.wgsl`
      switch ${wall.which} {
        case 0u: { return ${wall.hard}(${mesh.uv}).rgb; }
        case 1u: { return ${wall.soft}(${mesh.uv}).rgb; }
        case 2u: { return ${wall.tiles}(${mesh.uv} * 2.).rgb; }
        case 3u: { return ${wall.numbers}(${mesh.uv}).rgb; }
        default: { return ${wall.hard.pixel}(vec2u(0, 1)).rgb * ${wall.hard.size}.x * .5; }
      }`
  })
  const game = yield* play(Gpu.picture({ given: wall, sees: { camera: [thing] }, show: wall.camera }))
  const data = { camera: facing(), soft: four, hard: four, tiles: four, numbers: four }
  yield* game.ready({ ...data, which: 9 })
  const corners = (shot: Shot) => [[0.4, 0.2], [0.6, 0.2], [0.4, 0.8], [0.6, 0.8]].map(([x, y]) => shot.hex(x!, y!))
  const plain = ["ff0000", "00ff00", "0000ff", "808080"], shots = [0, 1, 2, 3, 4].map(which => game.show({ ...data, which }))
  expect(corners(shots[0]!)).toEqual(plain)
  expect(shots[0]!.hex(0.49, 0.2)).toBe("ff0000")
  // Between the pixels it blends as light does.
  expect(shots[1]!.at(0.5, 0.05).map(n => Math.abs(n - 188) < 12 || n === 0)).toEqual([true, true, true])
  expect(shots[1]!.hex(0.1, 0.5)).toBe("000000")
  expect([0.25, 0.42, 0.58, 0.75].map(x => shots[2]!.hex(x, 0.1))).toEqual(["ff0000", "00ff00", "ff0000", "00ff00"])
  // Half as a number is brighter on the screen than half of what a screen shows.
  expect(corners(shots[3]!)).toEqual(["ff0000", "00ff00", "0000ff", "bcbcbc"])
  expect(corners(shots[4]!)).toEqual(Array(4).fill("0000ff"))
  // Another object is another image, of another size too.
  expect(corners(game.show({ ...data, which: 0, hard: bitmap(1, 1, () => green) }))).toEqual(Array(4).fill("00ff00"))
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows a file of the assets as it shows the same pixels from the game", () => Effect.gen(function*() {
  const wall = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }), one: Gpu.image({ pixels: true }),
    cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [4, 4] }) })
  })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const alone = Gpu.thing({ shape: Gpu.square(), color: ({ mesh }) => Gpu.wgsl`${wall.one}(${mesh.uv}).rgb` })
  const color = (x: number, y: number) => y ? x ? 0x808080 : blue : x ? green : red
  const file = document.createElement("canvas"), ink = file.getContext("2d")!
  file.width = file.height = 2
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
    ink.fillStyle = `#${hex(color(x, y))}`
    ink.fillRect(x, y, 1, 1)
  }
  const picture = Gpu.picture({ given: wall, sees: { camera: [alone, card] }, show: wall.camera })
  const loaded = yield* Gpu.load(picture)
  let from: "file" | "game" = "file"
  const Page = room(Effect.gen(function*() {
    const image = yield* Node.load(Asset.texture(file.toDataURL()))
    // Until it is there, the picture shows one that the game has made.
    const skin = Effect.map(image, image => from === "file" && image || bitmap(2, 2, from === "file" ? () => 0 : color))
    yield* Gpu.show(loaded, { camera: facing(2), one: skin, cards: Effect.map(skin, skin => [{ at: [1.2, 0, 0], skin }]) })
  }))
  const element = yield* stage, canvas = () => element.querySelector("canvas")!
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: screen }), element), Gpu.layer)
  let shot: Shot | undefined
  yield* presentUntil(handle, () => {
    if (painted(canvas())) shot = Shot.of(canvas())
    return shot !== undefined && shot.hex(0.45, 0.3) !== "000000"
  })
  const corners = [[0.45, 0.3], [0.55, 0.3], [0.45, 0.7], [0.55, 0.7]].map(([x, y]) => shot!.hex(x!, y!))
  expect(corners).toEqual(["ff0000", "00ff00", "0000ff", "808080"])
  from = "game"
  present(handle, 16)
  expect(apart(shot!, Shot.of(canvas()))).toBe(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu makes smaller sizes of an image, so from afar it is as bright as from near", () => Effect.gen(function*() {
  // Squares of two by two. Sixteen of them fall on one pixel, whose middle is the middle of a square.
  const checks = bitmap(64, 64, (x, y) => ((x + 1 >> 1) + (y + 1 >> 1)) % 2 ? white : 0)
  const wall = Gpu.given({
    camera: Gpu.eye(), soft: Gpu.image(), hard: Gpu.image({ pixels: true }),
    cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [32, 32] }) })
  })
  const board = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const picture = (color: Gpu.Image) => Gpu.picture({
    given: wall, show: wall.camera,
    sees: { camera: [board, Gpu.thing({ shape: Gpu.square(), color: ({ mesh }) => Gpu.wgsl`${color}(${mesh.uv}).rgb` })] }
  })
  const data = { camera: facing(8), soft: checks, hard: checks, cards: [{ at: [2, 0, 0], skin: checks }] as const }
  const soft = yield* (yield* play(picture(wall.soft))).ready(data)
  // Half of the light of white. A row's image was scaled down to half its size on top of that.
  for (const x of [0.5, 0.5 + 2 / 12]) for (const n of soft.at(x, 0.5)) expect(Math.abs(n - 188)).toBeLessThan(4)
  const hard = yield* (yield* play(picture(wall.hard))).ready(data)
  expect(["000000", "ffffff"]).toContain(hard.hex(0.5, 0.5))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu keeps the images of a list in one array, which grows, and rows with the same one share it", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [64, 64], pixels: true }) }) })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const all = census(), game = yield* play(Gpu.picture({ given: wall, sees: { camera: [card] }, show: wall.camera })), camera = facing(8)
  yield* game.ready({ camera, cards: [] })
  const before = all.bytes, tint = (i: number) => (i * 40) << 16 | (255 - i * 40) << 8 | (i % 2) * 255
  // Some have another size, and are scaled.
  const cards = Array.from({ length: 7 }, (_, i) => ({
    id: i, at: [i - 3, 0, 0] as const, skin: bitmap(i % 3 ? 64 : 5, i % 3 ? 64 : 160, () => tint(i))
  }))
  const seen = (shot: Shot, count: number) => Array.from({ length: count }, (_, i) => shot.hex(0.5 + (i - 3) / 12, 0.5))
  for (const count of [1, 2, 3, 5, 7]) {
    expect(seen(game.show({ camera, cards: cards.slice(0, count) }), 7)).toEqual(Array.from({ length: 7 }, (_, i) => hex(i < count ? tint(i) : 0)))
  }
  const layer = 64 * 64 * 4
  expect(all.bytes - before).toBeGreaterThan(7 * layer)
  expect(all.bytes - before).toBeLessThan(8 * layer + 2000)
  // A row that takes the image of another, and two that change places.
  const mixed = [0, 4, 3, 2]
  expect(seen(game.show({ camera, cards: mixed.map((skin, i) => ({ ...cards[i]!, skin: cards[skin]!.skin })) }), 4)).toEqual(mixed.map(i => hex(tint(i))))
  const same = Array.from({ length: 300 }, (_, i) => ({ id: i, at: [i % 7 - 3, 0, 0] as const, skin: cards[2]!.skin }))
  expect(seen(game.show({ camera, cards: same }), 7)).toEqual(Array(7).fill(hex(tint(2))))
  expect(all.bytes - before).toBeLessThan(8 * layer + 40_000)
  for (let i = 0; i < 70; i++) game.show({ camera, cards: null })
  expect(all.bytes - before).toBeLessThan(2 * layer)
  expect(seen(game.show({ camera, cards }), 7)).toEqual(cards.map((_, i) => hex(tint(i))))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu paints what lets light through far to near, from both sides, and it hides nothing", () => Effect.gen(function*() {
  const shop = Gpu.given({
    camera: Gpu.eye(), panes: Gpu.list({ at: "vec3f", color: "color" }), boxes: Gpu.list({ at: "vec3f", color: "color" }), light: "f32"
  })
  const both = { each: shop.panes, shape: Gpu.square(), sides: "both" } as const
  const pane = Gpu.thing({ ...both, blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
  const flare = Gpu.thing({ ...both, blend: "add", color: () => Gpu.wgsl`vec4f(0., 0., ${shop.light}, 1.)` })
  const shade = Gpu.thing({ ...both, blend: "multiply", color: () => Gpu.wgsl`vec4f(.5, 1., 1., ${shop.light})` })
  const box = Gpu.thing({ each: shop.boxes, shape: Gpu.box(0.5), color: ({ each }) => Gpu.wgsl`${each.color}` })
  const picture = (...things: readonly Gpu.Thing[]) => Gpu.picture({ given: shop, sees: { camera: things }, show: shop.camera })
  const game = yield* play(picture(pane, box))
  const panes = [{ id: 1, at: [0, 0, 0], color: green }, { id: 2, at: [0, 0, 1], color: blue }, { id: 3, at: [0, 0, -1], color: red }] as const
  const none = { boxes: [], light: 0 }, front = facing(4), back = facing(4, -10), middle = (shot: Shot) => shot.at(0.5, 0.5)
  yield* game.ready({ camera: null, panes, ...none })
  const [half, quarter, eighth] = [shown(0.5), shown(0.25), shown(0.125)]
  const near = (a: readonly number[], b: readonly number[]) => expect(a.map((n, i) => Math.abs(n - b[i]!) < 3 || [a, b])).toEqual([true, true, true])
  near(middle(game.show({ camera: front, panes, ...none })), [eighth, quarter, half])
  near(middle(game.show({ camera: back, panes, ...none })), [half, quarter, eighth])
  // In whatever order the rows come, and when one moves through the others.
  near(middle(game.show({ camera: back, panes: panes.toReversed(), ...none })), [half, quarter, eighth])
  near(middle(game.show({ camera: front, panes: [{ ...panes[2], at: [0, 0, 2] }, panes[0], panes[1]], ...none })), [half, eighth, quarter])
  // A box in the middle hides what is behind it, and is behind the rest, although the panes were painted at once.
  near(middle(game.show({ camera: front, panes, boxes: [{ at: [0, 0, 0.3], color: white }], light: 0 })), [half, half, 255])
  // The normal of what is seen from both sides faces the eye.
  const sheet = Gpu.thing({ ...both, color: ({ normal }) => Gpu.wgsl`${normal} * .5 + .5` })
  const sheets = yield* play(picture(sheet)), one = { panes: [panes[0]], ...none }
  near(middle(yield* sheets.ready({ camera: front, ...one })), [half, half, 255])
  near(middle(sheets.show({ camera: back, ...one })), [half, half, 0])
  // Light in front of a pane shines over it, although the eye sees the lights first.
  const later = Gpu.thing({ each: shop.boxes, shape: Gpu.square(), blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
  const first = yield* play(picture(flare, later))
  near(middle(yield* first.ready({ camera: front, panes: [panes[1]], boxes: [{ at: [0, 0, 0], color: green }], light: 0.5 })), [0, half, half])
  // Light adds to what is behind it and shade takes some away, and neither covers it.
  const lamps = yield* play(picture(box, flare, shade)), boxes = [{ at: [0, 0, -1], color: 0x808080 }] as const
  const flat = { camera: front, panes: [panes[0]], boxes }, gray = 0.2158605
  yield* lamps.ready({ ...flat, light: 0.1 })
  near(middle(lamps.show({ ...flat, light: 0 })), [128, 128, 128])
  near(middle(lamps.show({ ...flat, light: 0.5 })), [shown(gray * 0.75), 128, shown(gray + 0.5)])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu cuts holes into a thing and into its shadow, and lets light through what is see-through", () => Effect.gen(function*() {
  const hall = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [128, 128] }), sheets: Gpu.list({ at: "vec3f" }), panes: Gpu.list({ at: "vec3f" })
  })
  const flat = {
    shape: Gpu.square(), sides: "both", moves: 1,
    corner: ({ mesh, place }: { readonly mesh: { readonly position: Gpu.Value }; readonly place: Gpu.Hole }) =>
      Gpu.wgsl`${place}(${mesh.position}.xzy)`
  } as const
  const floor = Gpu.thing({ shape: Gpu.box([12, 0.1, 8]), color: ({ at, normal }) => Gpu.wgsl`vec3f(${hall.sun.lit}(${at}, ${normal}))` })
  // A sheet of 1 by 1 whose left half is a hole.
  const sheet = Gpu.thing({
    each: hall.sheets, ...flat, holes: ({ mesh }) => Gpu.wgsl`${mesh.uv}.x < .5`, color: () => Gpu.wgsl`vec3f(1., 0., 0.)`
  })
  const pane = Gpu.thing({ each: hall.panes, blend: "over", ...flat, color: () => Gpu.wgsl`vec4f(0., 0., 1., .5)` })
  const game = yield* play(Gpu.picture({ given: hall, sees: { camera: [floor, sheet, pane], sun: [floor, sheet, pane] }, show: hall.camera }))
  // The light comes from the upper left, so a shadow falls two units to the right of what throws it.
  const data = {
    camera: above(8), sun: { sun: [-1, 1, 0], around: [0, 0, 0], reach: 6 }, sheets: [{ at: [-3, 2, 0] }], panes: [{ at: [2, 2, 0] }]
  } as const
  yield* game.ready({ ...data, camera: null })
  const shot = game.show(data), place = (x: number) => shot.hex(0.5 + x / 12, 0.5)
  expect([place(-3.25), place(-2.75)]).toEqual(["ffffff", "ff0000"])
  expect([place(-1.5), place(-0.95)]).toEqual(["ffffff", "000000"])
  expect(shot.at(0.5 + 2 / 12, 0.5)[2]).toBe(255)
  expect(place(4)).toBe("ffffff")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu lets bright things glow, and never shows more than a screen can", () => Effect.gen(function*() {
  const sky = Gpu.given({ camera: Gpu.eye(), light: "f32" })
  const lamp = Gpu.thing({ shape: Gpu.box(0.5), color: () => Gpu.wgsl`vec3f(1., .5, .25) * ${sky.light}` })
  const picture = (show: Gpu.Image) => Gpu.picture({ given: sky, sees: { camera: [lamp] }, show })
  const plain = yield* play(picture(sky.camera)), glowing = yield* play(picture(Gpu.glow(sky.camera)))
  const strong = yield* play(picture(Gpu.glow(sky.camera, 3)))
  // Red where the light is more than a screen can show, and green where there is some.
  const checked = Gpu.glow(sky.camera, 3), check = Gpu.paint({
    name: "check", color: ({ uv }) => Gpu.wgsl`let c = ${checked}(${uv}).rgb; return vec4f(f32(any(c > vec3f(1.))), f32(any(c > vec3f(.01))), 0., 1.);`
  })
  const checking = yield* play(picture(check)), camera = facing(4)
  for (const game of [plain, glowing, strong, checking]) yield* game.ready({ camera: null, light: 0 })
  const beside = [0.62, 0.5] as const, dark = { camera, light: 0.5 }, bright = { camera, light: 20 }
  expect(plain.show(bright).hex(0.5, 0.5)).toBe("ffffff")
  expect(plain.show(bright).at(...beside)).toEqual([0, 0, 0])
  const halo = glowing.show(bright)
  expect(halo.at(...beside)[0]).toBeGreaterThan(20)
  expect(halo.at(...beside)[0]).toBeGreaterThan(halo.at(0.75, 0.5)[0]!)
  expect(halo.at(0.75, 0.5)[0]).toBeGreaterThan(halo.at(0.95, 0.5)[0]!)
  expect(strong.show(bright).at(...beside)[0]).toBeGreaterThan(halo.at(...beside)[0]!)
  const checks = checking.show(bright)
  expect([checks.hex(0.5, 0.5), checks.hex(...beside)]).toEqual(["00ff00", "00ff00"])
  expect(Array.from(checks.data).some((n, i) => i % 4 === 0 && n > 0)).toBe(false)
  // What is not bright stays as it is.
  expect(apart(glowing.show(dark), plain.show(dark), 1)).toBe(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows nothing where the page gives null", () => Effect.gen(function*() {
  const solid = { position: "vec3f" } as const
  const plate = (y: number): Gpu.MeshData<typeof solid> => ({
    position: new Float32Array([-1, y - 0.4, 0, 1, y - 0.4, 0, 1, y + 0.4, 0, -1, y + 0.4, 0]), indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  })
  const room = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [64, 64] }), statue: Gpu.mesh(solid), dots: Gpu.list({ at: "vec3f" }),
    plates: Gpu.list({ at: "vec3f", form: Gpu.mesh(solid) })
  })
  const lit = ({ at, normal }: { readonly at: Gpu.Value; readonly normal: Gpu.Value }) => Gpu.wgsl`vec3f(${room.sun.lit}(${at}, ${normal}))`
  const things = [
    Gpu.thing({ shape: room.statue, color: lit }), Gpu.thing({ each: room.dots, shape: Gpu.box(0.8), color: lit }),
    Gpu.thing({ each: room.plates, shape: "form", color: lit })
  ]
  const picture = Gpu.picture({ given: room, sees: { camera: things, sun: things }, show: room.camera })
  const game = yield* play(picture, { settings: { background: 0x102030 } })
  const full = { camera: facing(6), sun: null, statue: plate(2), dots: [{ at: [0, 0, 0] }], plates: [{ at: [0, 0, 0], form: plate(-2) }] } as const
  const seen = (shot: Shot) => [1 / 6, 1 / 2, 5 / 6].map(y => shot.hex(0.5, y)), no = "102030", yes = "ffffff"
  expect(seen(yield* game.ready({ camera: null, sun: null, statue: null, dots: null, plates: null }))).toEqual([no, no, no])
  // Without a sun there is no shadow.
  expect(seen(game.show(full))).toEqual([yes, yes, yes])
  expect(seen(game.show({ ...full, statue: null }))).toEqual([no, yes, yes])
  expect(seen(game.show({ ...full, dots: null }))).toEqual([yes, no, yes])
  expect(seen(game.show({ ...full, plates: [{ at: [0, 0, 0], form: null }] }))).toEqual([yes, yes, no])
  expect(seen(game.show({ ...full, plates: null }))).toEqual([yes, yes, no])
  // A sun from behind puts all of it in the dark.
  expect(seen(game.show({ ...full, sun: { sun: [0, 0, -1], around: [0, 0, 0], reach: 4 } }))[1]).toBe("000000")
  expect(seen(game.show({ ...full, camera: null }))).toEqual([no, no, no])
  expect(seen(game.show(full))).toEqual([yes, yes, yes])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- What nodes give

const bay = Gpu.given({
  camera: Gpu.eye({ edges: "hard" }), sun: Gpu.eye({ size: [64, 64] }),
  boats: Gpu.list({ at: "vec3f", turn: "quat", size: "vec3f", color: "color" }), posts: Gpu.list({ at: "vec3f", turn: "angle", color: "color" })
})
const paintOf = (each: { readonly color: Gpu.Value<"color"> }) => Gpu.wgsl`${each.color}`
const boat = Gpu.thing({ each: bay.boats, shape: Gpu.box(), color: ({ each }) => paintOf(each) })
const post = Gpu.thing({ each: bay.posts, shape: Gpu.box(), color: ({ each }) => paintOf(each) })
const bayPicture = Gpu.picture({ given: bay, sees: { camera: [boat, post], sun: [boat, post] }, show: bay.camera })
const fromAll = { camera: Gpu.fromNodes, sun: Gpu.fromNodes, boats: Gpu.fromNodes, posts: Gpu.fromNodes }
const down = Quat.fromAxisAngle(Vec3.unitX, -Math.PI / 2), left = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
const wide = { near: 1, far: 100, projection: { kind: "orthographic", height: 8 } } as const

/** A page of nodes that is ticked and painted by hand. */
const page = <R>(make: (loaded: Gpu.Loaded<typeof bay>) => Effect.Effect<void, never, R>) => Effect.gen(function*() {
  const loaded = yield* Gpu.load(bayPicture), element = yield* stage, canvas = () => element.querySelector("canvas")!
  const handle = yield* Browser.attach(Browser.surface(room(make(loaded)), { size: screen }), element)
  let shot: Shot | undefined
  const paint = () => {
    const before = painted(canvas())
    present(handle)
    if (painted(canvas()) > before) shot = Shot.of(canvas())
  }
  return {
    handle, paint, canvas,
    ready: presentUntil(handle, () => {
      if (painted(canvas())) shot = Shot.of(canvas())
      return shot !== undefined
    }),
    /** The color at a place of the bay, of which 12 by 8 can be seen. */
    see: (x: number, z: number) => shot!.hex(0.5 + x / 12, 0.5 + z / 8)
  }
}).pipe(Effect.provide(Gpu.layer))

it.live("Gpu puts the row of a node where the node is, and takes it away with the node", () => Effect.gen(function*() {
  let turned = false, sunk = false, tint = red
  class Flag extends Node.Service<Flag>()("Flag", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 2, y: 0, z: 0 })
    yield* Gpu.row(bay.posts, { color: blue })
  }) }) {}
  class Boat extends Node.Service<Boat>()("Boat", { make: Effect.fnUntraced(function*() {
    const place = yield* Node3D.place({ x: 1, y: 0, z: 1 })
    yield* Node.process(Effect.suspend(() => place.update(pose => ({ ...pose, rotation: turned ? left : Quat.identity }))))
    // As seen from the boat, so it goes around with it.
    yield* Gpu.row(bay.boats, { at: [0, 0, 1], size: [3, 1, 0.5], color: Effect.sync(() => tint) })
    yield* Flag.add("Flag")
  }) }) {}
  const { handle, paint, ready, see, canvas } = yield* page(loaded => Effect.gen(function*() {
    const boats = yield* Node.group("Boats", Boat)
    yield* boats.spawn()
    yield* Node.process(Effect.suspend(() => sunk ? boats.free() : Effect.void))
    yield* Gpu.show(loaded, { ...fromAll, camera: above(8) })
  }))
  yield* ready
  expect([see(1, 2), see(2.2, 2), see(3, 1), see(1, 1)]).toEqual(["ff0000", "ff0000", "0000ff", "000000"])
  const still = painted(canvas())
  yield* handle.tick
  paint()
  expect(painted(canvas())).toBe(still)
  tint = green
  paint()
  expect(see(1, 2)).toBe("00ff00")
  turned = true
  yield* handle.tick
  paint()
  // A quarter turn to the left: what was to the right is ahead, and what was behind is to the right.
  expect([see(2, 1), see(2, 2.2), see(1, -1), see(1, 2), see(3, 1)]).toEqual(["00ff00", "00ff00", "0000ff", "000000", "000000"])
  sunk = true
  yield* handle.tick
  paint()
  expect([see(2, 1), see(1, -1)]).toEqual(["000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu looks from the first node that says so, along -z of it or at its target, and from the next one after it", () => Effect.gen(function*() {
  let gone = 0
  const eye = (at: Node3D.At, target?: Vec3.Vec3) => {
    class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
      yield* Node3D.place(at)
      yield* Gpu.look(bay.camera, { ...wide, ...target && { target } })
    }) }) {}
    return Eye
  }
  const One = eye({ x: 3, y: 20, z: 0, rotation: down }), Two = eye({ x: 0, y: 0, z: 20 }, Vec3.zero)
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts: [{ at: [3, 0, 2], turn: 0, color: red }, { at: [0, 3, 0], turn: 0, color: green }] })
    const ones = yield* Node.group("Ones", One), twos = yield* Node.group("Twos", Two)
    yield* ones.spawn()
    yield* twos.spawn()
    yield* Node.process(Effect.suspend(() => gone > 0 ? ones.free() : Effect.void))
    yield* Node.process(Effect.suspend(() => gone > 1 ? twos.free() : Effect.void))
  }))
  yield* ready
  expect([see(0, 2), see(-3, 0)]).toEqual(["ff0000", "00ff00"])
  gone = 1
  yield* handle.tick
  paint()
  expect([see(3, 0), see(0, -3), see(0, 2)]).toEqual(["ff0000", "00ff00", "000000"])
  // An eye that nobody has sees nothing.
  gone = 2
  yield* handle.tick
  paint()
  expect([see(3, 0), see(0, -3)]).toEqual(["000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu looks straight down at a target, and straight up", () => Effect.gen(function*() {
  let gone = false
  const eye = (y: number) => {
    class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
      yield* Node3D.place({ x: 1, y, z: 0 })
      yield* Gpu.look(bay.camera, { ...wide, target: [1, 0, 0] })
    }) }) {}
    return Eye
  }
  const Above = eye(20), Below = eye(-20)
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts: [{ at: [3, 0, 2], turn: 0, color: red }, { at: [1, 0, -2], turn: 0, color: green }] })
    const above = yield* Node.group("Above", Above)
    yield* above.spawn()
    yield* Below.add("Below")
    yield* Node.process(Effect.suspend(() => gone ? above.free() : Effect.void))
  }))
  yield* ready
  // North, along -z, is up from above, and down from below.
  expect([see(2, 2), see(0, -2)]).toEqual(["ff0000", "00ff00"])
  gone = true
  yield* handle.tick
  paint()
  expect([see(2, -2), see(0, 2)]).toEqual(["ff0000", "00ff00"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu lets nodes give something to a picture that is not there right now", () => Effect.gen(function*() {
  let there = false
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    const Rain = room(Gpu.show(loaded, { ...fromAll, camera: above(8) }), "Rain"), weather = yield* Node.group("Weather", Rain)
    yield* Gpu.row(bay.posts, { at: [1, 0, 1], color: red })
    yield* Node.process(Effect.suspend(() => there ? weather.spawn() : weather.free()))
  }))
  yield* ready
  expect(see(1, 1)).toBe("000000")
  for (const color of ["ff0000", "000000"]) {
    there = !there
    yield* handle.tick
    paint()
    expect(see(1, 1)).toBe(color)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows one picture twice, once as nodes look at it and once as the page does", () => Effect.gen(function*() {
  class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 20 })
    yield* Gpu.look(bay.camera, wide)
  }) }) {}
  const posts = [{ at: [1, 0, 0], turn: 0, color: red }] as const
  const { ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts })
    yield* Gpu.show(loaded, { ...fromAll, posts, camera: above(8, 4) })
    yield* Eye.add("Eye")
  }))
  yield* ready
  expect([see(1, 0), see(-3, 0), see(3, 0)]).toEqual(["ff0000", "ff0000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows particles where they were born, whatever carries their node, and until it ends", () => Effect.gen(function*() {
  const still = { capacity: 300, lifetime: [1000, 1000], speed: [0, 0], size: [1, 1] } as const
  let at = -3, rate = 0, ends = false
  const { handle, paint, ready, see, canvas } = yield* page(loaded => Effect.gen(function*() {
    class Ship extends Node.Service<Ship>()("Ship", { make: Effect.fnUntraced(function*() {
      const place = yield* Node3D.place({ x: at, y: 0, z: 0, rotation: left })
      yield* Node.process(Effect.suspend(() => place.update(pose => ({ ...pose, x: at }))))
      const smoke = yield* Gpu.particles(bay.posts, { ...still, rate: Effect.sync(() => rate), colors: [red], row: ({ tint, ...at }) => ({ at, turn: 0, color: tint }) })
      yield* smoke.burst(1)
      // As seen from the ship, whose right is ahead.
      yield* smoke.burst(1, { x: 2, y: 0, z: 0 })
      yield* Gpu.row(bay.posts, { color: blue })
    }) }) {}
    const ships = yield* Node.group("Ships", Ship)
    yield* ships.spawn()
    yield* Node.process(Effect.suspend(() => ends ? ships.free() : Effect.void))
    yield* Gpu.show(loaded, { ...fromAll, camera: above(8) })
  }))
  const go = Effect.andThen(handle.tick, Effect.sync(paint))
  yield* ready
  yield* go
  at = 3
  yield* go
  yield* go
  expect([see(-3, 0), see(-3, -2), see(3, 0), see(3, -2)]).toEqual(["ff0000", "ff0000", "0000ff", "000000"])
  // Nothing moves, so nothing is painted.
  const calm = painted(canvas())
  yield* go
  expect(painted(canvas())).toBe(calm)
  // More than the list had room for. They are born where the ship is now.
  at = 0
  yield* go
  rate = 250
  yield* go
  at = 3
  rate = 0
  yield* go
  yield* go
  expect([see(-3, 0), see(0, 0), see(3, 0)]).toEqual(["ff0000", "ff0000", "0000ff"])
  ends = true
  yield* go
  yield* go
  expect([see(-3, 0), see(0, 0), see(3, 0)]).toEqual(["000000", "000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu says when what a node gives has nowhere to go or does not fit", () => Effect.gen(function*() {
  class Leaning extends Node.Service<Leaning>()("Leaning", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 0, rotation: down })
    yield* Gpu.row(bay.posts, { color: red })
  }) }) {}
  const all = { ...fromAll, camera: above(8) }
  for (const [make, says] of [
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, { ...all, posts: [] }).pipe(Effect.andThen(Gpu.row(bay.posts, { color: red }))), "`posts: Gpu.fromNodes`"],
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Gpu.row(field.dots, { color: red }))), '"dots", and no picture that is loaded has that'],
    // It does not wait for the first particle to say so.
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Gpu.particles(field.dots, {
      capacity: 1, lifetime: [1, 1], speed: [0, 0], size: [1, 1], row: ({ tint, ...at }) => ({ at, color: tint }) })), Effect.asVoid), '"dots", and no picture that is loaded has that'],
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Leaning.add("Leaning")), Effect.asVoid), 'a row of "posts" leans']
  ] as const) {
    const says_ = yield* page(make).pipe(Effect.flatMap(({ ready }) => ready), Effect.scoped, Effect.exit,
      Effect.map(exit => Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "It goes on"))
    expect(says_).toContain(says)
  }
}).pipe(Effect.provide(services)))
