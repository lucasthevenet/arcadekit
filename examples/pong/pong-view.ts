import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Pad, WebCourt } from "./court.ts"

const target = document.getElementById("game")!
// Lumen Court has no rebinding screen, so its bindings live for the page: a standalone file has no origin to
// write to anyway. A game with a controls screen passes `KeyValueStore.layerStorage(() => localStorage)` here.
const bindings = Layer.provide(Actions.layerBindings({ key: "pong" }), KeyValueStore.layerMemory)
const run = Effect.runFork(
  Effect.scoped(Screen.run(WebCourt, target, { actions: [Pad] })).pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
