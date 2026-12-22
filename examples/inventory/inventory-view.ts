/** What the standalone page runs: the whole workshop on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { BenchView } from "./inventory.ts"

const bindings = Layer.provide(Actions.layerBindings({ key: "inventory" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Screen.run(BenchView, document.getElementById("game")!, {})).pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
