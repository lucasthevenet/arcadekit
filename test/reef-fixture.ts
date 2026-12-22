/**
 * The old-runtime reef, kept here as a fixture for the test network. `examples/replication` runs on the scene
 * kernel now, where a projection reads a committed session instead of a `Scene.define` state, and these tests are
 * about the network between two ends rather than about either tier.
 */
import { Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Interest, Replica } from "arcadekit/replication"

const pilots = ["amber", "aqua"] as const
const kinds = ["Starfish", "Scallop", "Pearl"] as const
const kind = Schema.Literals(kinds)
const point = { x: Schema.Finite, y: Schema.Finite }
const hull = { ...point, facing: Schema.Finite }
const sub = Schema.TaggedStruct("Sub", { ...hull, pilot: Schema.Literals(pilots) })
const find = Schema.TaggedStruct("Find", { ...point, kind })
const entity = Schema.Union([sub, find])
const score = Schema.Struct({ amber: Schema.Int, aqua: Schema.Int })
const order = Schema.Struct({ target: kind, count: Schema.Int })
export type Pilot = typeof pilots[number]
export type Treasure = typeof kind.Type
export type Contact = typeof entity.Type
export type Chart = Replica.View<typeof score.Type, Contact, typeof order.Type>
export const width = 960, height = 480, range = 210, hz = 30, interval = 3

export const ChartView = Replica.define({
  name: "LanternReef", version: 1, entity, shared: score, owner: order,
  interpolate(a, b, t) {
    return { ...b, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
  }
})

const vessel = Schema.Struct({ ...hull, target: kind, count: Schema.Int })
const site = Schema.Struct({ ...point, kind, ready: Schema.Int })
const axis = Input.axis, button = Input.button
const places = [
  [400, 240], [560, 240], [165, 225], [785, 225], [310, 364], [650, 364],
  [95, 114], [220, 96], [340, 116], [466, 80], [602, 116], [740, 96], [865, 114],
  [76, 318], [192, 365], [414, 386], [530, 340], [752, 365], [884, 318],
  [90, 198], [490, 168], [882, 198], [262, 168], [702, 168], [466, 297]
] as const
const clamp = (x: number, low: number, high: number) => Math.max(low, Math.min(x, high))

export const Reef = Scene.define({
  name: "LanternReef", clock: Tick.fixed(hz),
  model: Schema.Struct({ amber: vessel, aqua: vessel, sites: Schema.Array(site) }),
  input: Input.layout({ x: axis(), y: axis(), point: button() })
}).logic({
  init($) {
    const offset = () => Math.floor($.random() * 17) - 8
    return {
      amber: { x: 300, y: 240, facing: 1, target: "Starfish", count: 0 },
      aqua: { x: 660, y: 240, facing: -1, target: "Scallop", count: 0 },
      sites: places.map(([x, y], i) => ({
        x: x + offset(), y: y + offset(), kind: kinds[i % 3]!, ready: 0
      }))
    }
  },
  step($) {
    const { model, players: [first, second], tick } = $
    const sites = model.sites.slice()
    function move(p: typeof vessel.Type, dx: number, dy: number, steer: boolean) {
      if (steer) {
        dx = ((dx + 1) * width / 2 - p.x) / 6
        dy = ((dy + 1) * height / 2 - p.y) / 6
      }
      const speed = 6 / Math.max(1, Math.hypot(dx, dy))
      const x = clamp(p.x + dx * speed, 36, width - 36), y = clamp(p.y + dy * speed, 40, height - 40)
      const facing = Math.abs(dx) < 0.01 ? p.facing : Math.sign(dx)
      const i = sites.findIndex(s => s.kind === p.target && s.ready <= tick && Math.hypot(x - s.x, y - s.y) < 27)
      if (i < 0) return { ...p, x, y, facing }
      const taken = sites[i]!
      sites[i] = { ...taken, ready: tick + 10 * hz }
      // Keep the next order private and choose a different specimen on each pickup.
      const target = kinds[(kinds.indexOf(p.target) + 1 + Math.floor($.random() * 2)) % kinds.length]!
      return { x, y, facing, target, count: p.count + 1 }
    }
    const amber = move(model.amber, first!.input.x, first!.input.y, first!.input.point)
    const aqua = move(model.aqua, second?.input.x ?? 0, second?.input.y ?? 0, second?.input.point ?? false)
    return { amber, aqua, sites }
  }
})

export const Expedition = Multiplayer.bind(Multiplayer.define(Reef, {
  maxPlayers: 2, predict: () => ({})
}), pilots)

export const survey = ChartView.make({ game: Expedition,
  every: interval, keyframeEvery: hz * 5,
  shared: ({ model }) => ({ amber: Math.floor(model.amber.count / 5), aqua: Math.floor(model.aqua.count / 5) }),
  owner({ model }, { player }) {
    const { target, count } = model[player]
    return { target, count: count % 5 }
  },
  *entities({ model, tick }, player) {
    for (const pilot of pilots) {
      const { x, y, facing } = model[pilot]
      yield { id: pilot as string, value: { _tag: "Sub", pilot, x, y, facing } as const }
    }
    if (!player) return
    for (const [index, { x, y, ready, kind }] of model.sites.entries()) {
      if (ready <= tick) yield { id: "site-" + index, value: { _tag: "Find", x, y, kind } as const }
    }
  },
  id: row => row.id,
  interest({ model }, player) {
    const nearby = player && Interest.radius(model[player], { enter: range, exit: range + 12 })
    return ({ value }, known) => value._tag === "Sub" || !!nearby && nearby(value, known)
  },
  entity: row => row.value
})
