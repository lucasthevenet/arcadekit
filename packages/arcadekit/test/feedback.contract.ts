import { Effect, type Layer, type Scope } from "effect"
import { Input } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Audio } from "arcadekit/audio"
import { Browser, type Draw2D, type Renderer, WebAudio } from "arcadekit/browser"
import { PadKeys } from "./fixtures/audio/cues.ts"
import { PracticeView } from "./fixtures/audio/feedback-canvas.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
declare const element: HTMLElement
const opening = Browser.run(PracticeView, element).pipe(Effect.provide(Input.layer(PadKeys)))
const device = WebAudio.layer()
export type Checks = [
  // A page that is heard carries the device, next to the renderer it draws with, and its sounds never fail the host. A host
  // fails only for an asset its store could not load or a surface that could not open, whether or not this page has one.
  Check<Equal<Effect.Services<typeof opening>, Audio.Mixer | Draw2D.Renderer2D | Scope.Scope>>,
  Check<Equal<Effect.Error<typeof opening>, Asset.LoadError | Renderer.Unavailable>>,
  // The device loads what is played, so the store is a matter of the entry alone. A game with Web Audio nodes of its own
  // finds the buses there too.
  Check<Equal<typeof device, Layer.Layer<Audio.Mixer | WebAudio.Device, Audio.AudioError, Asset.Store>>>
]
// @ts-expect-error no device was supplied
Effect.runPromise(Effect.scoped(opening))
