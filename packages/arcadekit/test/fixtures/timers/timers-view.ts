/** What the standalone page runs: the whole tree on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { DefaultKeys, HandKeys, NightView } from "./timers.ts"

const bindings = Layer.provide(Input.layerStore({ key: "timers" }), KeyValueStore.layerMemory)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(NightView, document.getElementById("game")!).pipe(Effect.provide(Input.layer(DefaultKeys, HandKeys))))
    .pipe(Effect.provide(bindings))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
