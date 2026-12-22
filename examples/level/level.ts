import { Effect, Schema } from "effect"
import { Actions, Message, Event, Scene, Session } from "arcadekit"
import { Component, type Entity, Prefab, Query, Resource, World } from "arcadekit/ecs"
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

const place = { id: Schema.String, x: Schema.Finite, y: Schema.Finite }
const Station = Component.value("Station", Schema.Struct({ ...place, name: Schema.String, roof }))
const Mail = Component.value("Mail", Schema.Struct(place))
const Depot = Prefab.make("Depot", { station: Station })
const Letter = Prefab.make("Letter", { mail: Mail })
export const stations = Query.make({ read: { station: Station } })
export const letters = Query.make({ read: { mail: Mail } })
const direction = Schema.Literals([-1, 0, 1])
type Direction = typeof direction.Type
const model = Schema.Struct({
  regions: Region.schema(Stops.schema),
  collected: Schema.Array(Schema.String), x: Schema.Finite, direction, left: Schema.Boolean, restart: Schema.Int
})
export type Model = typeof model.Type
const initial = (): Model => ({
  regions: Region.initial<MapData>(), collected: [], x: 190, direction: 0, left: false, restart: 0
})

/** A constant area around the train. Camera settings only affect drawing. */
export function request(m: Model) {
  const area = Bounds2.fromCenter(Vec2.make(m.x, 200), Vec2.make(960, 400))
  return Region.diff(m.regions, Partition.interest(index, [area]))
}

class Announced extends Event.make("Announced", { change: Region.changeSchema(Stops.schema) }) {}
export class Ready extends Message.player("Ready", { input: { chunks: Schema.Array(Schema.Struct({ id: Schema.String, value: Stops.schema })) } }) {}
class Departed extends Event.make("Departed", { direction }) {}
class Restarted extends Event.make("Restarted") {}
export class Drive extends Message.player("Drive", { input: { direction } }) {}
export class Reset extends Message.player("Reset") {}

/** Which objects each loaded section spawned. They point at entities, so they live with the world, not the model. */
const Sections = Resource.make(
  "Sections", Schema.Array(Schema.Struct({ id: Schema.String, objects: Level.linksSchema })), () => []
)
export const world = World.define({ components: [Station, Mail], resources: [Sections] })
/** What the painter needs from the panel it draws in. */
export interface Stage {
  readonly tick: number
  readonly lerp: (read: (model: Model) => number) => number
  readonly world: ReturnType<typeof world.initial>
}

/** The driving keys. A button of the page sends the same messages. */
export const Controls = Actions.actions("alpine", {
  west: Actions.button([Actions.key("ArrowLeft")]),
  east: Actions.button([Actions.key("ArrowRight")]),
  stop: Actions.button([Actions.key("Space")]),
  restart: Actions.button([Actions.key("KeyR")])
})
const heading = (m: Model, direction: Direction) =>
  ({ direction, left: direction === 0 ? m.left : direction === -1 })

export const Alpine = Scene.simulation({
  name: "AlpinePost", model, messages: [Drive, Ready, Reset],
  input: { west: Controls.west, east: Controls.east, stop: Controls.stop, restart: Controls.restart },
  events: [Departed, Announced, Restarted],
  world,
  // What the dispatcher of this machine must fetch next, and which run it belongs to.
  shares: ({ model }) => ({ ...request(model), restart: model.restart })
})
export const AlpineLogic = Alpine.logic({
  init: initial,
  press: {
    west: $ => $.evolve(heading($.model, -1)).emit(new Departed({ direction: -1 })),
    east: $ => $.evolve(heading($.model, 1)).emit(new Departed({ direction: 1 })),
    stop: $ => $.evolve(heading($.model, 0)).emit(new Departed({ direction: 0 })),
    restart: $ => $.write(world => {
      for (const links of world.resource(Sections)) Level.despawn(world, links.objects)
      world.setResource(Sections, [])
    }).set({ ...initial(), restart: $.tick }).emit(new Restarted())
  },
  update: {
    Drive: ($, { direction }) => $.evolve(heading($.model, direction)).emit(new Departed({ direction })),
    Reset: $ => $.write(world => {
      for (const links of world.resource(Sections)) Level.despawn(world, links.objects)
      world.setResource(Sections, [])
    }).set({ ...initial(), restart: $.tick }).emit(new Restarted()),
    Ready($, { chunks }) {
      const { enter, leave } = request($.model)
      // Discard completions made obsolete by a change of direction.
      if (!enter.length && !leave.length) return $.model
      if (chunks.length !== enter.length || chunks.some((chunk, i) => chunk.id !== enter[i])) return $.model
      const change = { tick: $.tick + 24, enter: chunks, leave }
      return $.evolve({ regions: r => Region.schedule(r, change) }).emit(new Announced({ change }))
    }
  },
  step($) {
    const m = $.model
    const { state: regions, entered, exited } = Region.activate(m.regions, $.tick)
    const next = Math.max(110, Math.min(sections.length * length - 85, m.x + m.direction * 4))
    const region = sections[Math.floor(next / length)]
    const x = regions.active.some(c => c.id === region) ? next : m.x
    const collected = [...m.collected]
    const delivered: Entity.Entity[] = []
    // `$.world` shows the start of the tick, and the edits below land once this transition is the one kept.
    for (const { entity, mail } of $.world.rows(letters)) {
      if (mail.id === region && Math.abs(mail.x - x) <= 23 && !collected.includes(mail.id)) {
        delivered.push(entity)
        collected.push(mail.id)
      }
    }
    return $.write(world => {
      const links = world.resource(Sections).filter(link => {
        if (!exited.some(chunk => chunk.id === link.id)) return true
        Level.despawn(world, link.objects)
        return false
      })
      for (const entity of delivered) world.despawn(entity)
      for (const { id, value } of entered) {
        const place = (item: Level.Placement) => {
          const { x: left, y } = Level.position(item)
          return { id, x: origin(id) + left, y }
        }
        const objects = Level.spawn(value, {
          Station: item => world.spawn(Depot, { station: { ...place(item), name: item.name, roof: item.props.roof } }),
          Mail: item => m.collected.includes(id) ? undefined : world.spawn(Letter, { mail: place(item) })
        })
        links.push({ id, objects })
      }
      world.setResource(Sections, links)
    }).set({ ...m, x, regions, collected, direction: next === m.x ? 0 : m.direction })
  }
})

export class Loaded extends Message.make("Loaded", { input: { chunks: Schema.Array(Schema.Struct({ id: Schema.String, value: Stops.schema })) } }) {}

/**
 * The dispatcher of this machine. Loading maps is work outside simulation time, so a local scene owns the session and
 * fetches what the train asks for, then hands the plans over as a `Ready` message. Replays and restores never need
 * the editor files again.
 */
export const Dispatcher = Scene.local({
  name: "Dispatcher", model: Schema.Struct({ asked: Schema.String }), messages: [Loaded]
})
export const dispatcher = (maps: ReturnType<typeof catalog>) => Dispatcher.logic({
  uses: [Scene.optional(Alpine)],
  children: () => ({ route: Session.local(AlpineLogic) }),
  init: () => ({ asked: "" }),
  update: { Loaded: ($, { chunks }) => $.send(Alpine, new Ready({ chunks })) },
  step($) {
    const wanted = $.get(Alpine)
    if (wanted === undefined || !wanted.enter.length) return $.model
    const asked = wanted.restart + ":" + wanted.enter.join()
    if (asked === $.model.asked) return $.model
    // A map that cannot be read is a broken build, not a state this game plays on.
    return $.evolve({ asked }).run(Effect.scoped(Effect.map(
      Effect.orDie(Region.load(maps, wanted.enter)), chunks => new Loaded({ chunks })
    )))
  }
})
