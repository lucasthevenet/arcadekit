import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { graphics, quality } from "./graphics.ts"
import { MenuKeys, PilotKeys } from "./keys.ts"
import { screen } from "./screen.ts"
import { platform } from "./services.ts"
import { Audio } from "../../audio.ts"
import "@fontsource-variable/archivo/standard.css"
import "@fontsource/jersey-10/latin-400.css"
import "./style.css"

const app = document.getElementById("app")!
const play = (context?: AudioContext) => Effect.gen(function* () {
  const handle = yield* Browser.attach(screen, app).pipe(Effect.provide(Input.layer(MenuKeys, PilotKeys)))
  handle.clock.watch({
    drawn: frame => {
      if (frame.intervalMs !== null) quality.sample(frame.intervalMs)
    }
  })
  yield* Browser.drive(handle, app)
}).pipe(
  Effect.scoped,
  Effect.provide([
    platform,
    graphics,
    Layer.provide(Audio.layer(context && { context }), Asset.layer()),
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
// The proof hands in a device that it records.
export const game = (context?: AudioContext) => {
  const fiber = Effect.runFork(play(context))
  window.addEventListener("pagehide", event => {
    if (!event.persisted) fiber.interruptUnsafe()
  })
}
