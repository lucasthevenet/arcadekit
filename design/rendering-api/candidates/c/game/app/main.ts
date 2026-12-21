import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Browser, type Session } from "../../api/index.ts"
import { Exit, Screenshot } from "./logic.ts"
import { GameView } from "./view.ts"

declare const Online: Layer.Layer<Session.Transport>

const services = Layer.mergeAll(
  Screenshot.toLayer(() => Effect.sync(() => { document.querySelector("canvas")?.toBlob(() => {}) })),
  Exit.toLayer(() => Effect.sync(() => { window.close() })),
  Online,
  KeyValueStore.layerMemory
)

/** `?room=x` races online. Without it, two players share this machine. */
const room = new URLSearchParams(location.search).get("room")
Effect.runFork(Browser.run(GameView, { room }, document.body, { seats: room ? 1 : 2 }).pipe(Effect.provide(services)))
