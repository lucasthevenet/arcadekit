/**
 * Lantern Reef: a survey two pilots dive, where neither page is ever told the whole reef.
 *
 * The simulation runs on the authority alone. Every peer selects `Session.replica`, so what reaches it is a
 * projection of the committed game made for its own member: the public scores, the submarines, the specimens inside
 * its own sonar ring, and its own next order. A pilot's order and its progress toward a set never leave the host for
 * anyone else, and a spectator is told nothing of either pilot's orders at all.
 */
import { Effect, Random, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"

/** The room both ends name. A session takes its match id from the room its page asked for. */
export const room = "reef"
export const signature = "lantern-reef/1"
export const width = 960, height = 480, range = 210, hz = 30

const kinds = ["Starfish", "Scallop", "Pearl"] as const
export type Treasure = typeof kinds[number]

/** The sonar inside the page, in fractions of it, so a finger dragged over the reef aims a submarine. */
const sonar = { x: 0, y: 0.2, width: 1, height: 0.72 }

/** Steering. A drag on the sonar aims the submarine; the keys push it. */
export const Dive = Input.actions("Reef", {
  X: Input.axis([Input.keys("ArrowLeft", "ArrowRight"), Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX")]),
  Y: Input.axis([Input.keys("ArrowUp", "ArrowDown"), Input.keys("KeyW", "KeyS"), Input.padAxis("LeftY")]),
  AimX: Input.axis([Input.pointer("x", { zone: sonar })], { steps: 255 }),
  AimY: Input.axis([Input.pointer("y", { zone: sonar })], { steps: 255 }),
  /** Held while a finger or the mouse is on the sonar, which is when the submarine steers to it. */
  Point: Input.button([Input.press({ zone: sonar })])
})

const places = [
  [400, 240], [560, 240], [165, 225], [785, 225], [310, 364], [650, 364],
  [95, 114], [220, 96], [340, 116], [466, 80], [602, 116], [740, 96], [865, 114],
  [76, 318], [192, 365], [414, 386], [530, 340], [752, 365], [884, 318],
  [90, 198], [490, 168], [882, 198], [262, 168], [702, 168], [466, 297]
] as const
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high))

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
  make: Effect.fnUntraced(function*({ player, slot }: { readonly player: Player.Id; readonly slot: number }) {
    // Each seat dives on its own side of the reef, with a first order of its own.
    const place = yield* Node2D.place({ x: slot === 0 ? 300 : 660, y: 240 })
    const facing = yield* Node.state(slot === 0 ? 1 : -1)
    const target = yield* Node.state<Treasure>(slot === 0 ? "Starfish" : "Scallop")
    const count = yield* Node.state(0)

    yield* Node.process(Effect.gen(function*() {
      const { X, Y, AimX, AimY, Point } = yield* Node.input(Dive, player)
      const at = yield* place.get, step = 180 * (yield* Node.delta)
      const dx = Point ? ((AimX + 1) * width / 2 - at.x) / step : X
      const dy = Point ? ((AimY + 1) * height / 2 - at.y) / step : Y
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
    const specimens = yield* Effect.forEach(places, Effect.fnUntraced(function*([x, y], i) {
      const dx = yield* Random.nextIntBetween(-8, 8), dy = yield* Random.nextIntBetween(-8, 8)
      return yield* Specimen.add("Site " + i, { x: x + dx, y: y + dy, kind: kinds[i % kinds.length]! })
    }))
    const pilots = yield* Node.group("Pilots", Pilot)
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      yield* pilots.spawn({ player, slot: (yield* Player.all).find(({ id }) => id === player)!.slot })
    }))
    yield* Node.connect(Node.left, player => pilots.free(pilot => pilot.player === player))
    return { specimens, pilots: pilots.all }
  })
}) {}

export const ReefGame = Node.simulation(Reef, { input: [Dive] })

// ---------------------------------------------------------------------------------------------------------------------
// What a peer is allowed to know, and nothing besides.
// ---------------------------------------------------------------------------------------------------------------------

const kind = Schema.Literals(kinds)
const point = { x: Schema.Finite, y: Schema.Finite }
const sub = Schema.TaggedStruct("Sub", { ...point, facing: Schema.Finite, slot: Schema.Int })
const find = Schema.TaggedStruct("Find", { ...point, kind })
const entity = Schema.Union([sub, find])
const score = Schema.Struct({ amber: Schema.Int, aqua: Schema.Int })
const order = Schema.Struct({ target: kind, count: Schema.Int })
export type Contact = typeof entity.Type
export type Chart = Replica.View<typeof score.Type, Contact, typeof order.Type>

/** What every peer is sent: the newest chart made for its member. */
export const ChartView = Replica.define({ name: "Chart", version: 1, entity, shared: score, owner: order })

export const survey = ChartView.project(ReefGame, {
  keyframeEvery: hz * 5,
  // Completed sets are public. The order that earns them is not.
  shared: ({ read }) => read(Effect.fnUntraced(function*({ pilots }) {
    const sets = { amber: 0, aqua: 0 }
    for (const { slot, count } of yield* pilots) sets[slot === 0 ? "amber" : "aqua"] = Math.floor((yield* count) / 5)
    return sets
  })),
  owner: ({ read }, { member }) => read(Effect.fnUntraced(function*({ pilots }) {
    const mine = (yield* pilots).find(pilot => pilot.player === member)
    return mine ? { target: yield* mine.target, count: (yield* mine.count) % 5 } : { target: "Starfish" as const, count: 0 }
  })),
  entities: ({ read }, player) => read(Effect.fnUntraced(function*({ pilots, specimens }) {
    const rows: { readonly id: string; readonly value: Contact }[] = []
    for (const pilot of yield* pilots) {
      const { x, y } = yield* pilot.at
      rows.push({ id: pilot.player, value: { _tag: "Sub", x, y, facing: yield* pilot.facing, slot: pilot.slot } })
    }
    // A spectator sees the submarines and the scores. The specimens are what the pilots are paid to find.
    if (player === null) return rows
    for (const [index, { x, y, kind, there }] of specimens.entries()) {
      if (yield* there) rows.push({ id: "site-" + index, value: { _tag: "Find", x, y, kind } })
    }
    return rows
  })),
  id: row => row.id,
  interest({ read }, player) {
    const mine = read(({ pilots }) => Effect.flatMap(pilots, all =>
      all.find(pilot => pilot.player === player)?.at ?? Effect.succeed(undefined)))
    const nearby = mine && Interest.radius(mine, { enter: range, exit: range + 12 })
    return ({ value }, known) => value._tag === "Sub" || (nearby !== undefined && nearby(value, known))
  },
  entity: row => row.value
})
