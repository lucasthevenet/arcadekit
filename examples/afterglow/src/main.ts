/** Where the game meets the browser. Every service it needs is provided here and nowhere else. */
import { Cause, Effect, Layer } from "effect"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, WebAudio } from "arcadekit/browser"
import { IndexedDB, Save } from "arcadekit/save"
import { Flight, Menu } from "./controls.ts"
import * as Engine from "./sound/engine.ts"
import { music } from "./sound/score.ts"
import { GameView } from "./view/game.ts"

const element = document.getElementById("game")!

const play = Effect.gen(function*() {
  const unlocked = yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  const player = yield* Audio.music
  // Rendering the music takes a moment, so it starts before the player unlocks the sound.
  yield* Effect.forkScoped(Asset.preload([music]).pipe(
    Effect.andThen(unlocked),
    Effect.andThen(player.transition(music, { fadeMs: 1500, gain: 0.6, priority: 10 })),
    Effect.catch(Effect.logWarning)
  ))
  yield* Browser.run(GameView, element, { actions: [Flight, Menu] }).pipe(Effect.provide(Engine.layer(unlocked)))
})

const platform = Layer.mergeAll(
  Asset.layer(),
  WebAudio.layer({ maxVoices: 24, buses: { effects: { maxVoices: 12 } } }),
  // Some browsers lock storage away in a private window. The game then forgets its records with the page.
  Layer.catchCause(IndexedDB.layer("afterglow"), () => Save.memory)
)

/** Say what went wrong where the game would have been. */
const apologize = (text: string) => (reason: unknown) => Effect.sync(() => {
  console.error(reason)
  const message = document.createElement("p")
  message.className = "failed"
  message.role = "alert"
  message.textContent = text
  element.replaceChildren(message)
})

const run = Effect.runFork(Effect.scoped(play).pipe(
  Effect.provide(platform),
  Effect.catchTag("RendererUnavailable", apologize("Afterglow needs a browser with WebGL 2.")),
  Effect.catchCause(cause =>
    Cause.hasInterruptsOnly(cause) ? Effect.void : apologize("Afterglow ran into a problem. Reload the page to try again.")(Cause.pretty(cause)))
))
window.addEventListener("pagehide", ({ persisted }) => {
  // A page the browser keeps for the back button is only asleep.
  if (!persisted) run.interruptUnsafe()
})
