import { Effect, Option, Schema } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Level, Partition, Region } from "arcadekit/level"
import { Bounds2, Vec2 } from "arcadekit/math"

export const sections = ["1", "2", "3", "4", "5"] as const
export const length = 720
const roof = Schema.Literals(["red", "green", "blue"])
export const Stops = Level.define({ Station: Schema.Struct({ roof }), Mail: Schema.Struct({}) })
type MapData = typeof Stops.schema.Type
const origin = (id: string) => (Number(id) - 1) * length
const bounds = (id: string) => Bounds2.make(Vec2.make(origin(id), 0), Vec2.make(origin(id) + length, 400))
const index = Partition.make(sections.map(id => ({ id, bounds: bounds(id), value: id })))

// The standalone build embeds the five TMJ files. Each is still a lazily acquired asset.
export function catalog(sources: readonly string[]) {
  return Partition.make(sections.map((id, i) => ({
    id, bounds: bounds(id), value: Level.asset(Stops, "tiled", "data:application/json," + encodeURIComponent(sources[i]!))
  })))
}

/** The driving keys. The buttons of the page raise them too. */
export const Controls = Input.actions("Alpine", {
  West: Input.button([Input.key("ArrowLeft")]),
  East: Input.button([Input.key("ArrowRight")]),
  Stop: Input.button([Input.key("Space")]),
  Restart: Input.button([Input.key("KeyR")])
})

const chunks = Schema.Array(Schema.Struct({ id: Schema.String, value: Stops.schema }))
/** The sections this machine has loaded. They come from outside the game, as every other input does. */
export const Freight = Input.actions("Freight", { Ready: Input.choice({ chunks }) })
/** What the train and the letters ask of the route they are on. */
export class Route extends Node.Contract<Route, {
  readonly train: { readonly x: Effect.Effect<number> }
  /** Whether the map of a section is there to drive on. */
  readonly isOpen: (section: string) => Effect.Effect<boolean>
  readonly collect: (section: string) => Effect.Effect<void>
}>()("Route") {}

export class Train extends Node.Service<Train>()("Train", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(190)
    const direction = yield* Node.state<-1 | 0 | 1>(0)
    const left = yield* Node.state(false)

    yield* Node.connect(Node.pressed(Controls.West), () => Effect.andThen(direction.set(-1), left.set(true)))
    yield* Node.connect(Node.pressed(Controls.East), () => Effect.andThen(direction.set(1), left.set(false)))
    yield* Node.connect(Node.pressed(Controls.Stop), () => direction.set(0))
    yield* Node.connect(Node.pressed(Controls.Restart), () => Effect.all([x.set(190), direction.set(0), left.set(false)]))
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
  readonly section: string
  readonly x: number
  readonly y: number
}

export class Depot extends Node.Service<Depot>()("Depot", {
  make: (depot: Placed & { readonly name: string; readonly roof: typeof roof.Type }) => Effect.succeed(depot)
}) {}

/** A letter hangs beside the track until the train passes. */
export class Letter extends Node.Service<Letter>()("Letter", {
  make: Effect.fnUntraced(function*(letter: Placed) {
    yield* Node.process(Effect.gen(function*() {
      const route = yield* Route
      if (Math.abs(letter.x - (yield* route.train.x)) > 23) return
      yield* route.collect(letter.section)
      yield* Node.free
    }))
    return letter
  })
}) {}

/** The route holds what the loaded sections placed on it. A section that is unloaded takes its nodes along. */
export const AlpineRoute = Node.implement(Route, {
  make: Effect.fnUntraced(function*() {
    const regions = yield* Node.state(Region.initial<MapData>(), { schema: Region.schema(Stops.schema) })
    const collected = yield* Node.state<readonly string[]>([])
    const run = yield* Node.state(0)
    const train = yield* Train.add("Train")
    const depots = yield* Node.group("Depots", Depot)
    const letters = yield* Node.group("Letters", Letter)

    /** What to load and unload for a constant area around the train. Camera settings only affect drawing. */
    const wanted = Effect.gen(function*() {
      const area = Bounds2.fromCenter(Vec2.make(yield* train.x, 200), Vec2.make(960, 400))
      return Region.diff(yield* regions.get, Partition.interest(index, [area]))
    })

    yield* Node.connect(Node.pressed(Freight.Ready), Effect.fnUntraced(function*({ data: { chunks } }) {
      const { enter, leave } = yield* wanted
      // Discard completions made obsolete by a change of direction.
      if (!enter.length && !leave.length) return
      if (chunks.length !== enter.length || chunks.some((chunk, i) => chunk.id !== enter[i])) return
      yield* regions.update(now => Region.schedule(now, { tick: now.tick + 25, enter: chunks, leave }))
    }))
    yield* Node.connect(Node.pressed(Controls.Restart), () => Effect.all([
      depots.free(), letters.free(), regions.set(Region.initial()), collected.set([]), run.update(n => n + 1)
    ]))
    yield* Node.process(Effect.gen(function*() {
      const now = yield* regions.get
      const { state, entered, exited } = Region.activate(now, now.tick + 1)
      yield* regions.set(state)
      for (const { id } of exited) {
        yield* depots.free(({ section }) => section === id)
        yield* letters.free(({ section }) => section === id)
      }
      for (const { id, value } of entered) {
        for (const item of value.spawns) {
          const { x, y } = Level.position(item), placed = { section: id, x: origin(id) + x, y }
          switch (item._tag) {
            case "Station":
              yield* depots.spawn({ ...placed, name: item.name, roof: item.props.roof })
              break
            case "Mail":
              if (!(yield* collected.get).includes(id)) yield* letters.spawn(placed)
              break
            default: {
              const never: never = item
              throw new Error(`Unknown object ${JSON.stringify(never)}`)
            }
          }
        }
      }
    }))
    return {
      train, wanted, run: run.get, regions: regions.get, collected: collected.get, depots: depots.all, letters: letters.all,
      isOpen: section => Effect.map(regions.get, ({ active }) => active.some(chunk => chunk.id === section)),
      collect: section => collected.update(ids => [...ids, section])
    }
  })
})

export const AlpineGame = Node.simulation(AlpineRoute, { input: [Controls, Freight] })

/**
 * The dispatcher of this machine. Loading maps is work outside simulation time, so a node of the page holds the session
 * and fetches what the train asks for, then hands the plans over as `Freight.Ready`. That is input, which a session
 * records, so replays and restores never need the editor files again.
 */
export class Dispatcher extends Node.Service<Dispatcher>()("Dispatcher", {
  make: Effect.fnUntraced(function*({ maps }: { readonly maps: ReturnType<typeof catalog> }) {
    const match = yield* Session.add("Route", Session.local(AlpineGame))
    const asked = yield* Node.state("")
    yield* Node.process(Effect.gen(function*() {
      const route = yield* match.read(({ wanted, run }) => Effect.all({ wanted, run }))
      if (Option.isNone(route)) return
      const { wanted: { enter }, run } = route.value, key = run + ":" + enter.join()
      if (!enter.length || key === (yield* asked.get)) return
      yield* asked.set(key)
      // A map that cannot be read is a broken build, not a state this game plays on.
      const load = Effect.scoped(Effect.orDie(Region.load(maps, enter)))
      yield* Node.fork(Effect.flatMap(load, chunks => Node.press(Freight.Ready({ chunks }))))
    }))
    return { match }
  })
}) {}
