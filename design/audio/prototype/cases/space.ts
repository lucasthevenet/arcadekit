// Engines that are heard where their karts are, from a camera that moves and turns as well. Nobody moves a voice or an ear.
import { Draw3D } from "@arcadekit/three"
import { Effect } from "effect"
import { Node, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import * as Audio from "../audio/Audio.ts"

class Kart extends Node.Service<Kart>()("Kart", {
  make: Effect.fn(function*({ lane }: { readonly lane: number }) {
    const place = yield* Node3D.place({ x: lane * 3, y: 0, z: 0 }), speed = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* speed.update(now => Math.min(40, now + 0.1 * (lane + 1)))
      const step = (yield* speed.get) / 60
      yield* place.update(at => ({ ...at, z: at.z - step }))
    }))
    return { speed: speed.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.forEach([0, 1, 2], lane => Kart.add(`Kart ${lane}`, { lane }), { discard: true })
}) {}

const engines = Audio.bus("engines", { maxVoices: 8, compressor: { threshold: -18, ratio: 4 } })
const engine = Asset.sound("/engine.ogg")

class KartView extends Node.Service<KartView>()("KartView", {
  make: Effect.fn(function*(kart: Node.Observed<typeof Kart>) {
    yield* Draw3D.Box.add("Body", { scale: [1, 0.5, 2], lit: true })
    // From its exhaust, which is behind it. Pitch and filter are asked on each tick.
    yield* Audio.Sound.add("Engine", {
      clip: engine, loop: true, bus: engines,
      from: Audio.point3D({ near: 6, far: 150, at: { x: 0, y: 0.3, z: 1 } }),
      rate: Effect.map(kart.speed, speed => 0.8 + speed / 50),
      lowpass: Effect.map(kart.speed, speed => 800 + speed * 400)
    })
  })
}) {}
/** Circles around the start and looks at it. It hears, because it is the camera of the picture. */
class Crane extends Node.Service<Crane>()("Crane", {
  make: Effect.gen(function*() {
    const angle = yield* Node.state(0)
    yield* Node.frame(seconds => angle.update(now => now + seconds / 4))
    yield* Node3D.bind(Effect.map(angle.get, angle => ({ x: 12 * Math.cos(angle), y: 4, z: 12 * Math.sin(angle) })))
    yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
  })
}) {}
export class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    yield* Node.follow(Kart, KartView, { in: yield* Session.add("Match", Node.simulation(Track)) })
    yield* Crane.add("Crane")
  })
}) {}
export const view = Browser.surface(Page, { size: "fill" })

/** A game that is heard from its driver, whatever the camera does, says so in the view of the driver. */
export class DriverView extends Node.Service<DriverView>()("DriverView", {
  make: (_: Node.Observed<typeof Kart>) => Audio.ears3D
}) {}
