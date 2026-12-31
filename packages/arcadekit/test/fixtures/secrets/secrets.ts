/**
 * Lantern Reef: a survey two pilots dive, where neither page is ever told the whole reef.
 *
 * Everybody knows the submarines and the scores. The specimens are known to a pilot whose sonar reaches them, and the
 * next order of a pilot and its progress toward a set to that pilot alone. Whoever only watches has no sonar.
 */
import { Effect, Random } from "effect"
import { Input, Known, Node, Node2D, Player } from "arcadekit"
import { Sight2D } from "arcadekit/spatial"

/** The room that the server opens and the page asks for. */
export const room = "reef"
export const width = 960, height = 480, range = 210, hz = 30

const kinds = ["Starfish", "Scallop", "Pearl"] as const
export type Treasure = typeof kinds[number]

/** Steering. A drag on the sonar aims the submarine; the keys push it. */
export const Dive = Input.actions("Reef", {
  Move: Input.vector(),
  AimX: Input.axis({ steps: 255 }),
  AimY: Input.axis({ steps: 255 }),
  /** Held while a finger or the mouse is on the sonar, which is when the submarine steers to it. */
  Point: Input.button()
})
export const DiveKeys = Input.bind(Dive, {
  Move: {
    x: [Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")],
    y: [Input.keys("ArrowUp", "ArrowDown"), Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]
  },
  AimX: [Input.pointer("x")],
  AimY: [Input.pointer("y")],
  Point: [Input.pointerDown()]
})

const places = [
  [400, 240], [560, 240], [165, 225], [785, 225], [310, 364], [650, 364],
  [95, 114], [220, 96], [340, 116], [466, 80], [602, 116], [740, 96], [865, 114],
  [76, 318], [192, 365], [414, 386], [530, 340], [752, 365], [884, 318],
  [90, 198], [490, 168], [882, 198], [262, 168], [702, 168], [466, 297]
] as const
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high))

/** One thing to find. Once a pilot took it, its site stays empty for ten seconds, and nobody has it on their sonar. */
export class Specimen extends Node.Service<Specimen>()("Specimen", {
  make: Effect.fnUntraced(function*(at: { readonly x: number; readonly y: number; readonly kind: Treasure }) {
    const empty = yield* Node.timer("10 seconds"), there = Effect.map(empty.left, left => left === 0)
    yield* Known.only(Effect.flatMap(there, there => there ? Sight2D.near : Known.nobody))
    yield* Node2D.place(at)
    return { ...at, there, take: empty.start() }
  })
}) {}

/** One pilot in its submarine. */
export class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
    yield* Sight2D.eye({ range })
    // Each seat dives on its own side of the reef, with a first order of its own.
    const place = yield* Node2D.place({ x: slot === 0 ? 300 : 660, y: 240 })
    const facing = yield* Node.state(slot === 0 ? 1 : -1)
    const target = yield* Node.state((slot === 0 ? "Starfish" : "Scallop") as Treasure, { known: Known.owner })
    const count = yield* Node.state(0, { known: Known.owner })
    // Completed sets are public. The order that earns them is not.
    const sets = yield* Known.reveal(Effect.map(count.get, count => Math.floor(count / 5)))

    yield* Node.process(Effect.gen(function*() {
      const { Move, AimX, AimY, Point } = yield* Input.read(Dive)
      const at = yield* place.get, step = 180 * (yield* Node.delta)
      const dx = Point ? ((AimX + 1) * width / 2 - at.x) / step : Move.x
      const dy = Point ? ((AimY + 1) * height / 2 - at.y) / step : Move.y
      // It arrives where the finger is instead of passing it.
      const speed = step / Math.max(1, Math.hypot(dx, dy))
      yield* place.set({ ...at, x: clamp(at.x + dx * speed, 36, width - 36), y: clamp(at.y + dy * speed, 40, height - 40) })
      if (Math.abs(dx) >= 0.01) yield* facing.set(Math.sign(dx))
    }))
    yield* Node.process(Known.wait(Effect.gen(function*() {
      const { x, y } = yield* place.get, wanted = yield* target.get
      for (const it of yield* Node.all(Specimen)) {
        if (it.kind !== wanted || Math.hypot(x - it.x, y - it.y) >= 27 || !(yield* it.there)) continue
        yield* it.take
        yield* count.update(n => n + 1)
        // The next order is another kind each time, and nobody else hears which.
        const next = kinds.indexOf(wanted) + (yield* Random.nextIntBetween(1, 2))
        return yield* target.set(kinds[next % kinds.length]!)
      }
    })))
    return { slot, at: place.get, facing: facing.get, sets, target: target.get, count: count.get }
  })
}) {}

/** The reef itself: where the specimens are, and who dives for them. */
export class Reef extends Node.Service<Reef>()("LanternReef", {
  make: Effect.gen(function*() {
    const specimens = yield* Node.group("Specimens", Specimen)
    for (const [i, [x, y]] of places.entries()) {
      const dx = yield* Random.nextIntBetween(-8, 8), dy = yield* Random.nextIntBetween(-8, 8)
      yield* specimens.spawn({ x: x + dx, y: y + dy, kind: kinds[i % kinds.length]! })
    }
    const pilots = yield* Player.each("Pilots", Pilot)
    return { specimens: specimens.known, pilots: pilots.all }
  })
}) {}

export const ReefGame = Node.simulation(Reef, { input: [Dive], players: 2, rate: hz, authority: "server", shares: [Dive] })
