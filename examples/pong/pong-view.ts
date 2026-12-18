import { Effect, Fiber } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { WebPong } from "./pong-court.ts"

const target = document.getElementById("game")!
const run = Effect.runFork(BrowserHost.run(WebPong, {}, target))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
