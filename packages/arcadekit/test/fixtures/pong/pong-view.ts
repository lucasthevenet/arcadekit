import { Effect, Fiber } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { PadKeys, WebCourt } from "./court.ts"

const target = document.getElementById("game")!
const run = Effect.runFork(Browser.run(WebCourt, target).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)]), Effect.scoped))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
