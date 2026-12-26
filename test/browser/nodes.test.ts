/** Every renderer draws a game made of nodes where its nodes are, on real surfaces. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Node2D, Node3D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { presentUntil, stage } from "../surfaces.ts"

const memory = Layer.provide(Input.layerBindings({ key: "nodes" }), KeyValueStore.layerMemory)
const Key = Input.actions("Nodes", { Turn: Input.button([Input.key("KeyT")]) })

/** A lamp on an arm. The arm turns when somebody presses the key, and the lamp goes with it. */
class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 20, y: 0 })
  })
}) {}
class Arm extends Node.Service<Arm>()("Arm", {
  make: Effect.fnUntraced(function*() {
    const arm = yield* Node2D.place({ x: 32, y: 32 })
    yield* Lamp.add("Lamp")
    yield* Node.connect(Node.joined, () => arm.update(pose => ({ ...pose, angle: Math.PI / 2 })))
  })
}) {}
const Flat = Node.simulation(Arm, { input: [Key] })

/** The same in space, where up is up: the lamp ends above the arm on the screen. */
class Lamp3 extends Node.Service<Lamp3>()("Lamp3", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 20, y: 0, z: 0 })
  })
}) {}
class Arm3 extends Node.Service<Arm3>()("Arm3", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 0, rotation: { x: 0, y: 0, z: -Math.SQRT1_2, w: Math.SQRT1_2 } })
    yield* Lamp3.add("Lamp")
  })
}) {}
const Deep = Node.simulation(Arm3)

const size = [64, 64] as const
const box = { x: -4, y: -4, width: 8, height: 8 }
const green = 0x44ddaa

class ArmView extends Node.Service<ArmView>()("ArmView", {
  make: (_: Node.Observed<typeof Arm>) => Node.follow(Lamp, LampView)
}) {}
class LampView extends Node.Service<LampView>()("LampView", {
  make: (_: Node.Observed<typeof Lamp>) => Draw2D.Rect.add("Box", { ...box, fill: "#44ddaa" })
}) {}
class ArmView3 extends Node.Service<ArmView3>()("ArmView3", {
  make: (_: Node.Observed<typeof Arm3>) => Node.follow(Lamp3, LampView3)
}) {}
class LampView3 extends Node.Service<LampView3>()("LampView3", {
  make: (_: Node.Observed<typeof Lamp3>) => Draw3D.Box.add("Box", { scale: 8, color: green })
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 10 })
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 64 })
  })
}) {}
/** The eye stands still while the arm turns, so it belongs to the page and not to what follows the arm. */
class Space extends Node.Service<Space>()("Space", {
  make: Effect.fnUntraced(function*() {
    yield* Eye.add("Eye")
    yield* Node.follow(Arm3, ArmView3, { in: yield* Session.add("Match", Session.local(Deep)) })
  })
}) {}

const flat = Browser.game(Flat, ArmView, { size })
const options = { actions: [Key] }
const games = {
  Canvas: (at: Element) => Effect.provide(Browser.attach(flat, at, options), Canvas.layer),
  Pixi: (at: Element) => Effect.provide(Browser.attach(flat, at, options), Pixi.layer),
  Three: (at: Element) => Effect.provide(Browser.attach(Browser.surface(Space, { size }), at, options), Three.layer),
  Vgpu: (at: Element) => Browser.attach(Browser.game(Flat, Vgpu.node(Arm, { size }, h => h.nodes(Vgpu.node(Lamp, h =>
    h.rect("box", { x: h.pose.x - 4, y: h.pose.y - 4, width: 8, height: 8, fill: green }))))), at, options)
}

/** The middle of whatever is green. */
function middle(canvas: HTMLCanvasElement) {
  const copy = document.createElement("canvas")
  ;[copy.width, copy.height] = size
  const ctx = copy.getContext("2d")!
  ctx.drawImage(canvas, 0, 0, ...size)
  const { data } = ctx.getImageData(0, 0, ...size)
  let n = 0, x = 0, y = 0
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3]! < 200 || data[at + 1]! < 100 || data[at + 1]! < data[at]! + 40) continue
    n++
    x += at / 4 % 64
    y += Math.floor(at / 4 / 64)
  }
  return n === 0 ? undefined : { x: Math.round(x / n), y: Math.round(y / n) }
}

it.live.each(["Canvas", "Pixi", "Three", "Vgpu"] as const)("%s draws a child where the node above has turned it", name =>
  Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* games[name](element)
    for (let i = 0; i < 3; i++) yield* handle.tick
    yield* presentUntil(handle, () => middle(element.querySelector("canvas")!) !== undefined)
    const at = middle(element.querySelector("canvas")!)!
    expect(Math.abs(at.x - 32)).toBeLessThan(2)
    expect(Math.abs(at.y - 52)).toBeLessThan(2)
  }).pipe(Effect.scoped, Effect.provide(memory)), 20_000)
