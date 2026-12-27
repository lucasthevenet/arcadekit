// An engine that is heard where its kart is, from a camera that moves as well. Nobody moves a voice or an ear.
import { Draw3D } from "@arcadekit/three"
import { Effect } from "effect"
import { Node, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import * as Audio from "../Audio.ts"

const top = 0.8

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.fn(function*({ lane }: { readonly lane: number }) {
    const place = yield* Node3D.place({ x: lane * 3, y: 0, z: 0 })
    const speed = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* speed.update(now => Math.min(top, now + 0.002 * (lane + 1)))
      const by = yield* speed.get
      yield* place.update(at => ({ ...at, z: at.z - by }))
    }))
    return { speed: speed.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    yield* Effect.forEach([0, 1, 2], lane => Kart.add(`Kart ${lane}`, { lane }))
  })
}) {}

const Engines = Audio.bus("Engines", { maxVoices: 8, compressor: { threshold: -18, ratio: 4 } })
const engine = Audio.loop(Asset.sound("/engine.ogg"))

class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    const pace = Effect.map(kart.speed, speed => speed / top)
    yield* Draw3D.Box.add("Body", { scale: [1, 0.6, 2], lit: true })
    // The exhaust is at the back, and so is its sound.
    yield* Node.box("Exhaust", Node3D.place({ x: 0, y: 0.3, z: 1 }), Audio.Player3D.add("Engine", {
      stream: engine,
      autoplay: true,
      bus: Engines,
      near: 5,
      far: 120,
      gain: Effect.map(pace, pace => 0.4 + 0.6 * pace),
      rate: Effect.map(pace, pace => 0.7 + 0.9 * pace),
      lowpass: Effect.map(pace, pace => 600 * 20 ** pace)
    }))
  })
}) {}

/** The camera is what hears, wherever it goes. */
class Drone extends Node.Service<Drone>()("Drone", {
  make: Effect.gen(function*() {
    const seconds = yield* Node.state(0)
    yield* Node.process(seconds.update(n => n + 1 / 60))
    yield* Node3D.bind(Effect.map(Node.between(seconds.get), t => ({ x: 12 * Math.sin(t / 4), y: 6, z: 10 - 30 * t })))
    yield* Draw3D.Camera.add("Camera", { fov: 60 })
  })
}) {}

export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Track))
    yield* Draw3D.AmbientLight.add("Light", { intensity: 2 })
    yield* Node.follow(Kart, KartView, { in: match })
    yield* Drone.add("Drone")
  })
}) {}
export const view = Browser.surface(Page, { size: "fill" })
