import { Effect, Fiber } from "effect"
import { Browser } from "arcadekit/browser"
import { Pad, WebCourt } from "./court.ts"

const target = document.getElementById("game")!
const run = Effect.runFork(Effect.scoped(Browser.run(WebCourt, target, { actions: [Pad] })))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
