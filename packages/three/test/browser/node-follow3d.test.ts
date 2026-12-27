/** Nodes that follow a game and draw themselves with Three.js, on a real WebGL surface. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import * as T from "three"
import { userEvent } from "vitest/browser"
import { Input, Node, Node3D, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Asset } from "arcadekit/assets"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { puppet } from "../fixtures/puppet.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

const Pad = Input.actions("Bay", { Light: Input.button(), Sink: Input.button() })
const PadKeys = Input.bind(Pad, { Light: [Input.key("KeyL")], Sink: [Input.key("KeyS")] })

/** It lies on its side, so what is right of its middle is above it on the screen. */
class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*() {
    const lit = yield* Node.state(false)
    yield* Node3D.place({ x: 2, y: 0, z: 0, rotation: Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2) })
    yield* Node.connect(Player.anyone.pressed(Pad.Light), () => lit.set(true))
    return { color: Effect.map(lit.get, lit => lit ? 0x00ff00 : 0xff0000) }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const buoys = yield* Node.group("Buoys", Buoy)
    yield* buoys.spawn()
    yield* Node.connect(Player.anyone.pressed(Pad.Sink), () => buoys.free(() => true))
  })
}) {}
class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
  make: (buoy: Node.Observed<typeof Buoy>) => Draw3D.Box.add("Lamp", { position: [2, 0, 0], color: buoy.color })
}) {}

/** In front of the other camera there is a wall that nothing of the bay is seen through. */
class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10, near: -5 })
    yield* Draw3D.Box.add("Sign", { position: [-4, 4, 0], color: 0xffff00 })
  })
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 8 })
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10 })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Hud.add("Hud")
    yield* Eye.add("Eye")
    yield* Draw3D.Plane.add("Water", { position: [0, 0, -1], scale: 20, color: 0x0000ff })
    yield* Draw3D.Plane.add("Wall", { position: [-4, 4, 7], scale: 2, color: 0xffffff })
    yield* Node.follow(Buoy, BuoyView, { in: yield* Session.add("Match", Node.simulation(Bay, { input: [Pad] })) })
  })
}) {}

const services = Asset.layer()
const element = Effect.acquireRelease(
  Effect.sync(() => document.body.appendChild(document.createElement("div"))), element => Effect.sync(() => element.remove()))
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 5 }))
it.live("draws in space what follows the game, and keeps one object for as long as its node lives", () => Effect.gen(function*() {
  const at = yield* element, scenes = new Map<string, T.Scene>()
  const { layer } = Three.configure({
    preserveDrawingBuffer: true, beforeRender: scene => { scenes.set(scene.name, scene) }
  })
  yield* Effect.forkScoped(Effect.provide(Browser.run(Browser.surface(Page, { size: [100, 100] }), at).pipe(Effect.provide(Input.layer(PadKeys))), Layer.merge(layer, services)))
  /** The picture is ten units wide, with its origin in the middle. */
  const color = (x: number, y: number) => {
    const gl = at.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
    gl.readPixels(50 + x * 10, 50 + y * 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return [...pixel.slice(0, 3)].map(n => n > 128 ? 1 : 0).join("")
  }
  yield* until(() => expect(color(2, 2)).toBe("100"))
  expect([color(4, 0), color(2, 0), color(-2, -2)]).toEqual(["001", "001", "001"])
  // The sign is in a picture of its own, so the wall that is nearer to the camera does not cover it.
  expect([color(-4, 4), color(-4.7, 4)]).toEqual(["110", "111"])
  expect(scenes.size).toBe(2)
  const lamp = () => {
    const found: T.Mesh[] = []
    scenes.get("")!.traverse(one => { if (one instanceof T.Mesh && one.geometry instanceof T.BoxGeometry) found.push(one) })
    return found
  }
  const [mesh] = lamp(), disposed = vi.fn()
  expect(lamp()).toHaveLength(1)
  mesh!.geometry.addEventListener("dispose", disposed)
  at.querySelector("canvas")!.focus()
  yield* Effect.promise(() => userEvent.keyboard("l"))
  yield* until(() => expect(color(2, 2)).toBe("010"))
  expect(lamp()[0]).toBe(mesh)
  expect(disposed).not.toHaveBeenCalled()
  yield* Effect.promise(() => userEvent.keyboard("s"))
  yield* until(() => expect(color(2, 2)).toBe("001"))
  expect(lamp()).toHaveLength(0)
  expect(disposed).toHaveBeenCalledTimes(1)
}).pipe(Effect.scoped))

/** A wall and a post before it in red fog, and a sign over them that is as far away as the wall. */
class Moor extends Node.Service<Moor>()("Moor", {
  make: Effect.fnUntraced(function*() {
    const banks = yield* Node.group("Banks", Bank), density = yield* Node.state(0)
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10 })
    yield* Draw3D.Plane.add("Wall", { position: [0, 0, -50], scale: 20, color: 0x0000ff })
    yield* Draw3D.Plane.add("Post", { position: [2, 2, -1], scale: 1, color: 0x0000ff })
    yield* Draw3D.Fog.add("Haze", { color: 0x00ff00, density: density.get })
    yield* Node.connect(Seat.anyone.pressed(Pad.Light), () => density.set(0.1))
    yield* Node.connect(Seat.anyone.pressed(Pad.Sink), () => banks.free())
    yield* banks.spawn()
    yield* Clear.add("Clear")
  })
}) {}
class Bank extends Node.Service<Bank>()("Bank", {
  make: () => Draw3D.Fog.add("Fog", { color: 0xff0000, near: 10, far: 40 })
}) {}
class Clear extends Node.Service<Clear>()("Clear", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.layer
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10 })
    yield* Draw3D.Plane.add("Sign", { position: [-3, 3, -50], scale: 1, color: 0xffff00 })
  })
}) {}
it.live("puts fog between the camera and what is far away, and none into a layer", () => Effect.gen(function*() {
  const at = yield* element, scenes = new Map<string, T.Scene>(), own = new T.Fog(0)
  const { layer } = Three.configure({
    preserveDrawingBuffer: true,
    beforeRender: scene => {
      // A layer without fog keeps what is set here once.
      if (scene.name !== "" && !scenes.has(scene.name)) scene.fog = own
      scenes.set(scene.name, scene)
    }
  })
  own.near = 1000
  own.far = 2000
  yield* Effect.forkScoped(Effect.provide(Browser.run(Browser.surface(Moor, { size: [100, 100] }), at).pipe(Effect.provide(Input.layer(PadKeys))), layer))
  const colors = () => [[0, 0], [2, 2], [-3, 3]].map(([x, y]) => {
    const gl = at.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
    gl.readPixels(50 + x! * 10, 50 + y! * 10, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    return [...pixel.slice(0, 3)].map(n => n > 128 ? 1 : 0).join("")
  })
  const press = (key: string) => Effect.promise(() => userEvent.keyboard(key))
  yield* until(() => expect(colors()).toEqual(["100", "001", "110"]))
  // The first fog is used for as long as it is there. The other one has no density yet.
  at.querySelector("canvas")!.focus()
  yield* press("s")
  yield* until(() => expect(colors()).toEqual(["001", "001", "110"]))
  const haze = scenes.get("")!.fog
  yield* press("l")
  yield* until(() => expect(colors()).toEqual(["010", "001", "110"]))
  // Three.js compiles its materials again for another fog, so this one stays.
  expect(scenes.get("")!.fog).toBe(haze)
  expect([...scenes].find(([name]) => name !== "")![1].fog).toBe(own)
}).pipe(Effect.scoped))

class Shelf extends Node.Service<Shelf>()("Shelf", {
  make: Effect.fnUntraced(function*({ url }: { readonly url: "good" | "bad" }) {
    const thing = yield* Node.load(url === "good" ? puppet : Three.gltf("data:broken"))
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 10, near: -5 })
    yield* Draw3D.Model.add("Thing", { model: thing, scale: 4 })
  })
}) {}
const ShelfView = Browser.surface(Shelf, { size: [100, 100] })
const show = (url: "good" | "bad", at: HTMLElement) => Browser.run(ShelfView, at, { props: { url } }).pipe(
  Effect.provide(Layer.merge(Three.configure({ preserveDrawingBuffer: true }).layer, services)))

it.live("draws a model once it is loaded", () => Effect.gen(function*() {
  const at = yield* element
  yield* Effect.forkScoped(show("good", at))
  yield* until(() => {
    const gl = at.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
    gl.readPixels(50, 90, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    expect(pixel[0]).toBeGreaterThan(200)
  })
}).pipe(Effect.scoped))

it.live("ends the page with the reason when a model that is drawn cannot be loaded", () => Effect.gen(function*() {
  const exit = yield* Effect.exit(show("bad", yield* element))
  const failed = Exit.isFailure(exit) && Cause.squash(exit.cause)
  expect(failed).toMatchObject({ _tag: "AssetLoadError", stage: "fetch" })
  expect(String(failed)).toMatch(/Asset fetch failed for data:broken/)
}).pipe(Effect.scoped, Effect.timeout("5 seconds")))
