/** Every renderer draws a game made of nodes where its nodes are, on real surfaces. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Node2D, Node3D } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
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
const games = {
  Canvas: () => Canvas.scene(Flat).make({
    size, view: h => h.nodes(Canvas.node(Lamp, h => h.rect("box", { ...box, fill: "#44ddaa" })))
  }),
  Pixi: () => Pixi.scene(Flat).make({
    size, view: h => h.nodes(Pixi.node(Lamp, h => h.rect("box", { ...box, fill: green })))
  }),
  Vgpu: () => Vgpu.scene(Flat).make({
    size, view: h => h.nodes(Vgpu.node(Lamp, h =>
      h.rect("box", { x: h.pose.x - 4, y: h.pose.y - 4, width: 8, height: 8, fill: green })))
  }),
  Three: () => Three.scene(Deep).make({
    size, view: h => h.group(
      "stage", h.camera("eye", { projection: "orthographic", height: 64, position: [0, 0, 10] }),
      h.ambientLight("light", { intensity: 3 }),
      ...h.nodes(Three.node(Lamp3, h => h.box("box", { scale: 8, color: green })))
    )
  })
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
    const handle = yield* Browser.attach(Browser.game(games[name]() as ReturnType<typeof games.Canvas>), element, { actions: [Key] })
    for (let i = 0; i < 3; i++) yield* handle.tick
    yield* presentUntil(handle, () => middle(element.querySelector("canvas")!) !== undefined)
    const at = middle(element.querySelector("canvas")!)!
    expect(Math.abs(at.x - 32)).toBeLessThan(2)
    expect(Math.abs(at.y - 52)).toBeLessThan(2)
  }).pipe(Effect.scoped, Effect.provide(memory)), 20_000)
