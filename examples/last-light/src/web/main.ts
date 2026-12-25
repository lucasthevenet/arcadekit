import { Cause, Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, WebAudio } from "arcadekit/browser"
import { Game, Menu } from "../game/game.ts"
import { Ride, type RideState } from "../ride/contract.ts"
import { Skater } from "../ride/controls.ts"
import { makeWorld } from "../world/world.ts"
import { screen } from "./screen.ts"
import { services } from "./services.ts"
import { makeSound, speaker, type RideSound } from "./sound.ts"
import "@fontsource-variable/archivo/standard.css"
import "./style.css"

/** What the player hears of a ride: himself, and the others from where he is. */
function heard({ player, rival, cars, pace }: RideState): RideSound {
  const from = ({ s, u, v }: { readonly s: number; readonly u: number; readonly v: number }) =>
    ({ gap: s - player.s, side: u - player.u, v })
  const { v, tuck, slide, strain, fallen } = player
  return {
    v, tuck, slide, strain, pace,
    fallen: fallen && fallen.ticks / 60,
    rival: rival.fallen ? null : from(rival),
    cars: cars.map(car => ({ ...from(car), direction: car.direction }))
  }
}

const app = document.getElementById("app")!
const play = Effect.gen(function* () {
  yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  const world = yield* makeWorld
  const sound = yield* makeSound
  const handle = yield* Browser.attach(screen(services(world, sound), world), app, { actions: [Menu, Skater] })
  handle.clock.watch({
    drawn: ({ intervalMs }) => {
      if (intervalMs !== null) world.quality.sample(intervalMs)
      // Behind the start screen only the evening is heard.
      const riding = Session.at(handle.shell.state).model(Game)?.ride?.demo === false
      const ride = riding ? [...handle.shell.sessions.values()][0]?.model(Ride) : undefined
      sound.ride(ride ? heard(ride) : null)
    }
  })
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
