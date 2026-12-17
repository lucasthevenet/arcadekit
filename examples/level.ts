import { Schema } from "effect"
import { Action, Event, Scene, Tick } from "arcadekit"
import { Component, Prefab, Query, World } from "arcadekit/ecs"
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
const model = Schema.Struct({
  regions: Region.schema(Stops.schema),
  links: Schema.Array(Schema.Struct({ id: Schema.String, objects: Level.linksSchema })),
  collected: Schema.Array(Schema.String), x: Schema.Finite, direction, left: Schema.Boolean, restart: Schema.Int
})
export type Model = typeof model.Type
const initial = (): Model => ({
  regions: Region.initial<MapData>(), links: [], collected: [], x: 190, direction: 0, left: false, restart: 0
})

/** A constant area around the train. Camera settings only affect drawing. */
export function request(m: Model) {
  const area = Bounds2.fromCenter(Vec2.make(m.x, 200), Vec2.make(960, 400))
  return Region.diff(m.regions, Partition.interest(index, [area]))
}

class Announced extends Event.make("Announced", { change: Region.changeSchema(Stops.schema) }) {}
export class Ready extends Action.player("Ready", {
  input: { chunks: Schema.Array(Schema.Struct({ id: Schema.String, value: Stops.schema })) }, events: [Announced]
}) {}
class Departed extends Event.make("Departed", { direction }) {}
class Restarted extends Event.make("Restarted") {}
export class Drive extends Action.make("Drive", { input: { direction }, events: [Departed] }) {}
export class Reset extends Action.make("Reset", { events: [Restarted] }) {}

export const Alpine = Scene.define({
  name: "AlpinePost", clock: Tick.fixed(60), model, actions: [Drive, Ready, Reset],
  world: World.define({ components: [Station, Mail] })
}).logic({
  init: initial,
  decide: {
    Drive: (_, { direction }) => [new Departed({ direction })],
    Reset: () => [new Restarted()],
    Ready({ model, tick }, { chunks }) {
      const { enter, leave } = request(model)
      // A turn can make a completed load obsolete. Only the authority chooses an activation tick.
      if (!enter.length && !leave.length) return []
      if (chunks.length !== enter.length || chunks.some((chunk, i) => chunk.id !== enter[i])) return []
      return [new Announced({ change: { tick: tick + 24, enter: chunks, leave } })]
    }
  },
  evolve: {
    Departed: (m, { direction }) => ({ ...m, direction, left: direction === 0 ? m.left : direction === -1 }),
    Announced: (m, e) => ({ ...m, regions: Region.schedule(m.regions, e.change) }),
    Restarted(m, _, { world, tick }) {
      for (const links of m.links) Level.despawn(world, links.objects)
      return { ...initial(), restart: tick }
    }
  },
  step({ world, model: m, tick }) {
    const { state: regions, entered, exited } = Region.activate(m.regions, tick)
    const links = m.links.filter(link => {
      if (!exited.some(chunk => chunk.id === link.id)) return true
      Level.despawn(world, link.objects)
      return false
    })
    for (const { id, value } of entered) {
      const place = (item: Level.Placement) => {
        const { x, y } = Level.position(item)
        return { id, x: origin(id) + x, y }
      }
      const objects = Level.spawn(value, {
        Station: item => world.spawn(Depot, { station: { ...place(item), name: item.name, roof: item.props.roof } }),
        Mail: item => m.collected.includes(id) ? undefined : world.spawn(Letter, { mail: place(item) })
      })
      links.push({ id, objects })
    }
    const next = Math.max(110, Math.min(sections.length * length - 85, m.x + m.direction * 4))
    const region = sections[Math.floor(next / length)]
    const x = regions.active.some(c => c.id === region) ? next : m.x
    const collected = [...m.collected]
    for (const { entity, mail } of world.rows(letters)) {
      if (mail.id === region && Math.abs(mail.x - x) <= 23 && !collected.includes(mail.id)) {
        world.despawn(entity)
        collected.push(mail.id)
      }
    }
    return { ...m, x, regions, links, collected, direction: next === m.x ? 0 : m.direction }
  }
})
