import { Effect, Option, Schema } from "effect"
import { Input, Node, Node2D, Player } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import { Level } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"

export const sections = ["1", "2", "3", "4", "5"] as const
export const length = 720
const roof = Schema.Literals(["red", "green", "blue"])
export const Stops = Level.define({ Station: Schema.Struct({ roof }), Mail: Schema.Struct({}) })
export type SectionId = typeof sections[number]
const origin = (id: SectionId) => Vec2.make((Number(id) - 1) * length, 0)
const section = (id: SectionId) => ({
  bounds: Bounds2.make(origin(id), Vec2.add(origin(id), Vec2.make(length, 400))),
  map: Level.asset(Stops, "tiled", `levels/${id}.tmj`)
})
export const Line = Level.world("Line", Stops, {
  "1": section("1"), "2": section("2"), "3": section("3"), "4": section("4"), "5": section("5")
})

/** The five files, for a build that has them inside. */
export const packed = (sources: readonly string[]): Asset.Settings => ({
  fetch: url => Promise.resolve(new Response(sources[sections.findIndex(id => url === `levels/${id}.tmj`)] ?? null))
})

/** The driving keys. The buttons of the page raise them too. */
export const Controls = Input.actions("Alpine", {
  West: Input.button(),
  East: Input.button(),
  Stop: Input.button(),
  Restart: Input.button()
})
export const ControlsKeys = Input.bind(Controls, {
  West: [Input.key("ArrowLeft")],
  East: [Input.key("ArrowRight")],
  Stop: [Input.key("Space")],
  Restart: [Input.key("KeyR")]
})

/** What the train and the letters ask of the route they are on. */
export class Route extends Node.Contract<Route, {
  readonly train: { readonly x: Effect.Effect<number> }
  /** Whether the map of a section is there to drive on. */
  readonly isOpen: (section: SectionId) => Effect.Effect<boolean>
  readonly collected: Effect.Effect<readonly SectionId[]>
  readonly collect: (section: SectionId) => Effect.Effect<void>
}>()("Route") {}

export class Train extends Node.Service<Train>()("Train", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(190)
    const direction = yield* Node.state<-1 | 0 | 1>(0)
    const left = yield* Node.state(false)

    yield* Node.connect(Player.anyone.pressed(Controls.West), () => Effect.andThen(direction.set(-1), left.set(true)))
    yield* Node.connect(Player.anyone.pressed(Controls.East), () => Effect.andThen(direction.set(1), left.set(false)))
    yield* Node.connect(Player.anyone.pressed(Controls.Stop), () => direction.set(0))
    yield* Node.connect(Player.anyone.pressed(Controls.Restart), () => Effect.all([x.set(190), direction.set(0), left.set(false)]))
    yield* Node.process(Effect.gen(function*() {
      const route = yield* Route, from = yield* x.get
      const to = Math.max(110, Math.min(sections.length * length - 85, from + 4 * (yield* direction.get)))
      if (to === from) return yield* direction.set(0)
      // The train waits at the border of a section that is not there yet.
      if (yield* route.isOpen(sections[Math.floor(to / length)]!)) yield* x.set(to)
    }))
    return { x: x.get, direction: direction.get, left: left.get }
  })
}) {}

interface Placed {
  readonly section: SectionId
  readonly at: Vec2.Vec2
}

export class Depot extends Node.Service<Depot>()("Depot", {
  make: (depot: Placed & { readonly name: string; readonly roof: typeof roof.Type }) => Effect.succeed(depot)
}) {}

/** A letter hangs beside the track until the train passes. */
export class Letter extends Node.Service<Letter>()("Letter", {
  make: Effect.fnUntraced(function*(letter: Placed) {
    yield* Node.process(Effect.gen(function*() {
      const route = yield* Route
      if (Math.abs(letter.at.x - (yield* route.train.x)) > 23) return
      if (!(yield* route.collected).includes(letter.section)) yield* route.collect(letter.section)
    }))
    return letter
  })
}) {}

/** One part of the line, with what its map places on it. */
export class Section extends Node.Service<Section>()("Section", {
  props: Schema.Struct(Line.props),
  make: Effect.fnUntraced(function*({ id, map }) {
    const placed = (at: Node2D.Pose) => ({ section: id, at: Vec2.add(origin(id), at) })
    yield* Level.add(map, {
      Station: (item, at) => Depot.add(item.id, { ...placed(at), name: item.name, roof: item.props.roof }),
      Mail: (item, at) => Letter.add(item.id, placed(at))
    })
    return { id }
  })
}) {}

/** The route knows which letters are collected, so it does not matter that a section comes and goes. */
export const AlpineRoute = Node.implement(Route, {
  make: Effect.fnUntraced(function*() {
    const collected = yield* Node.state<readonly SectionId[]>([])
    const train = yield* Train.add("Train")
    const open = yield* Line.stream("Sections", Section, {
      // A constant area around the train. Camera settings only affect drawing.
      around: Effect.map(train.x, x => [Bounds2.fromCenter(Vec2.make(x, 200), Vec2.make(960, 400))])
    })
    yield* Node.connect(Player.anyone.pressed(Controls.Restart), () => collected.set([]))
    return {
      train, collected: collected.get, depots: Node.all(Depot),
      sections: Effect.map(open.all, all => all.map(({ id }) => id).sort()),
      letters: Effect.gen(function*() {
        const gone = yield* collected.get
        return (yield* Node.all(Letter)).filter(({ section }) => !gone.includes(section))
      }),
      isOpen: section => Effect.map(open.of(section), Option.isSome),
      collect: section => collected.update(ids => [...ids, section])
    }
  })
})

export const AlpineGame = Node.simulation(AlpineRoute, { input: [Controls], emits: [Line.Wanted], accepts: [Line.Arrived] })
