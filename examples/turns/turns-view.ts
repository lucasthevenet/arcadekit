/** What the standalone page runs: the whole tree on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Keys, TableView } from "./turns.ts"

// One draft at a time and no rebinding screen, so the bindings live for the page.
const bindings = Layer.provide(Actions.layerBindings({ key: "turns" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Screen.run(TableView, document.getElementById("game")!, { actions: [Keys] }))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
