import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import * as WebAudio from "../../../audio/WebAudio.ts"
import { graphics, quality } from "./graphics.ts"
import { MenuKeys, PilotKeys } from "./keys.ts"
import { screen } from "./screen.ts"
import { platform } from "./services.ts"
import "@fontsource-variable/archivo/standard.css"
import "@fontsource/jersey-10/latin-400.css"
import "./style.css"

const app = document.getElementById("app")!
const play = Effect.gen(function* () {
  const handle = yield* Browser.attach(screen, app).pipe(Effect.provide(Input.layer(MenuKeys, PilotKeys)))
  handle.clock.watch({
    drawn: frame => {
      if (frame.intervalMs !== null) quality.sample(frame.intervalMs)
    }
  })
  yield* Browser.drive(handle, app)
}).pipe(
  Effect.scoped,
  Effect.provide(platform),
  Effect.provide([
    graphics,
    Layer.provide(WebAudio.layer(), Asset.layer()),
    Layer.provide(Input.layerStore({ key: "ion-rush" }), KeyValueStore.layerMemory)
  ]),
  Effect.catchCause(cause =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      app.textContent = "Unable to start Ion Rush. Enable WebGL 2 and reload to try again."
      console.error(cause)
    })
  )
)
const fiber = Effect.runFork(play)
const stop = () => fiber.interruptUnsafe()
window.addEventListener("pagehide", event => {
  if (!event.persisted) stop()
})
if (import.meta.hot) import.meta.hot.dispose(stop)
