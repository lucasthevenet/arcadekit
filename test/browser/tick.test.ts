/** `h.tick` on an HTML view: the commit it draws, counted by the tier the node belongs to. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"

const memory = Layer.provide(Actions.layerBindings({ key: "tick" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 5000, interval: 10 }))

const counter = Schema.Struct({ steps: Schema.Int })

const Inner = Scene.simulation({ name: "Inner", model: counter, shares: ({ model }) => model })
const InnerLogic = Inner.logic({ init: () => ({ steps: 0 }), step: $ => $.evolve({ steps: n => n + 1 }) })
const InnerView = Screen.scene(InnerLogic).make({
  view: (h, seen) => h.p.attrs({ class: "inner", "data-tick": String(h.tick), "data-steps": String(seen.steps) })
})

const Outer = Scene.local({ name: "Outer", model: counter })
const OuterLogic = Outer.logic({
  init: () => ({ steps: 0 }),
  children: () => ({ game: Session.local(InnerLogic) }),
  step: $ => $.evolve({ steps: n => n + 1 })
})
const OuterView = Screen.scene(OuterLogic).make({
  view: (h, seen) =>
    h.div.attrs({ class: "outer", "data-tick": String(h.tick), "data-steps": String(seen.steps) })
      .children(h.children.game(InnerView))
})

it.live("a view reads the tick of the commit it draws, on this machine and in its session", () =>
  Effect.gen(function*() {
    const element = yield* Effect.acquireRelease(Effect.sync(() => {
      const made = document.createElement("div")
      document.body.append(made)
      return made
    }), made => Effect.sync(() => made.remove()))
    yield* Effect.forkScoped(Screen.run(OuterView, element, {}).pipe(Effect.provide(memory)))
    const read = (at: string) => element.querySelector(at)?.getAttribute("data-tick")
    yield* until(() => expect(Number(read(".inner") ?? 0)).toBeGreaterThan(2))
    for (const at of [".outer", ".inner"]) {
      const node = element.querySelector(at)!
      // Every tick runs `step` once, so the view's tick is the number of steps behind it.
      expect(node.getAttribute("data-tick")).toBe(node.getAttribute("data-steps"))
    }
  }))
