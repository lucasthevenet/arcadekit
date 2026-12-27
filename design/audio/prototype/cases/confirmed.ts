// A one-shot on a confirmed message, one on a signal of a game node, and one on a press.
import { Effect, Random, Schema } from "effect"
import { Input, Message, Node, Node2D, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import * as Audio from "../audio/Audio.ts"
import * as WebAudio from "../audio/WebAudio.ts"

class Lap extends Message.make("Lap", { left: Schema.Int }) {}
class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.gen(function*() {
    yield* Node2D.place({ x: 40, y: 40 })
    const crashed = yield* Node.signal<number>()
    // Its last word, in the tick in which it goes.
    yield* Node.after("3 seconds", Effect.andThen(crashed.emit(0.8), Node.free))
    return { crashed }
  })
}) {}
class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const karts = yield* Node.group("Karts", Kart)
    yield* karts.spawn()
    yield* Node.every("10 seconds", Node.announce(new Lap({ left: 1 })))
  })
}) {}
const RaceGame = Node.simulation(Race, { emits: [Lap] })

export const Ui = Input.actions("Ui", { Open: Input.button() })
const ui = Audio.bus("ui"), effects = Audio.bus("effects", { maxVoices: 12 })
const bell = Asset.sound("/bell.ogg"), click = Asset.sound("/click.ogg")
const crash = [Asset.sound("/crash-1.ogg"), Asset.sound("/crash-2.ogg")] as const

class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    yield* Draw2D.Rect.add("Body", { x: -8, y: -4, width: 16, height: 8, fill: "tomato" })
    // Heard from where the kart is, or was. Another one of the clips each time, and never quite the same.
    yield* Audio.cue(kart.crashed.confirmed, crash, force =>
      Effect.map(Random.nextBetween(0.9, 1.1), rate => ({ bus: effects, from: Audio.point2D(), gain: force, rate })))
  })
}) {}
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Node.follow(Kart, KartView, { in: race })
    // What a match announces is confirmed.
    yield* Audio.cue(race.heard(Lap), bell, ({ left }) => ({ rate: left === 1 ? 1.5 : 1, priority: 5 }))
    // A press is of this page. It follows the finger, and nothing takes it back.
    yield* Audio.cue(Seat.anyone.pressed(Ui.Open), click, { bus: ui })
  })
}) {}

// The whole program. Nothing in it unlocks the device or watches whether the page is hidden.
export const program = Browser.run(Browser.surface(Page, { size: [320, 180] }), document.body).pipe(
  Effect.provide([Canvas.layer, Input.layer(Input.bind(Ui, { Open: [Input.key("Enter")] })), WebAudio.layer()]),
  Effect.provide(Asset.layer()),
  Effect.scoped
)
