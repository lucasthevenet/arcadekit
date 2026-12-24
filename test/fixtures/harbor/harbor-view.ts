/** What the standalone page runs: the whole tree on the element the page provides. */
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import { play } from "./main.ts"

const fiber = Effect.runFork(play(document.getElementById("ui")!))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(fiber)), { once: true })
