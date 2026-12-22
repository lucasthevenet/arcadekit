/** The standalone page: mount the radio on `#ui` with a live forecast service. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Actions } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Live, RadioView } from "./commands.ts"

const bindings = Layer.provide(Actions.layerBindings({ key: "commands" }), KeyValueStore.layerMemory)
const screen = Screen.run(RadioView, document.getElementById("ui")!)
const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, Layer.mergeAll(Live, bindings))))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
