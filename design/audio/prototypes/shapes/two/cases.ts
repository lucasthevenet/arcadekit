import { Effect, Layer } from "effect"
import { Input, Mode, Node, Node2D, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { Audio } from "./index.ts"
import { boom, boost, Boosted, calm, chase, Drone, Exploded, finish, Finished, hall, hum, Keys, MenuKeys, PadKeys, RaceGame, SkyGame } from "../game.ts"

// Case 1
const RaceSounds = Audio.sheet({ boost: { clip: boost }, finish: { clip: finish, priority: 5 } })

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Audio.mix({ maxVoices: 12, reverb: { impulse: hall, wet: 0.3, dry: 1 } })
    const sounds = yield* Audio.add("Sounds", RaceSounds)
    yield* Node.connect(race.heard(Boosted), () => sounds.play("boost"))
    yield* Node.connect(race.heard(Finished), () => sounds.play("finish"))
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
    Effect.provide([Input.layer(PadKeys), Audio.silent({ trace: event => { heard.push(event.sound) } })]))
  yield* story.tap(0, Input.key("Space"))
  yield* story.tick(3)
  return heard // ["boost"]
})

// Case 3
const DroneSounds = Audio.sheet({ hum: { clip: hum, loop: true } })
const SkySounds = Audio.sheet({ boom: { clip: boom } })
class DroneView extends Node.Service<DroneView>()("DroneView", {
  make: Effect.fn(function*(drone: Node.Observed<typeof Drone>) {
    yield* Draw2D.Circle.add("Body", { x: 0, y: 0, radius: 9, fill: "white" })
    yield* Audio.add("Sounds", DroneSounds, { reach: 900, loops: { hum: { rate: Effect.map(drone.thrust, t => 0.8 + 0.5 * t) } } })
  })
}) {}
class SkyView extends Node.Service<SkyView>()("SkyView", {
  make: Effect.gen(function*() {
    const sky = yield* Session.add("Sky", SkyGame)
    yield* Node.follow(Drone, DroneView, { in: sky })
    yield* Draw2D.Camera.add("Camera", { zoom: 2 })
    const sounds = yield* Audio.add("Sounds", SkySounds, { reach: 2000 })
    yield* Node.connect(sky.heard(Exploded), ({ x, y }) => sounds.play("boom", { at: { x, y } }))
  })
}) {}
class Ears extends Node.Service<Ears>()("Ears", { make: Effect.andThen(Node2D.bind(Effect.succeed({ x: 4, y: 0 })), Audio.listen) }) {}

// Case 4 and 5
const Music = Audio.sheet({ calm: { clip: calm, loop: true, priority: 10 }, chase: { clip: chase, loop: true, priority: 10 } })
class Score extends Node.Service<Score>()("Score", {
  make: Effect.fn(function*({ chased, muffled }: { readonly chased: Node.Reading<boolean>; readonly muffled: Node.Reading<boolean> }) {
    yield* Audio.mix({
      lowpass: Effect.map(muffled, on => on ? 500 : 20_000), gain: Effect.map(muffled, on => on ? 0.6 : 1), fade: "250 millis"
    })
    yield* Audio.add("Music", Music, {
      fade: "700 millis",
      loops: {
        calm: { gain: Effect.map(chased, on => on ? 0.3 : 1) },
        chase: { gain: Effect.map(chased, on => on ? 1 : 0) }
      }
    })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const screen = yield* Mode.make<{ play: void; menu: void }>()("Screen", "play", screen => ({
      play: Node.connect(Seat.anyone.pressed(Keys.Menu), () => screen.go("menu")),
      menu: Node.connect(Seat.anyone.pressed(Keys.Menu), () => screen.go("play"))
    }))
    yield* Score.add("Score", { chased: Effect.succeed(false), muffled: Effect.map(screen.now, now => now === "menu") })
    yield* SkyView.add("Sky")
    yield* Ears.add("Ears")
  })
}) {}
const PageView = Browser.node(Page, h => h.main("Page"))
export const page = (element: HTMLElement) => Browser.run(PageView, element).pipe(
  Effect.provide([Canvas.layer, Input.layer(MenuKeys), Layer.provideMerge(Audio.webAudio(), Asset.layer())]))

// These do not compile
class Wrong extends Node.Service<Wrong>()("Wrong", {
  make: Effect.gen(function*() {
    const sounds = yield* Audio.add("Sounds", RaceSounds)
    // @ts-expect-error no such sound
    yield* sounds.play("bost")
    const hums = yield* Audio.add("Hum", DroneSounds)
    // @ts-expect-error a loop is not played
    yield* hums.play("hum")
    // @ts-expect-error no such loop
    yield* Audio.add("Music", Music, { loops: { clam: { gain: 1 } } })
  })
}) {}
export const Song = Audio.sheet({ song: { clip: Audio.stream("/a.ogg"), loop: true }, sting: { clip: boom } })
// @ts-expect-error a stream has no exact start, so it does not loop beside another loop
Audio.sheet({ a: { clip: Audio.stream("/a.ogg"), loop: true }, calm: { clip: calm, loop: true } })
void Wrong
