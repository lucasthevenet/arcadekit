/** What the standalone page runs: the whole workshop on the element the page provides. */
import { Effect, Fiber, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Hands, WorkshopView } from "./inventory.ts"

const input = Layer.merge(
  Input.layer(Input.bind(Hands, { Split: [], Return: [], Act: [], Again: [] })),
  Layer.provide(Input.layerStore({ key: "inventory" }), KeyValueStore.layerMemory)
)
const fiber = Effect.runFork(
  Effect.scoped(Browser.run(WorkshopView, document.getElementById("game")!)).pipe(Effect.provide(input))
)
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
