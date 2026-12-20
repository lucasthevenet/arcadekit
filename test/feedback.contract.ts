import { Requests, RunRequested } from "./requests.ts"
import { Context, Effect, Schema, type Scope } from "effect"
import { Html } from "effect/ui/html"
import { Scene, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { WebAudio } from "arcadekit/browser"
import { Select, Ui } from "arcadekit/ui"
import { Cues, Practice } from "../examples/audio/cues.ts"
import { Hud, RaceHud } from "../examples/audio/hud.ts"
import { Boost, Finished, Race } from "../examples/race/race.ts"
import { Lobby, Start } from "../examples/relay/relay.ts"

type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
class Log extends Context.Service<Log, { log: (value: number) => void }>()("HUD/Log") {}
const opening = Session.open(Practice, { runId: "practice" })
declare const match: Effect.Success<typeof opening>
declare const session: Session.Session<typeof Race.spec>
declare const menu: Session.Session<typeof Lobby.spec>
declare const element: HTMLElement

const shot = Audio.play(Cues.boost)
const streamed = Audio.stream("music.ogg")
const device = WebAudio.make()
const display = Ui.mount(match, Hud, element)
const panel = Ui.custom(Race, {
  props: m => m.charges,
  mount: (_: string, initial, send) => Effect.gen(function*() {
    const service = yield* Log
    service.log(initial)
    send(new Boost())
    return service.log
  })
})
const controls = Ui.mount(session, panel, "controls")
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Asset.Store | Audio.Mixer | Scope.Scope>>,
  Check<Equal<Effect.Error<typeof opening>, Audio.AudioError | Asset.LoadError>>,
  Check<Equal<Effect.Services<typeof display>, Scope.Scope>>,
  Check<Equal<Effect.Services<typeof controls>, Log | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof shot>, Asset.Store | Audio.Mixer | Scope.Scope>>,
  Check<Equal<Effect.Services<typeof streamed>, Audio.Mixer | Scope.Scope>>,
  Check<Equal<Effect.Success<typeof shot>, Audio.Voice>>,
  Check<Equal<Effect.Error<typeof device>, Audio.AudioError>>
]

const Score = Html.component({
  name: "Score", model: Schema.Int, props: Schema.Struct({ progress: Schema.Int }), message: Schema.Never
}).make({
  init: () => 0, update: () => 0, view: h => h.span.children(String(h.props.progress))
})
Ui.overlay(Race, Score, { props: Select.struct({ progress: m => m.distance }) })
Ui.mount(session, Hud, element)
// @ts-expect-error overlay target must be an Element
Ui.mount(session, Hud, "id")
// @ts-expect-error this session runs a different scene
Ui.mount(menu, Hud, element)
// @ts-expect-error the selector must provide all props
Ui.overlay(Race, RaceHud, { props: m => ({ charges: m.charges }), messages: { RequestedBoost: () => new Boost() } })
// @ts-expect-error each emitted event needs an message mapping
Ui.overlay(Race, RaceHud, { props: m => m })
// @ts-expect-error the mapped message belongs to a different scene
Ui.overlay(Race, RaceHud, { props: m => m, messages: { RequestedBoost: () => new Start({ runId: "foo" }) } })
// @ts-expect-error the selector only sees the race model
Ui.overlay(Race, Score, { props: Select.struct({ progress: m => m.gold }) })
// @ts-expect-error clip must be a sound
Audio.play(Asset.texture("car.png"))
// @ts-expect-error speculative playback has no confirmation contract
Audio.on(Race, Finished, { clip: Cues.finish, delivery: "predicted" })
// @ts-expect-error the cue must belong to a declared event
Audio.on(Race, RunRequested, { clip: Cues.finish })
// @ts-expect-error this composition does not include Lobby
Practice.pipe(Scene.withPolicy(Audio.on(Requests, RunRequested, { clip: Cues.boost })))
// @ts-expect-error no device or store was supplied
Effect.runPromise(Effect.scoped(shot))
// @ts-expect-error the match is closed over its registered scenes
match.send(Lobby, new Start({ runId: "lobby" }))
