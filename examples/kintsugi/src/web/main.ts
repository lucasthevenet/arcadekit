import { Cause, Data, Deferred, Effect } from "effect"
import { Asset } from "arcadekit/assets"
import { Browser, WebAudio } from "arcadekit/browser"
import { Duelist } from "../fight/controls.ts"
import { sparring } from "../fight/cpu.ts"
import { blank } from "../fight/rules.ts"
import { Menu } from "../game/game.ts"
import { usualDelay } from "../game/menu.ts"
import type { Weather } from "../net/link.ts"
import { rooms } from "../net/room.ts"
import { Lens } from "../view/theatre.ts"
import { createWorld } from "../view/world.ts"
import type { LinkStats } from "./lab.ts"
import { screens } from "./screens.ts"
import { services } from "./services.ts"
import { mixer } from "./sound.ts"
import "./style.css"

const app = document.getElementById("app")!
/** Browser tests wait for this before they look at the picture. */
const probe = { live: false, drawn: 0 }
Object.assign(window, { kintsugi: probe })

/** There is a graphics device, but it cannot run the ray tracer. */
class PictureFailed extends Data.TaggedError("PictureFailed")<{ readonly cause: unknown }> {}

const ways = (ticks: number) => ticks * 1000 / 60
const weather: Weather = { delay: ways(usualDelay), jitter: 6, felt: ways(usualDelay) }

const play = Effect.gen(function* () {
  yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  const sounds = yield* services
  const broken = yield* Deferred.make<never, PictureFailed>()
  const world = createWorld({
    onReady() {
      probe.live = true
      app.classList.add("live")
    },
    onFail: cause => void Effect.runFork(Deferred.fail(broken, new PictureFailed({ cause }))),
    onLightning: power => void Effect.runFork(sounds.thunder(power))
  })
  let link: () => LinkStats | undefined = () => undefined
  const slow = (ticks: number) => Effect.sync(() => void (weather.delay = ways(ticks)))
  const handle = yield* Browser.attach(screens({ ...sounds, slow }, world, () => link()), app, {
    actions: [Menu, Duelist, Lens], seats: 2, pads: { 0: 0, 1: 1 }
  })
  link = () => {
    // Only the lab asks, and then the duel is the only session of the page.
    const [duel] = handle.shell.sessions.values()
    if (!duel) return undefined
    const { confirmed, mispredicted, predicted, rollbacks } = duel.progress()
    return { ping: 2 * weather.felt, ahead: predicted - confirmed, rollbacks, wrong: mispredicted }
  }
  handle.clock.watch({
    drawn: frame => {
      if (probe.live) probe.drawn++
      if (frame.intervalMs !== null) world.sample(frame.intervalMs)
    }
  })
  yield* Effect.raceFirst(Browser.drive(handle, app), Deferred.await(broken))
}).pipe(
  Effect.scoped,
  Effect.provide([
    Asset.layer(),
    WebAudio.layer(mixer),
    rooms(weather, () => sparring(1, 1, Math.random, blank))
  ]),
  Effect.catchCause(cause =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      console.error(Cause.pretty(cause))
      const tag = (Cause.squash(cause) as { readonly _tag?: string } | null)?._tag
      app.className = "failed"
      app.textContent = tag === "RendererUnavailable" || tag === "PictureFailed"
        ? "Kintsugi is drawn with WebGPU, and this browser did not offer a device that can. " +
          "Try a current Chrome, Edge or Safari with hardware acceleration turned on."
        : "Something in the workshop broke. Load the page again to start over."
    })
  )
)
const fiber = Effect.runFork(play)
const stop = () => fiber.interruptUnsafe()
window.addEventListener("pagehide", event => {
  if (!event.persisted) stop()
})
if (import.meta.hot) import.meta.hot.dispose(stop)
