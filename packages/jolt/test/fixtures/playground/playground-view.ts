import { Cause, Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as T from "three"
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js"
import { Draw3D, Three } from "@arcadekit/three"
import { Input, Node, Node3D, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { type Physics3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Hero, Playground, PlaygroundGame, Thing, Yard, YardKeys } from "./playground.ts"

const geometries = new Map<Shape.Shape, T.BufferGeometry>()
function geometryOf(shape: Shape.Shape): T.BufferGeometry {
  let made = geometries.get(shape)
  if (!made) geometries.set(shape, made = build(shape))
  return made
}
function build(shape: Shape.Shape): T.BufferGeometry {
  switch (shape.kind) {
    case "sphere": return new T.IcosahedronGeometry(shape.radius, 3)
    case "box": return new T.BoxGeometry(shape.width, shape.height, shape.depth)
    case "capsule": return new T.CapsuleGeometry(shape.radius, shape.length, 6, 16)
    case "cylinder": return new T.CylinderGeometry(shape.radius, shape.radius, shape.height, 24)
    case "cone": return new T.ConeGeometry(shape.radius, shape.height, 24)
    case "hull": return new ConvexGeometry(shape.points.map(({ x, y, z }) => new T.Vector3(x, y, z)))
    case "mesh": {
      const { vertices, triangles } = Shape.read(shape), geometry = new T.BufferGeometry()
      geometry.setAttribute("position", new T.BufferAttribute(vertices, 3))
      geometry.setIndex(new T.BufferAttribute(triangles, 1))
      const flat = geometry.toNonIndexed()
      flat.computeVertexNormals()
      return flat
    }
    case "compound": throw new Error("The yard has no compounds")
    default: return shape satisfies never
  }
}
const materials = new Map<number, T.Material>()
function materialOf(color: number) {
  let made = materials.get(color)
  if (!made) materials.set(color, made = new T.MeshLambertMaterial({ color, flatShading: true }))
  return made
}

class ThingView extends Node.Service<ThingView>()("ThingView", {
  make: ({ shape, dynamic, color }: Node.Observed<typeof Thing>) => Draw3D.Mesh.add("Body", {
    geometry: geometryOf(shape), material: materialOf(color), castShadow: dynamic, receiveShadow: true
  })
}) {}

/** It looks over the shoulder of the hero, always to the north. */
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.gen(function*() {
    yield* Node3D.place({ x: 0, y: 6.5, z: 10, rotation: Quat.fromAxisAngle(Vec3.unitX, -0.5) })
    yield* Draw3D.Camera.add("Camera", { fov: 55, far: 160 })
  })
}) {}

class HeroView extends Node.Service<HeroView>()("HeroView", {
  make: Effect.fnUntraced(function*({ facing }: Node.Observed<typeof Hero>) {
    yield* Draw3D.Mesh.add("Body", {
      geometry: geometryOf(Shape.capsule(1, 0.35)), material: materialOf(0x8a4fd3), castShadow: true
    })
    yield* Three.paint(h => Effect.map(facing, ({ x, y }) => [
      h.box("nose", { position: [0.4 * x, 0.5, 0.4 * y], scale: 0.22, color: 0xffffff, lit: true })
    ]))
    yield* Eye.add("Eye")
  })
}) {}

export class PlaygroundPage extends Node.Service<PlaygroundPage>()("PlaygroundPage", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", PlaygroundGame)
    yield* Three.paint(h => [
      h.ambientLight("sky", { intensity: 1.4 }),
      h.directionalLight("sun", { position: [12, 24, 14], intensity: 2.4, castShadow: true, shadowSize: 2048 })
    ])
    yield* Node.follow(Thing, ThingView, { in: match })
    yield* Node.follow(Hero, HeroView, { in: match })
    return { match }
  })
}) {}

const view = Browser.surface(PlaygroundPage, { size: "fill" })
const renderer = Three.configure({
  background: 0xa9d3ea, antialias: true, shadows: true,
  beforeRender(stage) {
    const { shadow } = stage.getObjectByName("sun") as T.DirectionalLight
    if (shadow.normalBias) return
    shadow.normalBias = 0.05
    Object.assign(shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 90 })
    shadow.camera.updateProjectionMatrix()
  }
}).layer

/** What fell through the ground, which is nowhere below -2 m, and not over the edge of the world. */
const Count = Browser.node(Playground, (h, { things }) => Effect.gen(function*() {
  const all = yield* things
  let lost = 0
  for (const { pose } of all) {
    const { x, y, z } = yield* pose
    if (y < -4 && Math.max(Math.abs(x), Math.abs(z)) < 40) lost++
  }
  return h.output.children(`${all.length} bodies, ${lost} fell through the ground`)
}))
const Pads = Browser.node(Hero, h => h.div.class("pads").children(
  h.div.class("walk").children(
    h.button.attrs({ "aria-label": "Walk left", ...h.hold(Yard.Left) }).children("←"),
    h.button.attrs({ "aria-label": "Walk ahead", ...h.hold(Yard.Up) }).children("↑"),
    h.button.attrs({ "aria-label": "Walk back", ...h.hold(Yard.Down) }).children("↓"),
    h.button.attrs({ "aria-label": "Walk right", ...h.hold(Yard.Right) }).children("→")
  ),
  h.div.children(h.button.attrs(h.hold(Yard.Jump)).children("Jump"), h.button.attrs(h.hold(Yard.Throw)).children("Throw"))
))
const Page = Browser.node(PlaygroundPage, (h, { match }) => h.main(
  h.viewport(view, { label: "A yard with crates, barrels, rocks and coins. Arrows walk, Space jumps and F throws a ball." }),
  h.header(h.session(match, Count)),
  h.session(match, Pads)
))

const panel = document.getElementById("game")!
const play = Effect.scoped(Browser.run(Page, panel, { swallow: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"] }).pipe(
  Effect.provide([
    renderer, Input.layer(YardKeys), Layer.provide(Input.layerStore({ key: "playground" }), KeyValueStore.layerMemory)
  ])
))

const engines: Record<string, Layer.Layer<Physics3D.Engine, unknown>> = { Jolt: Jolt3D.layer, Rapier: Rapier3D.layer }
let run: Fiber.Fiber<void> | undefined
/** A new yard with this engine, once the last one has ended. */
async function start(name: string) {
  const last = run
  run = undefined
  if (last) await Effect.runPromise(Fiber.interrupt(last))
  run = Effect.runFork(play.pipe(Effect.provide(engines[name]!), Effect.catchCause(cause => Effect.sync(() => {
    if (Cause.hasInterruptsOnly(cause)) return
    panel.textContent = "Could not start the yard. Check WebGL 2 support."
    console.error(cause)
  }))))
  for (const button of buttons) button.setAttribute("aria-pressed", String(button.value === name))
}
const buttons = [...document.querySelectorAll<HTMLButtonElement>("nav button")]
for (const button of buttons) button.addEventListener("click", () => {
  button.blur()
  void start(button.value)
})
void start("Jolt")
window.addEventListener("pagehide", () => run?.interruptUnsafe(), { once: true })
