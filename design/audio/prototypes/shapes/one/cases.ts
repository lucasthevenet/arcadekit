import { Effect, Layer } from "effect"
import { Input, Message, Mode, Node, Node2D, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Timeline } from "arcadekit/timeline"
import { Audio } from "./index.ts"
import { boom, boost, Boosted, calm, chase, Drone, Exploded, finish, Finished, hall, hum, Keys, MenuKeys, PadKeys, RaceGame, SkyGame } from "../game.ts"

// Case 1
const Mix = Audio.buses({ music: {}, effects: { maxVoices: 12, sends: { hall: 0.3 } }, hall: { reverb: { impulse: hall } } })

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    const boosted = yield* Audio.Sound.add("Boost", { clip: boost, bus: Mix.effects })
    const over = yield* Audio.Sound.add("Finish", { clip: finish, bus: Mix.effects, priority: 5 })
    yield* Node.connect(race.heard(Boosted), () => boosted.play())
    yield* Node.connect(race.heard(Finished), () => over.play())
  })
}) {}
const PracticeView = Browser.node(Practice, h => h.main("Listen"))
export const play = (element: HTMLElement) =>
  Audio.prepare(finish).pipe(
    Effect.andThen(Browser.run(PracticeView, element)),
    Effect.scoped,
    Effect.provide([Input.layer(PadKeys), Layer.provideMerge(Audio.webAudio(), Asset.layer())])
  )
export const test = Effect.gen(function*() {
  const heard: string[] = []
  const story = yield* Story.run(PracticeView).pipe(
    Effect.provide([Input.layer(PadKeys), Audio.silent({ trace: event => { if (event._tag === "Play") heard.push(event.node) } })]))
  yield* story.tap(0, Input.key("Space"))
  yield* story.tick(3)
  return heard // ["Practice/Boost"]
})

// Case 3
class DroneView extends Node.Service<DroneView>()("DroneView", {
  make: Effect.fn(function*(drone: Node.Observed<typeof Drone>) {
    yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 9, fill: "white" })
    yield* Audio.Loop.add("Hum", { clip: hum, bus: Mix.effects, reach: 900, rate: Effect.map(drone.thrust, t => 0.8 + 0.5 * t) })
  })
}) {}
class SkyView extends Node.Service<SkyView>()("SkyView", {
  make: Effect.gen(function*() {
    const sky = yield* Session.add("Sky", SkyGame)
    yield* Node.follow(Drone, DroneView, { in: sky })
    yield* Draw2D.Camera.add("Camera", { zoom: 2 })
    const booms = yield* Audio.Sound.add("Boom", { clip: boom, bus: Mix.effects, reach: 2000 })
    yield* Node.connect(sky.heard(Exploded), ({ x, y }) => booms.play({ at: { x, y } }))
  })
}) {}
// Hear from the player, and not from the camera.
class Ears extends Node.Service<Ears>()("Ears", { make: Effect.andThen(Node2D.bind(Effect.succeed({ x: 4, y: 0 })), Audio.listen) }) {}

// Case 4
class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ chased }: { readonly chased: Node.Reading<boolean> }) {
    yield* Audio.Layers.add("Music", {
      bus: Mix.music, priority: 10, fade: "700 millis",
      layers: {
        calm: { clip: calm, gain: Effect.map(chased, on => on ? 0.3 : 1) },
        chase: { clip: chase, gain: Effect.map(chased, on => on ? 1 : 0) }
      }
    })
  })
}) {}

// Case 5
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Score.add("Score", { chased: Effect.succeed(false) })
    yield* Mode.make<{ play: void; menu: void }>()("Screen", "play", screen => ({
      play: Node.connect(Seat.anyone.pressed(Keys.Menu), () => screen.go("menu")),
      menu: Effect.gen(function*() {
        yield* Audio.hold(Mix.music, { lowpass: 500, gain: 0.6, fade: "250 millis" })
        yield* Node.connect(Seat.anyone.pressed(Keys.Menu), () => screen.go("play"))
      })
    }))
    yield* SkyView.add("Sky")
    yield* Ears.add("Ears")
    const line = yield* Audio.Sound.add("Line", { clip: Audio.stream("/line.ogg") })
    yield* Timeline.make({ autoplay: true, play: Timeline.sequence(Timeline.wait("1 second"), Timeline.call(line.play())) })
  })
}) {}
const PageView = Browser.node(Page, h => h.main("Page"))
export const page = (element: HTMLElement) => Browser.run(PageView, element).pipe(
  Effect.provide([Canvas.layer, Input.layer(MenuKeys), Layer.provideMerge(Audio.webAudio(), Asset.layer())]))

// These do not compile
// @ts-expect-error no such bus
void Mix.musci
// @ts-expect-error no such bus to send to
Audio.buses({ effects: { sends: { hal: 0.3 } }, hall: {} })
// @ts-expect-error a stream has no exact start, so it is no layer
Audio.Layers.add("Music", { layers: { a: { clip: Audio.stream("/a.ogg") } } })
// @ts-expect-error a sound that is played has no loop
Audio.Sound.add("Engine", { clip: hum, loop: true })
class Loud extends Node.Service<Loud>()("Loud", { make: Audio.Loop.add("Hum", { clip: hum }) }) {}
// @ts-expect-error a game plays no sound
Session.add("Loud", Node.simulation(Loud))
// @ts-expect-error a page with sounds needs a device
export const mute: Effect.Effect<unknown, never, never> = Effect.scoped(Story.run(Browser.node(Loud, h => h.main("x"))))
void Message

// In the node of a room: what is heard in there sounds like the hall.
export const inside = Audio.hold(Mix.effects, { sends: { hall: 0.8 }, fade: "400 millis" })
// @ts-expect-error there is no bus "hal"
export const wrongRoom = Audio.hold(Mix.effects, { sends: { hal: 0.8 } })
