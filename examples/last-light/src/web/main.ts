import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, WebAudio } from "arcadekit/browser"
import { Menu } from "../game/menu.ts"
import { Platform } from "../game/platform.ts"
import { Skater } from "../ride/controls.ts"
import { makeWorld } from "../world/world.ts"
import { screen } from "./screen.ts"
import { services } from "./services.ts"
import { makeSound, speaker } from "./sound.ts"
import { listen } from "./sound/listen.ts"
import "@fontsource-variable/archivo/standard.css"
import "./style.css"

const app = document.getElementById("app")!
const play = Effect.gen(function* () {
  yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  const world = yield* makeWorld
  const sound = yield* makeSound
  const handle = yield* Browser.attach(screen, app, { actions: [Menu, Skater], props: { world } }).pipe(
    Effect.provide(world.layer),
    Effect.provideService(Platform, services(world, sound))
  )
  handle.clock.watch({
    drawn: ({ intervalMs }) => {
      if (intervalMs !== null) world.quality.sample(intervalMs)
      handle.read(
        Effect.fnUntraced(function* ({ run: runs, roads }) {
          const run = yield* runs
          // Behind the start screen only the place is heard.
          const ride = run && !run.demo ? listen(yield* run.ride, world.fallen()) : null
          sound.ride(run?.course ?? (yield* roads.picked), ride)
        })
      )
    }
  })
  yield* Effect.forkScoped(sound.prepare)
  if (import.meta.env.DEV) Object.assign(window, { handle })
  yield* Browser.drive(handle, app)
}).pipe(
  Effect.scoped,
  Effect.provide([
    speaker,
    Asset.layer(),
    Layer.provide(Input.layerBindings({ key: "last-light" }), KeyValueStore.layerMemory)
  ]),
  Effect.catchCause(cause =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      app.textContent = "Last Light has stopped. Reload the page to ride again."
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
