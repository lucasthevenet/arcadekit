import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"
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

const chunks = Schema.Array(Schema.Struct({ id: Schema.String, value: Stops.schema }))
/** The sections this machine has loaded. They come from outside the game, as every other input does. */
export class Ready extends Message.player("Freight.Ready", { chunks }) {}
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

    yield* Node.connect(Player.anyone.told(Ready), Effect.fnUntraced(function*({ data: { chunks } }) {
      const { enter, leave } = yield* wanted
      // Discard completions made obsolete by a change of direction.
      if (!enter.length && !leave.length) return
      if (chunks.length !== enter.length || chunks.some((chunk, i) => chunk.id !== enter[i])) return
      yield* regions.update(now => Region.schedule(now, { tick: now.tick + 25, enter: chunks, leave }))
    }))
    yield* Node.connect(Player.anyone.pressed(Controls.Restart), () => Effect.all([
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

export const AlpineGame = Node.simulation(AlpineRoute, { input: [Controls], accepts: [Ready] })
