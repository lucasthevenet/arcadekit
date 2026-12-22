/** What the standalone page runs: the whole tree on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Keys, NightView } from "./timers.ts"

const bindings = Layer.provide(Actions.layerBindings({ key: "timers" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Screen.run(NightView, document.getElementById("game")!, { actions: [Keys] }))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
