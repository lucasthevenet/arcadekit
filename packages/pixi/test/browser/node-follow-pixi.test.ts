/** Nodes that draw themselves look the same with PixiJS as on a canvas, and keep their Pixi objects. */
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import * as P from "pixi.js"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { compared, drawnBy, names, pixels, size, tiles } from "../../../arcadekit/test/draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"

const bare = Pixi.configure({ antialias: true, preserveDrawingBuffer: true }).layer

it.live.each(names)("draws %s as a canvas does", name => Effect.gen(function*() {
  const { other, drawn } = yield* compared(name, bare)
  expect(drawn).toBeGreaterThan(0.05)
  expect(other).toBeLessThan(0.0005)
}))

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*() {
    const at = yield* Node2D.place({ x: 0, y: 0 }), age = yield* Node.state(0)
    yield* Node.process(Effect.andThen(at.update(p => ({ ...p, x: p.x + 1 })), age.update(n => n + 1)))
    yield* Node.after("200 millis", Node.free)
    return { age: age.get }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const buoys = yield* Node.group("Buoys", Buoy)
    yield* buoys.spawn()
  })
}) {}
const Water = Node.simulation(Bay)

it.live("keeps the Pixi objects of a node for as long as it follows the game", () => Effect.gen(function*() {
  const sheet = tiles(), sparks = 500
  let zoom = 1, gone = 0, seen: P.Container | undefined
  class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
    make: Effect.fnUntraced(function*(buoy: Node.Observed<typeof Buoy>) {
      yield* Pixi.paint(h => h.batch("sparks", P.Texture.WHITE, sparks, (p, i) => { p.x = i % 50; p.y = 20 }))
      yield* Pixi.paint(h => Effect.map(buoy.age, age => [age > 3 ? h.circle("old", { radius: 2, fill: "red" }) : null]))
      yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: Effect.map(buoy.age, age => 4 + age), fill: "lime" })
      yield* Draw2D.Text.add("Name", { x: 0, y: 0, value: "B", font: "4px serif", fill: "white" })
      yield* Draw2D.Image.add("Picture", { x: -40, y: -8, width: 16, height: 16, image: sheet })
      yield* Node.fork(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => void gone++)), Effect.never))
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Match", Water)
      yield* Node.follow(Buoy, BuoyView, { in: match })
      yield* Draw2D.Camera.add("Camera", { zoom: Effect.sync(() => zoom) })
    })
  }) {}
  const renderer = Pixi.configure({ preserveDrawingBuffer: true, beforeRender: stage => { seen = stage } }).layer
  yield* Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Page, { size }), element)
    const every = (type: abstract new(...args: never) => P.Container) => {
      const found: P.Container[] = [], walk = (at: P.Container) => { if (at instanceof type) found.push(at); at.children.forEach(walk) }
      if (seen) walk(seen)
      return found
    }
    yield* handle.tick
    yield* presentUntil(handle, () => every(P.Sprite).length > 0)
    const before = [P.Graphics, P.Text, P.Sprite, P.ParticleContainer].map(type => every(type)[0])
    const [float, name, , crowd] = before as [P.Graphics, P.Text, P.Sprite, P.ParticleContainer]
    expect(crowd.particleChildren.length).toBe(sparks)
    const plain = name.resolution, small = float.context.bounds.width

    // A canvas that is painted again shows that, as it would on another canvas. This one was red at the left.
    const left = float.getGlobalPosition().x - 36
    const ctx = sheet.getContext("2d")!
    expect(pixels(element).at(left, 76)).toEqual([255, 0, 0])
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, 16, 16)
    present(handle)
    expect(pixels(element).at(left, 76)).toEqual([255, 255, 255])

    // What is seen larger is made again with more detail, and only when that doubles.
    zoom = 5
    present(handle)
    expect(name.resolution).toBe(8 * plain)
    const made = float.context.instructions[0]
    zoom = 7
    present(handle)
    expect(float.context.instructions[0]).toBe(made)
    // However large it is seen, there is an end to the pixels and corners it is made of.
    zoom = 100_000
    present(handle)
    expect(name.resolution).toBeGreaterThan(100)
    expect(name.resolution * (Math.max(name.width, name.height) + 2 * name.style.padding)).toBeLessThanOrEqual(2049)
    expect((float.context.instructions[0]!.data as { path: P.GraphicsPath }).path.instructions[0]!.data[2]).toBeCloseTo(2048)
    zoom = 1
    present(handle)
    expect(name.resolution).toBe(plain)

    for (let i = 0; i < 5; i++) yield* handle.tick
    present(handle)
    expect(float.context.bounds.width).toBeCloseTo(small + 10)
    expect(every(P.Graphics)).toHaveLength(2)
    expect([every(P.Graphics)[1], every(P.Text)[0], every(P.Sprite)[0], every(P.ParticleContainer)[0]]).toEqual(before)
    expect(before.some(one => one!.destroyed)).toBe(false)

    for (let i = 0; i < 20; i++) yield* handle.tick
    present(handle)
    expect(gone).toBe(1)
    expect(before.every(one => one!.destroyed)).toBe(true)
    expect(every(P.Graphics)).toEqual([])
  }).pipe(Effect.provide(Layer.merge(services, renderer)))
}).pipe(Effect.scoped))

it.live("masks a group for as long as it is cut, and keeps what is in it", () => Effect.gen(function*() {
  let cut = true, x = 0, seen: P.Container | undefined
  class Cut extends Node.Service<Cut>()("Cut", {
    make: () => drawnBy((draw, key) => {
      const dots = ["one", "two"].map((name, i) => draw.circle(name, { x: 10 + 20 * i, y: 10, radius: 8, fill: "lime" }))
      return cut ? draw.clip(key, { x, y: 0, width: 20, height: 20 }, dots) : draw.clip(key, { x: 0, y: 0, width: 200, height: 20 }, dots.slice(1))
    })
  }) {}
  const renderer = Pixi.configure({ preserveDrawingBuffer: true, beforeRender: stage => { seen = stage } }).layer
  yield* Effect.gen(function*() {
    const element = yield* stage, at = (x: number) => pixels(element).at(x, 10)
    const handle = yield* Browser.attach(Browser.surface(Cut, { size }), element)
    yield* presentUntil(handle, () => seen !== undefined)
    expect([at(10), at(30)]).toEqual([[0, 255, 0], [0, 0, 0]])
    const group = seen!.children[0]!, [one, two, mask] = group.children
    expect([group.children.length, group.mask]).toEqual([3, mask])
    x = 20
    present(handle)
    expect([at(10), at(30)]).toEqual([[0, 0, 0], [0, 255, 0]])
    expect([group.children[0], group.children[1], group.mask]).toEqual([one, two, mask])
    cut = false
    present(handle)
    expect([at(10), at(30)]).toEqual([[0, 0, 0], [0, 255, 0]])
    expect([one!.destroyed, two!.destroyed, mask!.destroyed]).toEqual([true, false, false])
  }).pipe(Effect.provide(Layer.merge(services, renderer)))
}).pipe(Effect.scoped))

it.live("ends the page with the reason when PixiJS cannot read a colour", () => Effect.gen(function*() {
  class Wrong extends Node.Service<Wrong>()("Wrong", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "no colour" })
    })
  }) {}
  const element = yield* stage
  const exit = yield* Effect.exit(Browser.run(Browser.surface(Wrong, { size }), element))
  const failed = Exit.isFailure(exit) && Cause.squash(exit.cause)
  expect(failed).toMatchObject({ _tag: "PaintFailed" })
  expect(String((failed as Error).cause)).toContain("no colour")
}).pipe(Effect.provide(Layer.merge(services, Pixi.layer)), Effect.scoped))
