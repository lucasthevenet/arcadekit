/**
 * Lantern Reef: a survey two pilots dive, where neither page is ever told the whole reef.
 *
 * The simulation runs in the room alone. Every page opens it with `Replica.watch`, so what reaches it is made for its own
 * member: nodes with the public scores, the submarines, the specimens inside its own sonar ring, and its own next order. A pilot's order and its progress toward a set never leave the host for
 * anyone else, and a spectator is told nothing of either pilot's orders at all.
 */
import { Effect, Option, Random, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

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

// ---------------------------------------------------------------------------------------------------------------------
// What a page can know of the reef, and nothing besides.
// ---------------------------------------------------------------------------------------------------------------------

const kind = Schema.Literals(kinds)

/** Completed sets are public. The orders that earn them are not. */
export class Scores extends Node.Contract<Scores>()("Scores", { amber: Schema.Int, aqua: Schema.Int }) {}
/** `order` is there for its own pilot alone. */
export class Submarine extends Node.Contract<Submarine>()("Submarine", {
  x: Schema.Finite, y: Schema.Finite, facing: Schema.Finite, slot: Schema.Int,
  order: Schema.NullOr(Schema.Struct({ target: kind, count: Schema.Int }))
}) {}
/** Something to find inside the sonar ring. */
export class Find extends Node.Contract<Find>()("Find", { x: Schema.Finite, y: Schema.Finite, kind }) {}

/** What every page is shown nodes of. */
export const ChartView = Replica.define({ name: "Chart", version: 2, nodes: [Scores, Submarine, Find] })

// ---------------------------------------------------------------------------------------------------------------------
// The rules, which only the room has.
// ---------------------------------------------------------------------------------------------------------------------

/** One thing to find. Once a pilot took it, its site stays empty for ten seconds. */
export class Specimen extends Node.Service<Specimen>()("Specimen", {
  make: Effect.fnUntraced(function*(at: { readonly x: number; readonly y: number; readonly kind: Treasure }) {
    const empty = yield* Node.timer("10 seconds")
    return { ...at, there: Effect.map(empty.left, left => left === 0), take: empty.start() }
  })
}) {}

/**
 * One pilot in its submarine. Its order and its progress are state of its own, which is exactly the part no other member
 * may know.
 */
export class Pilot extends Node.Service<Pilot>()("Pilot", {
  make: Effect.gen(function*() {
    const { id: player, slot } = yield* Player.Me
    // Each seat dives on its own side of the reef, with a first order of its own.
    const place = yield* Node2D.place({ x: slot === 0 ? 300 : 660, y: 240 })
    const facing = yield* Node.state(slot === 0 ? 1 : -1)
    const target = yield* Node.state<Treasure>(slot === 0 ? "Starfish" : "Scallop")
    const count = yield* Node.state(0)

    yield* Node.process(Effect.gen(function*() {
      const { Move, AimX, AimY, Point } = yield* Input.read(Dive)
      const at = yield* place.get, step = 180 * (yield* Node.delta)
      const dx = Point ? ((AimX + 1) * width / 2 - at.x) / step : Move.x
      const dy = Point ? ((AimY + 1) * height / 2 - at.y) / step : Move.y
      // It arrives where the finger is instead of passing it.
      const speed = step / Math.max(1, Math.hypot(dx, dy))
      const x = clamp(at.x + dx * speed, 36, width - 36), y = clamp(at.y + dy * speed, 40, height - 40)
      yield* place.set({ ...at, x, y })
      if (Math.abs(dx) >= 0.01) yield* facing.set(Math.sign(dx))

      const wanted = yield* target.get
      for (const it of yield* Node.all(Specimen)) {
        if (it.kind !== wanted || Math.hypot(x - it.x, y - it.y) >= 27 || !(yield* it.there)) continue
        yield* it.take
        yield* count.update(n => n + 1)
        // The next order is another kind each time, and nobody else hears which.
        const next = kinds.indexOf(wanted) + (yield* Random.nextIntBetween(1, 2))
        return yield* target.set(kinds[next % kinds.length]!)
      }
    }))
    return { player, slot, at: place.get, facing: facing.get, target: target.get, count: count.get }
  })
}) {}

/** The reef itself: where the specimens are, and who dives for them. */
export class Reef extends Node.Service<Reef>()("LanternReef", {
  make: Effect.fnUntraced(function*() {
    yield* Effect.forEach(places, Effect.fnUntraced(function*([x, y], i) {
      const dx = yield* Random.nextIntBetween(-8, 8), dy = yield* Random.nextIntBetween(-8, 8)
      yield* Specimen.add("Site " + i, { x: x + dx, y: y + dy, kind: kinds[i % kinds.length]! })
    }))
    const pilots = yield* Player.each("Pilots", Pilot)
    return { pilots: pilots.all, of: pilots.of }
  })
}) {}

export const ReefGame = Node.simulation(Reef, { input: [Dive], players: 2, rate: hz })

// ---------------------------------------------------------------------------------------------------------------------
// What each viewer sees of them.
// ---------------------------------------------------------------------------------------------------------------------

/** What is inside the ring of a viewer. A spectator sees the submarines and the scores. The specimens are what the pilots are paid to find. */
const ring = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
  const pilot = player && Option.getOrUndefined(yield* (yield* Reef).of(player.id))
  return pilot ? Interest.radius(yield* pilot.at, { enter: range, exit: range + 12 }) : () => false
}))

export const survey = ChartView.project(ReefGame, [
  Replica.implement(Scores, Reef, Effect.fnUntraced(function*({ pilots }) {
    const sets = { amber: 0, aqua: 0 }
    for (const { slot, count } of yield* pilots) sets[slot === 0 ? "amber" : "aqua"] = Math.floor((yield* count) / 5)
    return sets
  })),
  Replica.implement(Submarine, Pilot, Effect.fnUntraced(function*({ player, slot, at, facing, target, count }, viewer) {
    const { x, y } = yield* at
    return { x, y, facing, slot, order: viewer.is(player) ? { target: yield* target, count: (yield* count) % 5 } : null }
  })),
  Replica.implement(Find, Specimen, Effect.fnUntraced(function*({ x, y, kind, there }, viewer, known) {
    const near = yield* ring(viewer)
    return near({ x, y }, known) && (yield* there) ? { x, y, kind } : null
  }))
], { keyframeEvery: hz * 5 })
