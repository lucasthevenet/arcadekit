/** Pictures on shapes, on a real WebGL surface. */
import { expect, it } from "@effect/vitest"
import { Effect, Exit, Layer } from "effect"
import { vi } from "vitest"
import * as T from "three"
import { Node, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

type Ink = string | null
/** A picture with these rows of pixels, the upper one first. */
function sheet(...rows: readonly (readonly Ink[])[]) {
  const canvas = document.createElement("canvas")
  canvas.width = rows[0]!.length
  canvas.height = rows.length
  const pen = canvas.getContext("2d")!
  rows.forEach((row, y) => row.forEach((ink, x) => { if (ink) { pen.fillStyle = ink; pen.fillRect(x, y, 1, 1) } }))
  return canvas
}
const url = (...rows: readonly (readonly Ink[])[]) => sheet(...rows).toDataURL()
const red = "#f00", green = "#0f0", blue = "#00f", white = "#fff"
const quarters = url([red, green], [blue, white])

const shown = Effect.fnUntraced(function*(make: Effect.Effect<void, never, any>, height = 10, near = -20) {
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height, near })
      yield* make as Effect.Effect<void>
    })
  }) {}
  const element = yield* stage, scenes: T.Scene[] = [], devices: T.WebGLRenderer[] = []
  const { layer } = Three.configure({
    preserveDrawingBuffer: true, shadows: true, beforeRender: (scene, _, device) => { scenes[0] = scene; devices[0] = device }
  })
  const all = yield* Layer.build(Layer.merge(layer, services))
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [100, 100] }), element), all)
  const gl = () => element.querySelector("canvas")!.getContext("webgl2")!
  const meshes = () => {
    const found: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[] = []
    scenes[0]!.traverse(one => { if (one instanceof T.Mesh && one.visible) found.push(one) })
    return found
  }
  yield* handle.tick
  yield* presentUntil(handle, () => scenes.length > 0)
  return {
    handle, meshes, gl, device: () => devices[0]!,
    /** Every picture that is on the way has come. */
    loaded: (count: number) => presentUntil(handle, () => meshes().filter(one => one.material.map).length === count),
    color(x: number, y: number) {
      const pixel = new Uint8Array(4), scale = 100 / height
      gl().readPixels(Math.floor(50 + x * scale), Math.floor(50 + y * scale), 1, 1, gl().RGBA, gl().UNSIGNED_BYTE, pixel)
      // The page behind the canvas never shows through.
      expect(pixel[3]).toBe(255)
      return [...pixel.slice(0, 3)]
    }
  }
})
const close = (...rgb: readonly number[]) => rgb.map(n => expect.toSatisfy((m: number) => Math.abs(m - n) <= 3, `about ${n}`))
const [R, G, B, W, none] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0]] as const

it.live("a picture is upright on a box, a sphere and a plane, has its own colors, and is tinted by one", () => Effect.gen(function*() {
  const { color, loaded } = yield* shown(Effect.gen(function*() {
    const map = yield* Node.load(Three.texture(quarters, { pixels: true }))
    yield* Draw3D.Box.add("Box", { map, position: [-3, 3, 0], scale: 2 })
    yield* Draw3D.Plane.add("Plane", { map, position: [0, 3, 0], scale: 2 })
    yield* Draw3D.Plane.add("Tinted", { map, position: [3, 3, 0], scale: 2, color: 0x804020 })
    yield* Draw3D.Box.add("Right side", { map, position: [-3, 0, 0], scale: 2, rotation: [0, -Math.PI / 2, 0] })
    yield* Draw3D.Box.add("Back", { map, position: [0, 0, 0], scale: 2, rotation: [0, Math.PI, 0] })
    yield* Draw3D.Box.add("Top", { map, position: [3, 0, 0], scale: 2, rotation: [Math.PI / 2, 0, 0] })
    // The middle of the picture is at the front of the sphere once it has turned by a quarter.
    yield* Draw3D.Sphere.add("Sphere", { map, position: [-3, -3, 0], scale: 2, rotation: [0, -Math.PI / 2, 0] })
    yield* Draw3D.Plane.add("Plain", { map: yield* Node.load(Three.texture(url(["#804020"]))), position: [0, -3, 0], scale: 2 })
  }))
  yield* loaded(8)
  for (const [x, y] of [[-3, 3], [0, 3], [-3, 0], [0, 0], [3, 0], [-3, -3]] as const) {
    expect([color(x - 0.4, y + 0.4), color(x + 0.4, y + 0.4), color(x - 0.4, y - 0.4), color(x + 0.4, y - 0.4)], `${x}, ${y}`).toEqual([R, G, B, W])
  }
  expect(color(3.4, 2.6)).toEqual(close(0x80, 0x40, 0x20))
  expect(color(0, -3)).toEqual(close(0x80, 0x40, 0x20))
}).pipe(Effect.scoped))

it.live("a tile has the same size on a floor, a wall and every side of a box, from the lower left", () => Effect.gen(function*() {
  const { color, loaded } = yield* shown(Effect.gen(function*() {
    // Twice as wide as high, so a tile of 2 is 1 high.
    const bricks = yield* Node.load(Three.texture(url([red, green, red, green], [blue, white, blue, white]), { pixels: true }))
    const seen = { map: bricks, tile: 2 }
    yield* Draw3D.Plane.add("Wall", { ...seen, position: [0, 6, 0], scale: [12, 3, 1] })
    yield* Draw3D.Box.add("Front", { ...seen, position: [0, 3, 0], scale: [8, 0.5, 3] })
    yield* Draw3D.Box.add("End", { ...seen, position: [0, 1, 0], scale: [8, 0.5, 3], rotation: [0, -Math.PI / 2, 0] })
    yield* Draw3D.Box.add("Top", { ...seen, position: [0, -2, 0], scale: [8, 0.5, 3], rotation: [Math.PI / 2, 0, 0] })
    yield* Draw3D.Plane.add("Squashed", { ...seen, tile: [4, 4], position: [0, -7, 0], scale: [8, 4, 1] })
  }), 20)
  yield* loaded(5)
  // Each pixel of the picture is half a unit large, wherever it is.
  for (const [left, bottom, width, height] of [[-6, 4.5, 12, 3], [-4, 2.75, 8, 0.5], [-1.5, 0.75, 3, 0.5], [-4, -3.5, 8, 3]] as const) {
    for (let x = 0; x < width * 2; x++) {
      for (let y = 0; y < height * 2; y++) {
        const wanted = y % 2 === 0 ? x % 2 ? W : B : x % 2 ? G : R
        expect(color(left + x / 2 + 0.25, bottom + y / 2 + 0.25), `${x}, ${y} from ${left}, ${bottom}`).toEqual(wanted)
      }
    }
  }
  expect([0.5, 1.5, 2.5, 4.5].map(x => color(x - 4, -8))).toEqual([B, W, B, B])
}).pipe(Effect.scoped))

it.live("a tile fits around a sphere a whole number of times", () => Effect.gen(function*() {
  const { meshes, loaded } = yield* shown(Effect.gen(function*() {
    const map = yield* Node.load(Three.texture(quarters))
    yield* Draw3D.Sphere.add("Ball", { map, scale: 4, tile: 2 })
    yield* Draw3D.Sphere.add("Pebble", { map, scale: [4, 1, 4], tile: 1 })
  }))
  yield* loaded(2)
  const [ball, pebble] = meshes().map(({ geometry }) => {
    const uv = geometry.getAttribute("uv")
    return { around: uv.getX(33 + 32) - uv.getX(33), high: uv.getY(0) - uv.getY(16 * 33) }
  })
  // It is 12.57 around, so six fit, and 6.28 from pole to pole.
  expect(ball!.around).toBeCloseTo(6)
  expect(ball!.high).toBeCloseTo(Math.PI)
  // The way from pole to pole leads over the rim of a flat one, and is 4.29 long.
  expect(pebble!.around).toBeCloseTo(13)
  expect(Math.abs(pebble!.high - 4.29)).toBeLessThan(0.5)
}).pipe(Effect.scoped))

it.live("a scroll moves the picture right and up in units, however far, and stands still with the match", () => Effect.gen(function*() {
  let frozen = false
  class Belt extends Node.Service<Belt>()("Belt", {
    make: Effect.gen(function*() {
      yield* Node3D.place({ x: 0, y: 0, z: 0 })
      const moved = yield* Node.state(4e9)
      yield* Node.process(moved.update(at => at + 0.5))
      return { moved: moved.get }
    })
  }) {}
  class BeltView extends Node.Service<BeltView>()("BeltView", {
    make: Effect.fnUntraced(function*({ moved }: Node.Observed<typeof Belt>) {
      const map = yield* Node.load(Three.texture(quarters, { pixels: true }))
      yield* Draw3D.Plane.add("Right", { map, tile: 2, position: [0, 3, 0], scale: [8, 2, 1], scroll: Effect.map(Node.between(moved), x => [x, 0]) })
      yield* Draw3D.Plane.add("Up", { map, position: [0, 0, 0], scale: 2, scroll: Effect.map(Node.between(moved), y => [0, y]) })
    })
  }) {}
  const { color, loaded, handle, device, gl } = yield* shown(Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Belt), { frozen: Effect.sync(() => frozen) })
    yield* Node.follow(Belt, BeltView, { in: match })
  }))
  yield* loaded(2)
  const row = () => [-3.75, -3.25, -2.75, -2.25].map(x => color(x, 2.25))
  const column = () => [-0.75, -0.25, 0.25, 0.75].map(y => color(-0.5, y))
  const step = Effect.gen(function*() { yield* handle.tick; present(handle) })
  while (row()[0] !== undefined && JSON.stringify(row()) !== JSON.stringify([B, B, W, W])) yield* step
  const uploads = [vi.spyOn(gl(), "texImage2D"), vi.spyOn(gl(), "texSubImage2D")], programs = device().info.programs!.length
  yield* step
  expect(row()).toEqual([W, B, B, W])
  yield* step
  expect(row()).toEqual([W, W, B, B])
  const before = column()
  yield* step
  expect(column().slice(1)).toEqual(before.slice(0, 3))
  frozen = true
  yield* step
  const still = [row(), column()]
  yield* step
  expect([row(), column()]).toEqual(still)
  // It moves by its corners alone, so a scroll uploads no picture and compiles no shader.
  uploads.forEach(upload => expect(upload).not.toHaveBeenCalled())
  expect(device().info.programs!.length).toBe(programs)
}).pipe(Effect.scoped))

it.live("twenty boxes share one picture, each with a tile of its own", () => Effect.gen(function*() {
  const { loaded, device, handle } = yield* shown(Effect.gen(function*() {
    const map = yield* Node.load(Three.texture(quarters))
    for (let i = 0; i < 20; i++) {
      yield* Draw3D.Box.add(`Box ${i}`, { map, tile: 0.2 + i / 40, position: [i % 5 * 2 - 4, Math.floor(i / 5) * 2 - 3, 0] })
    }
  }))
  yield* loaded(20)
  present(handle)
  expect(device().info.memory.textures).toBe(1)
  expect(device().info.programs!.length).toBe(1)
}).pipe(Effect.scoped))

it.live("pixel art has no colors in between, and other pictures do, and from afar it mixes as light does", () => Effect.gen(function*() {
  const { color, loaded } = yield* shown(Effect.gen(function*() {
    const picture = url([red, blue])
    const fine = url(...Array.from({ length: 64 }, (_, y) => Array.from({ length: 64 }, (_, x) => (x + y) % 2 ? "#000" : white)))
    yield* Draw3D.Plane.add("Far", { map: yield* Node.load(Three.texture(fine, { pixels: true })), scale: [10, 0.8, 1] })
    yield* Draw3D.Plane.add("Hard", { map: yield* Node.load(Three.texture(picture, { pixels: true })), position: [0, 2.5, 0], scale: [10, 4, 1] })
    yield* Draw3D.Plane.add("Soft", { map: yield* Node.load(Three.texture(picture)), position: [0, -2.5, 0], scale: [10, 4, 1] })
  }))
  yield* loaded(3)
  const colors = (y: number) => new Set(Array.from({ length: 100 }, (_, x) => color(x / 10 - 5 + 0.05, y).join()))
  expect(colors(2.5).size).toBe(2)
  expect(colors(-2.5).size).toBeGreaterThan(20)
  for (let x = -4.95; x < 5; x += 0.1) expect(color(x, 0)).toEqual(close(188, 188, 188))
}).pipe(Effect.scoped))

it.live("clear parts are cut out in any order, or mixed with what is behind, and the rim does not come in on the other side", () => Effect.gen(function*() {
  const { color, loaded } = yield* shown(Effect.gen(function*() {
    const leaf = yield* Node.load(Three.texture(url([null, red], [null, red])))
    const film = yield* Node.load(Three.texture(url(["rgba(255,0,0,0.5)"])))
    const grass = yield* Node.load(Three.texture(url([null], [null], [null], [green])))
    yield* Draw3D.Plane.add("Wall", { position: [0, 3, -9], scale: [10, 3, 1], color: 0x0000ff })
    // The nearer one is drawn first.
    yield* Draw3D.Plane.add("Near", { map: leaf, position: [-3, 3, 2], scale: 2 })
    yield* Draw3D.Plane.add("Far", { position: [-3, 3, 0], scale: 2, color: 0x00ff00 })
    yield* Draw3D.Plane.add("Film", { map: film, alpha: "blend", position: [0, 3, 0], scale: 2 })
    yield* Draw3D.Plane.add("Faded", { map: leaf, opacity: 0.4, position: [3, 3, 0], scale: 2 })
    yield* Draw3D.Plane.add("Grass", { map: grass, alpha: "blend", position: [0, -3, 0], scale: 3 })
    yield* Draw3D.Plane.add("Hedge", { map: grass, tile: 1, alpha: "blend", position: [3.5, -3, 0], scale: [3, 4, 1] })
    yield* Draw3D.Plane.add("Black film", { map: film, alpha: "blend", position: [-3, -3, 0], scale: 2 })
    yield* Draw3D.Plane.add("First film", { map: film, alpha: "blend", position: [-3, 0, 2], scale: 2, renderOrder: -1 })
    yield* Draw3D.Plane.add("Glass", { position: [-3, 0, 0], scale: 2, color: 0x00ff00, opacity: 0.5 })
  }))
  yield* loaded(7)
  expect([color(-3.8, 3), color(-2.2, 3)]).toEqual([G, R])
  expect(color(0, 3)).toEqual(close(128, 0, 127))
  expect([color(2.2, 3), color(3.8, 3)]).toEqual([B, close(102, 0, 153)])
  expect(color(-3, -3)).toEqual(close(128, 0, 0))
  // The glass is behind the film and drawn after it, or it would have less green than red.
  expect(color(-3, 0)).toEqual(close(64, 128, 0))
  expect(color(0, -4.45)).toEqual(G)
  // The hedge is three wide and one high.
  expect([2.5, 3.5, 4.5].map(x => color(x, -4.95))).toEqual([G, G, G])
  expect([2.5, 3.5, 4.5].map(x => color(x, -1.05))).toEqual([none, none, none])
  // With a texture that repeats, half of the grass would be up here as well.
  expect(color(0, -1.55)).toEqual(none)
}).pipe(Effect.scoped))

it.live("the shadow of a fence has its holes, also while it fades", () => Effect.gen(function*() {
  let opacity = 1
  const { color, loaded, handle } = yield* shown(Effect.gen(function*() {
    const fence = yield* Node.load(Three.texture(url(["rgba(255,0,0,0.3)", red]), { pixels: true }))
    yield* Draw3D.DirectionalLight.add("Sun", { position: [0, 0, 10], intensity: 3, castShadow: true })
    yield* Draw3D.Plane.add("Wall", { position: [0, 0, -5], scale: 10, lit: true, receiveShadow: true })
    // Not seen by the camera, which stands before it. A plane casts a shadow when the light is behind it.
    yield* Draw3D.Plane.add("Fence", {
      map: fence, opacity: Effect.sync(() => opacity), position: [0, 0, 7], rotation: [0, Math.PI, 0], scale: 4, castShadow: true
    })
  }), 10, 0)
  yield* loaded(1)
  for (opacity of [1, 0.4]) {
    present(handle)
    expect(color(1, 0)[0], `at ${opacity}`).toBeGreaterThan(200)
    expect(color(-1, 0)[0], `at ${opacity}`).toBeLessThan(20)
  }
}).pipe(Effect.scoped))

it.live("a shape waits for its picture, then changes it without a new object", () => Effect.gen(function*() {
  const make = (ink: string) => {
    const texture = new T.CanvasTexture(sheet([ink]))
    texture.colorSpace = T.SRGBColorSpace
    return texture
  }
  const [first, second] = [make(red), make(blue)]
  let map: T.Texture | undefined, painted: Three.Shape = { map: undefined }
  const { color, handle, meshes, device } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Plane.add("Sign", { map: Effect.sync(() => map), color: 0xffffff, scale: 2 })
    yield* Three.paint(h => h.box("By hand", { ...painted, position: [3, 0, 0], scale: 2 }))
  }))
  const both = () => { present(handle); return [color(0, 0), color(3, 0)] }
  expect(both()).toEqual([none, none])
  map = first
  painted = { map: first }
  expect(both()).toEqual([R, R])
  const before = meshes(), programs = device().info.programs!.length
  map = second
  painted = { map: second }
  expect(both()).toEqual([B, B])
  expect(meshes()).toEqual(before)
  expect(device().info.programs!.length).toBe(programs)
  map = undefined
  // A shape without the prop is a plain one, also when it had a picture.
  painted = {}
  expect(both()).toEqual([none, W])
  // One that is half clear already gets its picture as well, and loses it again.
  const half = { opacity: 0.5, alpha: "blend" } as const
  for (const [next, wanted] of [[half, close(128, 128, 128)], [{ ...half, map: first }, close(128, 0, 0)], [half, close(128, 128, 128)]] as const) {
    painted = next
    expect(both()[1]).toEqual(wanted)
  }
  first.dispose()
  second.dispose()
}).pipe(Effect.scoped))

it.live("a still and a film have their own colors, also when one follows the other", () => Effect.gen(function*() {
  const gray = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => "#808080"))
  const still = new T.CanvasTexture(sheet(...gray)), film = new T.VideoFrameTexture()
  still.colorSpace = film.colorSpace = T.SRGBColorSpace
  const frame = new VideoFrame(sheet(...gray), { timestamp: 0 })
  film.setFrame(frame)
  let map: T.Texture = still
  const { color, handle } = yield* shown(Draw3D.Plane.add("Screen", { map: Effect.sync(() => map), scale: 2 }))
  for (map of [still, film, still]) {
    present(handle)
    expect(color(0, 0), map === film ? "film" : "still").toEqual(close(128, 128, 128))
  }
  still.dispose()
  film.dispose()
  frame.close()
}).pipe(Effect.scoped))

it.live("a picture is on the card once for each way in which it goes on, and leaves it with the last shape", () => Effect.gen(function*() {
  let gone = false
  class Room extends Node.Service<Room>()("Room", {
    make: Effect.gen(function*() {
      const map = yield* Node.load(Three.texture(quarters))
      yield* Node.process(Effect.suspend(() => gone ? Node.free : Effect.void))
      yield* Draw3D.Plane.add("Once", { map, position: [-3, 0, 0] })
      yield* Draw3D.Plane.add("Across", { map, tile: 1, position: [-1, 0, 0], scale: [2, 1, 1] })
      yield* Draw3D.Plane.add("Up", { map, tile: 1, position: [1, 0, 0], scale: [1, 2, 1] })
      yield* Draw3D.Plane.add("Both", { map, tile: 1, position: [3, 0, 0], scale: 2 })
    })
  }) {}
  const { loaded, device, handle } = yield* shown(Room.add("Room"))
  yield* loaded(4)
  const pictures = () => device().info.memory.textures
  expect(pictures()).toBe(4)
  gone = true
  yield* handle.tick
  yield* presentUntil(handle, () => pictures() < 4)
  expect(pictures()).toBe(0)
}).pipe(Effect.scoped))

it.live("a picture that cannot be loaded stops the page with its reason", () => Effect.gen(function*() {
  const exit = yield* Effect.exit(Effect.gen(function*() {
    const { loaded } = yield* shown(Effect.gen(function*() {
      yield* Draw3D.Box.add("Crate", { map: yield* Node.load(Three.texture("data:image/png;base64,AAAA")) })
    }))
    yield* loaded(1)
  }))
  expect(Exit.isFailure(exit)).toBe(true)
  expect(String(exit)).toContain("Asset decode failed")
}).pipe(Effect.scoped))

it.live("the store closes a picture with its last lease, and its color and size are right", () => Effect.gen(function*() {
  const crate = Three.texture(quarters)
  let disposed = 0, held: T.Texture | undefined
  yield* Effect.scoped(Effect.gen(function*() {
    const one = held = yield* Asset.acquire(crate)
    expect(yield* Asset.acquire(crate)).toBe(one)
    expect([one.width, one.height, one.colorSpace]).toEqual([2, 2, T.SRGBColorSpace])
    one.addEventListener("dispose", () => disposed++)
    expect((yield* Asset.stats).gpuBytes).toBe(22)
  })).pipe(Effect.provide(Asset.layer({ maxEntries: 0 })))
  expect([disposed, (held!.image as ImageBitmap).width]).toEqual([1, 0])
}))

it.live("a texture of the game has to repeat by itself, and a tile has a size", () => Effect.gen(function*() {
  const texture = new T.CanvasTexture(sheet([red]))
  const says = Effect.fnUntraced(function*(props: Three.Shape) {
    const exit = yield* Effect.exit(Effect.scoped(shown(Draw3D.Plane.add("Wall", { map: texture, ...props }))))
    return String(exit)
  })
  expect(yield* says({ tile: 0.5 })).toContain("set its wrapS and wrapT to RepeatWrapping")
  expect(yield* says({ scroll: [1, 0] })).toContain("RepeatWrapping")
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  expect(yield* says({ tile: 0.5 })).toContain("Success")
  expect(yield* says({ tile: 0 })).toContain("Invalid tile 0")
  expect(yield* says({ tile: [1, NaN] })).toContain("Invalid tile 1,NaN")
  expect(yield* says({ scroll: [NaN, 0] })).toContain("Invalid scroll NaN,0")
  texture.dispose()
}))

it.live("pictures come back with a lost context", () => Effect.gen(function*() {
  const { color, loaded, gl, handle } = yield* shown(Effect.gen(function*() {
    const map = yield* Node.load(Three.texture(quarters, { pixels: true }))
    yield* Draw3D.Plane.add("Once", { map, position: [-2, 0, 0], scale: 2 })
    yield* Draw3D.Plane.add("Tiled", { map, position: [2, 0, 0], scale: 2, tile: 2 })
  }))
  yield* loaded(2)
  const both = () => [color(-2.5, 0.5), color(2.5, -0.5)]
  expect(both()).toEqual([R, W])
  const loss = gl().getExtension("WEBGL_lose_context")!
  loss.loseContext()
  yield* Effect.sleep("50 millis")
  loss.restoreContext()
  yield* Effect.sleep("50 millis")
  yield* presentUntil(handle, () => color(-2.5, 0.5)[0] === 255)
  expect(both()).toEqual([R, W])
}).pipe(Effect.scoped))

it.live("the first move of a scroll uploads nothing, and what is cut or solid stays so while it fades", () => Effect.gen(function*() {
  let moved = 0, opacity = 1
  const { color, loaded, gl, handle } = yield* shown(Effect.gen(function*() {
    yield* Draw3D.Plane.add("Belt", {
      map: yield* Node.load(Three.texture(quarters, { pixels: true })), tile: 2, position: [0, 3, 0], scale: [8, 2, 1],
      scroll: Effect.sync(() => [moved, 0] as const)
    })
    yield* Draw3D.Plane.add("Wall", { position: [0, -3, -5], scale: [10, 3, 1], color: 0x0000ff })
    yield* Draw3D.Plane.add("Thin", {
      map: yield* Node.load(Three.texture(url(["rgba(255,0,0,0.3)"]))), position: [0, -3, 0], scale: 2, opacity: Effect.sync(() => opacity)
    })
    yield* Draw3D.Plane.add("Thick", {
      map: yield* Node.load(Three.texture(url(["rgba(255,0,0,0.6)"]))), position: [3, -3, 0], scale: 2, opacity: Effect.sync(() => opacity)
    })
  }))
  yield* loaded(3)
  present(handle)
  const uploads = [vi.spyOn(gl(), "texImage2D"), vi.spyOn(gl(), "texSubImage2D")]
  expect([color(-3.5, 2.5), color(0, -3), color(3, -3)]).toEqual([B, B, R])
  moved = 1
  opacity = 0.98
  present(handle)
  expect([color(-3.5, 2.5), color(0, -3), color(3, -3)]).toEqual([W, B, close(250, 0, 5)])
  uploads.forEach(upload => expect(upload).not.toHaveBeenCalled())
}).pipe(Effect.scoped))
