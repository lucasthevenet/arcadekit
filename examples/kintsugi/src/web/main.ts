import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, WebAudio } from "arcadekit/browser"
import { Duelist } from "../fight/controls.ts"
import { Menu } from "../game/game.ts"
import { Lens } from "../view/theatre.ts"
import { createWorld } from "../view/world.ts"
import { screens } from "./screens.ts"
import { services } from "./services.ts"
import "./style.css"

const app = document.getElementById("app")!
/** Browser tests wait for this before they look at the picture. */
const probe = { live: false, drawn: 0 }
Object.assign(window, { kintsugi: probe })

const play = Effect.gen(function* () {
  yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  const world = createWorld()
  world.whenReady(() => {
    probe.live = true
    app.classList.add("live")
  })
  const handle = yield* Browser.attach(screens(yield* services, world), app, {
    actions: [Menu, Duelist, Lens], seats: 2, pads: { 0: 0, 1: 1 }
  })
  handle.clock.watch({
    drawn: frame => {
      if (probe.live) probe.drawn++
      if (frame.intervalMs !== null) world.sample(frame.intervalMs)
    }
  })
  yield* Browser.drive(handle, app)
}).pipe(
  Effect.scoped,
  Effect.provide([
    Asset.layer(),
    WebAudio.layer(),
    Layer.provide(Input.layerBindings({ key: "kintsugi" }), KeyValueStore.layerMemory)
  ]),
  Effect.catchCause(cause =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      app.className = "failed"
      app.textContent = "Kintsugi is drawn with WebGPU, and this browser did not offer a device. " +
        "Try a current Chrome, Edge or Safari with hardware acceleration turned on."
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
