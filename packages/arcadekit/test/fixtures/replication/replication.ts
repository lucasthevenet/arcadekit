/**
 * Lantern Reef: a survey two pilots dive, where neither page is ever told the whole reef.
 *
 * The simulation runs in the room alone. Every page opens it with `Replica.watch`, so what reaches it is for its own member:
 * the public scores, the submarines, the specimens inside its own sonar ring, and its own next order. A pilot's order and
 * its progress toward a set never leave the host for anyone else, and a spectator is told nothing of either pilot's orders.
 */
import { Effect, Random, Schema } from "effect"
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
/** Only its own pilot knows the order, and how far that has come. */
export class Submarine extends Node.Contract<Submarine>()("Submarine", {
  x: Schema.Finite, y: Schema.Finite, facing: Schema.Finite, slot: Schema.Int,
  order: Replica.owner(Schema.Struct({ target: kind, count: Schema.Int }))
}) {}
/** Something to find inside the sonar ring. */
export class Find extends Node.Contract<Find>()("Find", { x: Schema.Finite, y: Schema.Finite, kind }) {}

/** What every page is shown nodes of. */
export const ChartView = Replica.define({
  name: "Chart", version: 2, nodes: [Scores, Submarine, Find], keyframeEvery: hz * 5
})

// ---------------------------------------------------------------------------------------------------------------------
// The rules, which only the room has.
// ---------------------------------------------------------------------------------------------------------------------

/** What is inside the ring of a viewer. A spectator has none, because the finds are what the pilots are paid for. */
const ring = Replica.perViewer(Effect.fnUntraced(function*({ player }) {
  for (const sub of yield* Node.all(Submarine)) {
    if ((yield* sub.slot) === player?.slot) return Interest.radius({ x: yield* sub.x, y: yield* sub.y }, { enter: range, exit: range + 12 })
  }
  return () => false
}))

/** One thing to find. Once a pilot took it, its site stays empty for ten seconds, and nobody is shown it. */
export const Specimen = Node.implement(Find, {
  make: Effect.fnUntraced(function*(at: { readonly x: number; readonly y: number; readonly kind: Treasure }) {
    const empty = yield* Node.timer("10 seconds"), there = Effect.map(empty.left, left => left === 0)
    yield* Replica.visibleTo(Effect.fnUntraced(function*(viewer, known) {
      const near = yield* ring(viewer)
      return near(at, known) && (yield* there)
    }))
    return { x: Effect.succeed(at.x), y: Effect.succeed(at.y), kind: Effect.succeed(at.kind), at, there, take: empty.start() }
  })
})

/**
 * One pilot in its submarine. Its order and its progress are state of its own, which is exactly the part no other member
 * may know.
 */
export const Pilot = Node.implement(Submarine, {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me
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
        if (it.at.kind !== wanted || Math.hypot(x - it.at.x, y - it.at.y) >= 27 || !(yield* it.there)) continue
        yield* it.take
        yield* count.update(n => n + 1)
        // The next order is another kind each time, and nobody else hears which.
        const next = kinds.indexOf(wanted) + (yield* Random.nextIntBetween(1, 2))
        return yield* target.set(kinds[next % kinds.length]!)
      }
    }))
    return {
      x: Effect.map(place.get, ({ x }) => x), y: Effect.map(place.get, ({ y }) => y), facing: facing.get, slot: Effect.succeed(slot),
      order: Effect.all({ target: target.get, count: Effect.map(count.get, count => count % 5) }),
      sets: Effect.map(count.get, count => Math.floor(count / 5))
    }
  })
})

/** What both pilots have earned. */
const Tally = Node.implement(Scores, {
  make({ pilots }: { readonly pilots: Effect.Effect<readonly { readonly slot: Effect.Effect<number>; readonly sets: Effect.Effect<number> }[]> }) {
    const of = (slot: number) => Effect.gen(function*() {
      for (const pilot of yield* pilots) if ((yield* pilot.slot) === slot) return yield* pilot.sets
      return 0
    })
    return Effect.succeed({ amber: of(0), aqua: of(1) })
  }
})

/** The reef itself: where the specimens are, and who dives for them. */
export class Reef extends Node.Service<Reef>()("LanternReef", {
  make: Effect.fnUntraced(function*() {
    yield* Effect.forEach(places, Effect.fnUntraced(function*([x, y], i) {
      const dx = yield* Random.nextIntBetween(-8, 8), dy = yield* Random.nextIntBetween(-8, 8)
      yield* Specimen.add("Site " + i, { x: x + dx, y: y + dy, kind: kinds[i % kinds.length]! })
    }))
    const pilots = yield* Player.each("Pilots", Pilot)
    yield* Tally.add("Tally", { pilots: pilots.all })
  })
}) {}

export const ReefGame = Node.simulation(Reef, { input: [Dive], players: 2, rate: hz })
