import { Effect, Fiber } from "effect"
import { Browser, Canvas } from "arcadekit/browser"
import { Pad, WebCourt } from "./court.ts"

const target = document.getElementById("game")!
const run = Effect.runFork(Browser.run(WebCourt, target, { actions: [Pad] }).pipe(Effect.provide(Canvas.layer), Effect.scoped))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
