/** What the standalone page runs: the whole workshop on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { WorkshopView } from "./inventory.ts"

const bindings = Layer.provide(Input.layerBindings({ key: "inventory" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(WorkshopView, document.getElementById("game")!, {})).pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
