import { Effect, Layer } from "effect"
import { it } from "vitest"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Next from "../dist/audio/next.js"

const dry = Layer.succeed(Draw2D.Renderer2D, { stage: { space: Node2D.space }, draw: {} } as never)
const say = (...all: string[]) => process.stderr.write(all.join(" ") + "\n")
const count = 100
class Drone extends Node.Service<Drone>()("Drone", {
  make: ({ n }: { readonly n: number }) => Effect.gen(function*() {
    const place = yield* Node2D.place({ x: n, y: n })
    yield* Node.process(place.update(at => ({ ...at, x: at.x + 0.1 })))
  })
}) {}
class Sky extends Node.Service<Sky>()("Sky", {
  make: Effect.gen(function*() {
    const all = yield* Node.group("Drones", Drone)
    yield* Effect.forEach(Array.from({ length: count }, (_, n) => n), n => all.spawn({ n }))
  })
}) {}
const SkyGame = Node.simulation(Sky)
const page = (sounds: "none" | "still" | "placed") => {
  class View extends Node.Service<View>()("View", {
    make: (_: Node.Observed<typeof Drone>) => sounds === "none" ? Effect.void
      : Effect.asVoid(Next.Layers.add("Hum", { layers: { hum: { clip: "hum" } }, ...(sounds === "placed" && { reach: 1000 }) })) as Effect.Effect<void>
  }) {}
  return class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Draw2D.Camera.add("Camera", {})
      yield* Node.follow(Drone, View as never, { in: yield* Session.add("Sky", SkyGame) })
    })
  }) {} as any
}
it("costs", async () => {
  const rows: Record<string, number[]> = { none: [], still: [], placed: [] }
  for (let round = 0; round < 6; round++) for (const kind of ["none", "still", "placed"] as const) {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story: any = yield* Story.run(Browser.node(page(kind), (h: any) => h.div()) as any)
      yield* story.tick(120)
      const from = performance.now()
      yield* story.tick(300)
      if (round > 0) rows[kind]!.push((performance.now() - from) / 300)
    })).pipe(Effect.provide([dry, Next.device([])])) as Effect.Effect<void>)
  }
  for (const [kind, all] of Object.entries(rows)) say(kind.padEnd(7), "ms per tick, 5 rounds:", all.map(n => n.toFixed(3)).join(" "))
}, 60_000)
it("the numbers of the drone", async () => {
  const told: Next.Told[] = []
  class One extends Node.Service<One>()("One", { make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: -400, y: 0 })
    yield* Node.process(place.update(at => ({ ...at, x: at.x + 200 })))
  }) }) {}
  class View extends Node.Service<View>()("View", { make: (_: Node.Observed<typeof One>) => Next.Layers.add("Hum", { layers: { hum: { clip: "hum" } }, reach: 1000 }) }) {}
  class Page extends Node.Service<Page>()("Page", { make: Effect.gen(function*() {
    yield* Draw2D.Camera.add("Camera", {})
    yield* Node.follow(One, View, { in: yield* Session.add("One", Node.simulation(One)) })
  }) }) {}
  await Effect.runPromise(Effect.scoped(Effect.flatMap(Story.run(Browser.node(Page, h => h.div())), story => story.tick(6))).pipe(Effect.provide([dry, Next.device(told)])) as Effect.Effect<void>)
  say(told.map(one => one._tag === "Stop" ? "stop" : `${one.gain.toFixed(1)}/${one.pan.toFixed(1)}`).join("  "))
})
