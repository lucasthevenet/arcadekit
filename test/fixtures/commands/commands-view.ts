/** The standalone page: mount the radio on `#ui` with a live forecast service. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Live, RadioView } from "./commands.ts"

const bindings = Layer.provide(Input.layerBindings({ key: "commands" }), KeyValueStore.layerMemory)
const screen = Browser.run(RadioView, document.getElementById("ui")!)
const fiber = Effect.runFork(Effect.scoped(Effect.provide(screen, Layer.mergeAll(Live, bindings))))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
