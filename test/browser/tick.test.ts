/** `h.tick` on an HTML view: the tick it draws, counted by the page or by the session the node is in. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const memory = Layer.provide(Input.layerBindings({ key: "tick" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

const counting = Effect.gen(function*() {
  const steps = yield* Node.state(0)
  yield* Node.process(steps.update(n => n + 1))
  return steps.get
})
class Inner extends Node.Service<Inner>()("Inner", { make: () => Effect.map(counting, steps => ({ steps })) }) {}
const InnerView = Browser.node(Inner, (h, inner) => Effect.map(inner.steps, steps =>
  h.p.attrs({ class: "inner", "data-tick": String(h.tick), "data-steps": String(steps) })))

class Outer extends Node.Service<Outer>()("Outer", {
  make: Effect.fnUntraced(function*() {
    const game = yield* Session.add("Game", Session.local(Node.simulation(Inner)))
    return { game, steps: yield* counting }
  })
}) {}
const OuterView = Browser.node(Outer, (h, outer) => Effect.map(outer.steps, steps =>
  h.div.attrs({ class: "outer", "data-tick": String(h.tick), "data-steps": String(steps) })
    .children(h.session(outer.game, InnerView))))

it.live("a view reads the tick it draws, on this machine and in its session", () =>
  Effect.gen(function*() {
    const element = yield* Effect.acquireRelease(Effect.sync(() => {
      const made = document.createElement("div")
      document.body.append(made)
      return made
    }), made => Effect.sync(() => made.remove()))
    yield* Effect.forkScoped(Browser.run(OuterView, element, {}).pipe(Effect.provide(memory)))
    const read = (at: string) => element.querySelector(at)?.getAttribute("data-tick")
    yield* until(() => expect(Number(read(".inner") ?? 0)).toBeGreaterThan(2))
    for (const at of [".outer", ".inner"]) {
      const node = element.querySelector(at)!
      // Every tick runs a process once, so the view's tick is the number of steps behind it.
      expect(node.getAttribute("data-tick")).toBe(node.getAttribute("data-steps"))
    }
  }))
