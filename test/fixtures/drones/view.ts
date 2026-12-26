/** How the drones look in Three.js: nodes of the page that follow those of the game. */
import { Context, Effect, Layer } from "effect"
import * as T from "three"
import { Node, Node3D, Session } from "arcadekit"
import { Quat, Vec3 } from "arcadekit/math"
import { Draw3D, Three } from "@arcadekit/three"
import { Browser } from "arcadekit/browser"
import { triangle } from "../../triangle.ts"
import { Drone, Drones, Rotor, Swarm } from "./drones.ts"

/** What the drones share. The program makes it once and lets go of it, so no view has to. */
export class Art extends Context.Service<Art>()("Drones/Art", {
  make: Effect.acquireRelease(
    Effect.sync(() => ({
      blade: new T.BoxGeometry(1, 0.04, 0.12), tile: new T.BoxGeometry(0.9, 0.1, 0.9),
      metal: new T.MeshStandardMaterial({ color: 0xdfe7ea, roughness: 0.4 }), ground: new T.MeshStandardMaterial({ color: 0x2f5d62 })
    })),
    art => Effect.sync(() => Object.values(art).forEach(one => one.dispose()))
  )
}) {
  static readonly layer = Layer.effect(Art, Art.make)
}

/** The triangle as a GLB, which loads with and without a browser. */
function packed() {
  const { buffers: [buffer], ...rest } = triangle, bin = atob(buffer!.uri.split(",")[1]!)
  let json = JSON.stringify({ ...rest, buffers: [{ byteLength: buffer!.byteLength }] })
  json += " ".repeat(-json.length & 3)
  const words = (...values: number[]) => String.fromCharCode(...new Uint8Array(new Uint32Array(values).buffer))
  return words(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a) + json + words(bin.length, 0x004e4942) + bin
}
export const fin = Three.gltf("data:model/gltf-binary;base64," + btoa(packed()))

export class RotorView extends Node.Service<RotorView>()("RotorView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Rotor>) {
    const { blade, metal } = yield* Art
    yield* Draw3D.Mesh.add("Blade", { geometry: blade, material: metal, castShadow: true })
  })
}) {}

/** Behind a drone and above it. It sees more the faster that drone is. */
class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.fnUntraced(function*({ speed }: { readonly speed: Effect.Effect<number> }) {
    yield* Node3D.place({ x: 0, y: 2.2, z: 5, rotation: Quat.fromAxisAngle(Vec3.unitX, -0.3) })
    yield* Draw3D.Camera.add("Camera", { fov: Effect.map(Node.between(speed), speed => 50 + 20 * speed) })
  })
}) {}

export class DroneView extends Node.Service<DroneView>()("DroneView", {
  make: Effect.fnUntraced(function*(drone: Node.Observed<typeof Drone>) {
    const flash = yield* Node.state(0), blast = yield* Node.state(0), whole = Effect.map(Node.leaving, gone => !gone)
    const finned = yield* Node.load(fin)
    yield* Node.connect(drone.fired, () => flash.set(1))
    yield* Node.frame(seconds => flash.update(now => Math.max(0, now - seconds * 4)))
    yield* Draw3D.Box.add("Hull", { scale: [0.8, 0.35, 1.2], color: 0xe4572e, lit: true, castShadow: true, visible: whole })
    yield* Draw3D.Model.add("Fin", { model: finned, position: [0, 0.15, 0.55], scale: 0.5, visible: whole })
    yield* Draw3D.Sphere.add("Muzzle", { position: [0, 0, -0.8], scale: flash.get, color: 0xffd166, visible: Effect.map(flash.get, now => now > 0) })
    yield* Draw3D.PointLight.add("Glow", { position: [0, 0.4, -1], color: 0xffb703, intensity: Effect.map(flash.get, now => now * 20) })
    yield* Node.follow(Rotor, RotorView)
    yield* Draw3D.Sphere.add("Blast", { scale: blast.get, color: 0xffa62b, opacity: 0.7, visible: Node.leaving })
    yield* Chase.add("Chase", { speed: drone.speed })
    yield* Node.ending(Effect.gen(function*() {
      for (const size of [1, 2, 3]) {
        yield* blast.set(size)
        yield* Effect.sleep("100 millis")
      }
    }))
    return { start: drone.start, flash: flash.get, blast: blast.get, leaving: Node.leaving }
  })
}) {}

const side = 24
export class SwarmView extends Node.Service<SwarmView>()("SwarmView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Swarm>) {
    const { tile, ground } = yield* Art
    yield* Draw3D.AmbientLight.add("Sky", { color: 0xbfd7ea, intensity: 1.2 })
    yield* Draw3D.DirectionalLight.add("Sun", { position: [4, 9, 3], intensity: 2.5, castShadow: true })
    // Hundreds of equal tiles are one thing to draw, and not a node each.
    yield* Three.paint(h => h.instances("tiles", tile, ground, side * side, (matrix, i) =>
      matrix.makeTranslation(i % side - side / 2, -0.05, Math.floor(i / side) - side / 2), { receiveShadow: true }))
    yield* Node.follow(Drone, DroneView)
  })
}) {}

/** A small map over the picture. It has its own camera, and stands still while the other one flies. */
export class SmallMap extends Node.Service<SmallMap>()("SmallMap", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof Drones> }) {
    yield* Draw3D.layer
    yield* Node.follow(Drone, Dot, { in: match })
    yield* Above.add("Above")
  })
}) {}
class Above extends Node.Service<Above>()("Above", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 30, y: 10, z: 12, rotation: Quat.fromAxisAngle(Vec3.unitX, -Math.PI / 2) })
    yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 48 })
  })
}) {}
class Dot extends Node.Service<Dot>()("Dot", {
  make: (_: Node.Observed<typeof Drone>) => Draw3D.Sphere.add("Dot", { scale: 2, color: 0xffffff })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(Drones, { props: { size: 3 } }))
    yield* SmallMap.add("Map", { match })
    yield* Node.follow(Swarm, SwarmView, { in: match })
    return { match }
  })
}) {}
export const PageView = Browser.surface(Page, { size: [640, 360] })
export const layer = Layer.merge(Art.layer, Three.configure({ background: 0x9ad1d4, shadows: true, antialias: true }).layer)
