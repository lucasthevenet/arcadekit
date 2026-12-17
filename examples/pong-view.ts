import { Effect, Fiber } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { Pong } from "./pong.ts"

const canvas = document.querySelector("canvas")!
const run = Effect.runFork(BrowserHost.run(Pong, {}, canvas))
window.addEventListener("pagehide", () => Effect.runFork(Fiber.interrupt(run)), { once: true })
