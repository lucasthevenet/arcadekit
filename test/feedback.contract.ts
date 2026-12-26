import { Effect, type Scope } from "effect"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, type Draw2D, type Renderer, WebAudio } from "arcadekit/browser"
import { Cues } from "./fixtures/audio/cues.ts"
import { PracticeView } from "./fixtures/audio/feedback-canvas.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
declare const element: HTMLElement
const Pad = Input.actions("Contract", { Boost: Input.button([Input.key("Space")]) })
const opening = Browser.run(PracticeView, element, { actions: [Pad] })
const shot = Audio.play(Cues.boost)
const streamed = Audio.stream("music.ogg")
const device = WebAudio.make()
export type Checks = [
  // A page that cues sound carries the device and the asset store, next to the renderer it draws with, and its cues
  // never fail the host. A host fails only for an asset its store could not load or a surface that could not open,
  // whether or not this page has one.
  Check<Equal<Effect.Services<typeof opening>, Asset.Store | Audio.Mixer | Draw2D.Renderer2D | Scope.Scope>>,
  Check<Equal<Effect.Error<typeof opening>, Asset.LoadError | Renderer.Unavailable>>,
  Check<Equal<Effect.Services<typeof shot>, Asset.Store | Audio.Mixer | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof streamed>, Audio.Mixer | Scope.Scope>>,
  Check<Equal<Effect.Success<typeof shot>, Audio.Voice>>,
  Check<Equal<Effect.Error<typeof device>, Audio.AudioError>>
]
// @ts-expect-error clip must be a sound
Audio.play(Asset.texture("car.png"))
// @ts-expect-error no device or store was supplied
Effect.runPromise(Effect.scoped(shot))
