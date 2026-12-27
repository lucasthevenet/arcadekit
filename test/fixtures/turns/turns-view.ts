/** What the standalone page runs: the whole tree on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Keys, OrchardGame, ParlorView } from "./turns.ts"

// One draft at a time and no rebinding screen, so the bindings live for the page.
const bindings = Layer.provide(Input.layerBindings({ key: "turns" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(ParlorView, document.getElementById("game")!, { input: [Keys, OrchardGame] }))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
