import { Effect, Layer } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D, Node3D } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Draw3D } from "@arcadekit/three"
import { Story } from "arcadekit/testing"
import * as Next from "../dist/audio/next.js"
const stage = (space: unknown) => ({ stage: { space }, draw: {}, open: () => Effect.die("no") }) as never
const dry = Layer.merge(Layer.succeed(Draw2D.Renderer2D, stage(Node2D.space)), Layer.succeed(Draw3D.Renderer3D, stage(Node3D.space)))
const run = <A>(test: Effect.Effect<A, any, any>, told: Next.Told[], late?: Record<string, number>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([dry, Next.device(told, late)])) as Effect.Effect<A>)
const go = (Page: any, n: number) => Effect.flatMap(Story.run(Browser.node(Page, (h: any) => h.div())), (s: any) => s.tick(n))

/** What the review of the design found, each with the rule that answers it. */
it("hears from the side that `lookAt` of a camera turns to", async () => {
  for (const [side, props] of [[0.7, {}], [-0.7, { lookAt: [0, 0, 100] }]] as const) {
    const told: Next.Told[] = []
    class Bell extends Node.Service<Bell>()("Bell", { make: Effect.gen(function*() {
      yield* Node3D.bind(Effect.succeed({ x: 10, y: 0, z: 0 }))
      yield* Next.Layers.add("Ring", { layers: { ring: { clip: "ring" } }, reach: 40 })
    }) }) {}
    class Eye extends Node.Service<Eye>()("Eye", { make: Effect.gen(function*() {
      yield* Node3D.bind(Effect.succeed({ x: 0, y: 0, z: 0 }))
      yield* Draw3D.Camera.add("Camera", props as never)
    }) }) {}
    class Page extends Node.Service<Page>()("Page", { make: Effect.andThen(Eye.add("Eye"), Bell.add("Bell")) }) {}
    await run(go(Page, 2), told)
    expect(told[0]).toMatchObject({ gain: 0.75, pan: side })
  }
})
it("passes an ear in space without a jump", async () => {
  const told: Next.Told[] = []
  class Bell extends Node.Service<Bell>()("Bell", { make: Effect.gen(function*() {
    const x = yield* Node.state(-3)
    yield* Node.process(x.update(n => n + 1))
    yield* Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 0 })))
    yield* Next.Layers.add("Ring", { layers: { ring: { clip: "ring" } }, reach: 900 })
  }) }) {}
  class Page extends Node.Service<Page>()("Page", { make: Effect.gen(function*() { yield* Draw3D.Camera.add("Camera", {}); yield* Bell.add("Bell") }) }) {}
  await run(go(Page, 6), told)
  const sides = told.flatMap(one => one._tag === "Stop" ? [] : [one.pan])
  for (let i = 1; i < sides.length; i++) expect(Math.abs(sides[i]! - sides[i - 1]!)).toBeLessThan(0.01)
})

it("gives a node without a place the kind of place that its picture has", async () => {
  const told: Next.Told[] = []
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.andThen(Node3D.bind(Effect.succeed({ x: 100, y: 0, z: 0 })), Draw3D.Camera.add("Camera", {}))
  }) {}
  class Page extends Node.Service<Page>()("Page", { make: Effect.gen(function*() {
    yield* Eye.add("Eye")
    const boom = yield* Next.Sound.add("Boom", { clip: "boom", reach: 50 })
    return { at: (x: number, z: number) => boom.play({ at: { x, y: 0, z } as never }) }
  }) }) {}
  await run(Effect.gen(function*() {
    const story: any = yield* Story.run(Browser.node(Page, h => h.div()))
    yield* story.tick(2)
    for (const [x, z] of [[100, 0], [0, 1000]] as const) { yield* story.click(Page, (page: any) => page.at(x, z)); yield* story.tick() }
  }), told)
  expect(told.map(one => one._tag === "Stop" ? 9 : one.gain)).toEqual([1, 0])
})
