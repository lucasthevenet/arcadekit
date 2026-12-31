/** Land on a real WebGL surface. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as T from "three"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Land } from "arcadekit/land"
import { Draw3D, Three } from "@arcadekit/three"
import { presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

/** A page that shows a land, with a camera at `eye` that looks straight down. */
const shown = Effect.fnUntraced(function*(
  first: Land.Land, props: Partial<Draw3D.LandProps> = {}, height = 100, before: (scene: T.Scene, device: T.WebGLRenderer) => void = () => {}
) {
  let set!: (land: Land.Land) => Effect.Effect<void>, move!: (x: number, z: number) => Effect.Effect<void>
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.fnUntraced(function*() {
      const at = yield* Node3D.place({ x: 0, y: 300, z: 0, rotation: { x: -Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } })
      move = (x, z) => at.update(pose => ({ ...pose, x, z }))
      yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height, far: 1000 })
    })
  }) {}
  /** The land lies where it is, wherever this is. */
  class Aside extends Node.Service<Aside>()("Aside", {
    make: Effect.fnUntraced(function*() {
      const land = yield* Node.state(first)
      set = land.set
      yield* Node3D.place({ x: 77, y: 5, z: 3 })
      yield* Draw3D.Land.add("Land", { land: land.get, material: new T.MeshNormalMaterial(), ...props })
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.andThen(Eye.add("Eye"), Aside.add("Aside"))
  }) {}
  const element = yield* stage, scenes: T.Scene[] = [], devices: T.WebGLRenderer[] = []
  const { layer } = Three.configure({
    preserveDrawingBuffer: true, beforeRender: (scene, _, device) => { scenes[0] = scene; devices[0] = device; before(scene, device) }
  })
  const all = yield* Layer.build(Layer.merge(layer, services))
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [100, 100] }), element), all)
  const meshes = () => {
    const found = new Map<string, T.Mesh>()
    scenes[0]!.traverse(one => { if (one instanceof T.Mesh) found.set(one.name, one) })
    return found
  }
  const next = Effect.fnUntraced(function*() {
    yield* handle.tick
    const frame = devices[0]?.info.render.frame ?? 0
    yield* presentUntil(handle, () => (devices[0]?.info.render.frame ?? 0) > frame + 1)
  })
  yield* next()
  return {
    meshes, next, move: (x: number, z: number) => Effect.andThen(move(x, z), next()), set: (land: Land.Land) => Effect.andThen(set(land), next()),
    memory: () => devices[0]!.info.memory.geometries,
    /** The color at a place, with x to the right and z down. */
    color(x: number, z: number) {
      const gl = element.querySelector("canvas")!.getContext("webgl2")!, pixel = new Uint8Array(4)
      gl.readPixels(Math.floor(50 + x * 100 / height), Math.floor(50 - z * 100 / height), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return [...pixel.slice(0, 3)]
    }
  }
})
const black = [0, 0, 0]

it.live("draws the triangles that bodies stand on, and none in a hole", () => Effect.gen(function*() {
  const land = Land.make({ width: 80, depth: 72, at: { x: 5, z: -2 }, height: (x, z) => x > 20 && x < 30 && z > 0 && z < 10 ? undefined : Math.abs(x) / 3 + x * z / 60 })
  const { meshes, color } = yield* shown(land)
  expect([...meshes().keys()].sort()).toEqual(["0,0", "0,1", "0,2", "1,0", "1,1", "1,2", "2,0", "2,1", "2,2"])
  const ray = new T.Raycaster()
  let count = 0
  for (let i = 0; i < 400; i++) {
    const x = -36.63 + i * 13.7 % 83, z = -40.21 + i * 7.3 % 76, place = Land.placeAt(land, x, z)
    ray.set(new T.Vector3(x, 100, z), new T.Vector3(0, -1, 0))
    const hits = ray.intersectObjects([...meshes().values()])
    expect(hits).toHaveLength(place._tag === "Ground" ? 1 : 0)
    if (place._tag !== "Ground") continue
    count++
    expect(hits[0]!.point.y).toBeCloseTo(place.height, 4)
    expect(hits[0]!.uv!.x).toBeCloseTo(x, 3)
    expect(hits[0]!.uv!.y).toBeCloseTo(-z, 3)
  }
  expect(count).toBeGreaterThan(300)
  // It is seen from above, and the camera sees the hole and what is beside the land.
  expect(color(10, 20)).not.toEqual(black)
  expect(color(25, 5)).toEqual(black)
  expect(color(-45, 0)).toEqual(black)
}))

it.live("has the same light on both sides where two meshes meet", () => Effect.gen(function*() {
  const land = Land.make({ width: 64, depth: 64, height: (x, z) => 0.02 * x * x + 0.03 * z * z })
  const { meshes } = yield* shown(land)
  const normals = (name: string, column: number) => {
    const normal = meshes().get(name)!.geometry.getAttribute("normal")
    return Array.from({ length: 33 }, (_, row) => [0, 1, 2].map(axis => normal.getComponent(row * 33 + column, axis)))
  }
  expect(normals("0,0", 32)).toEqual(normals("1,0", 0))
  // The slope along z is that of the formula.
  const [, up, toward] = normals("0,0", 32)[10]!
  expect(-toward! / up!).toBeCloseTo(0.06 * -22, 3)
}))

it.live("makes only the meshes again whose heights are others", () => Effect.gen(function*() {
  const land = Land.make({ width: 128, depth: 128, height: () => 0 }), { meshes, set, memory } = yield* shown(land, {}, 140)
  const before = meshes(), dug = Land.edit(land, { x: -48, z: -48, radius: 4 }, () => -3)
  const other = () => [...meshes()].filter(([name, mesh]) => before.get(name) !== mesh).map(([name]) => name).sort()
  yield* set(dug)
  // It is in the middle of the first one. Those around share its border, and so its light.
  expect(other()).toEqual(["0,0", "0,1", "1,0", "1,1"])
  expect(meshes().size).toBe(16)
  expect(memory()).toBe(16)
  yield* set(Land.make({ width: 32, depth: 32, height: () => 1 }))
  expect([...meshes().keys()]).toEqual(["0,0"])
  expect(memory()).toBe(1)
}))

it.live("draws a large land only around the camera", () => Effect.gen(function*() {
  const { meshes, move } = yield* shown(Land.make({ width: 2048, depth: 2048, height: () => 0 }), { reach: 100, receiveShadow: true })
  const first = meshes()
  expect(first.size).toBeGreaterThan(30)
  expect(first.size).toBeLessThan(60)
  expect(first.get("32,32")!.receiveShadow).toBe(true)
  yield* move(20, 0)
  expect(meshes().get("32,32")).toBe(first.get("32,32"))
  yield* move(900, 900)
  expect(meshes().has("32,32")).toBe(false)
  expect(meshes().has("60,60")).toBe(true)
  expect(meshes().size).toBeLessThan(60)
}))

it.live("makes the nearest first, and not all for one picture", () => Effect.gen(function*() {
  const sizes: number[][] = []
  const { meshes, next } = yield* shown(Land.make({ width: 2048, depth: 2048, height: () => 0 }), {}, 100, scene => {
    scene.traverse(one => { if (one instanceof T.LOD) sizes.push(one.children.map(({ position }) => Math.hypot(position.x + 16, position.z + 16))) })
  })
  while (sizes.at(-1)!.length !== sizes.at(-3)?.length) yield* next()
  expect(meshes().size).toBeGreaterThan(800)
  const drawn = sizes.filter(({ length }) => length > 0)
  expect(drawn[0]).toHaveLength(32)
  expect(Math.max(...drawn[0]!)).toBeLessThan(150)
  drawn.slice(1).forEach((now, i) => expect(now.length - drawn[i]!.length).toBeLessThanOrEqual(32))
}))

it.live("stays in the picture when another camera looks at the scene too", () => Effect.gen(function*() {
  const far = new T.PerspectiveCamera(), target = new T.WebGLRenderTarget(32, 32)
  far.position.set(900, 100, 900)
  far.lookAt(900, 0, 899)
  let inside = false
  const look = (device: T.WebGLRenderer, scene: T.Scene) => {
    if (inside) return
    inside = true
    device.setRenderTarget(target)
    device.render(scene, far)
    device.setRenderTarget(null)
    inside = false
  }
  // Like a mirror, it looks while the picture is drawn, and once more before that.
  const mirror = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial())
  mirror.position.y = 250
  mirror.rotation.x = -Math.PI / 2
  mirror.onBeforeRender = (device, scene) => look(device, scene as T.Scene)
  const { meshes, next, color } = yield* shown(Land.make({ width: 2048, depth: 2048, height: () => 0 }), { reach: 100 }, 100, (scene, device) => {
    scene.add(mirror)
    look(device, scene)
  })
  yield* next()
  const before = meshes()
  expect(color(20, 20)).not.toEqual(black)
  expect(before.has("32,32") && before.has("60,60")).toBe(true)
  yield* next()
  expect([...meshes()].filter(([name, mesh]) => before.get(name) !== mesh)).toEqual([])
}))
