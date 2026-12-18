import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Ability } from "arcadekit/abilities"

export const islands = [0, 1, 2] as const
export type Island = typeof islands[number]
const target = Schema.Literals(islands)
export const Spells = Ability.define({
  name: "Skykeeper",
  resources: { light: 9 },
  groups: { weather: 36 },
  abilities: {
    Rain: { target, group: "weather", cooldown: 18, charges: { max: 2, recharge: 156 } },
    Sunbeam: { target, group: "weather", windup: 30, channel: { pulses: 3, every: 27 }, recovery: 8 },
    Bloom: { cost: { light: 9 }, windup: 72, interruptible: false }
  }
})

const tree = Schema.Struct({
  wateredAt: Schema.NullOr(Schema.Int), growth: Schema.Literals([0, 1, 2, 3]), grewAt: Schema.NullOr(Schema.Int)
})
const model = Schema.Struct({
  spells: Spells.schema, trees: Schema.Tuple([tree, tree, tree]), bloomedAt: Schema.NullOr(Schema.Int)
})
export type Model = typeof model.Type
const seedling = () => ({ wateredAt: null, growth: 0 as const, grewAt: null })
const initial = (): Model => ({
  spells: Spells.initial({ light: 0 }), trees: [seedling(), seedling(), seedling()], bloomedAt: null
})
const request = { request: Spells.request }
class Started extends Event.make("Started", request) {}
class Interrupted extends Event.make("Interrupted") {}
class Restarted extends Event.make("Restarted") {}
class Pulsed extends Event.make("Pulsed", { pulse: Spells.pulse }) {}
class Blocked extends Rejection.make("Blocked", { reason: Spells.failure }) {}
class InvalidTarget extends Rejection.make("InvalidTarget") {}
export class Cast extends Action.player("Cast", {
  input: request, events: [Started], rejects: [Blocked, InvalidTarget]
}) {}
export class Cancel extends Action.player("Cancel", { events: [Interrupted], rejects: [Blocked] }) {}
export class Reset extends Action.make("Reset", { events: [Restarted] }) {}

// Target selection belongs to the view. The exact island is part of the recorded intent.
export function validTarget(m: Model, r: typeof Spells.request.Type) {
  if (m.bloomedAt !== null) return false
  if (r._tag === "Bloom") return true
  const tree = m.trees[r.target]
  return r._tag === "Rain" ? tree.wateredAt === null : tree.wateredAt !== null && tree.growth < 3
}

export const Skybloom = Scene.define({
  name: "Skybloom", clock: Tick.fixed(60), model,
  actions: [Cast, Cancel, Reset], events: [Pulsed]
}).logic({
  init: initial,
  update: {
    Cast($, { request }) {
      const { failure } = Spells.status($.model.spells, request._tag)
      if (failure) return $.reject(new Blocked({ reason: failure }))
      if (!validTarget($.model, request)) return $.reject(new InvalidTarget())
      const spells = Result.getOrThrow(Spells.cast($.model.spells, request))
      return $.evolve({ spells }).emit(new Started({ request }))
    },
    Cancel($) {
      const result = Spells.cancel($.model.spells)
      return Result.isFailure(result) ? $.reject(new Blocked({ reason: result.failure }))
        : $.evolve({ spells: result.success }).emit(new Interrupted())
    },
    Reset: $ => $.set(initial()).emit(new Restarted())
  },
  step($) {
    const { state, pulse } = Spells.step($.model.spells)
    if (!pulse) return state === $.model.spells ? $.model : $.evolve({ spells: state })
    const output = $.emit(new Pulsed({ pulse }))
    const { request } = pulse
    if (request._tag === "Bloom") return output.evolve({ spells: state, bloomedAt: $.tick })
    if (!validTarget($.model, request)) return output.evolve({ spells: state })
    const trees: [...Model["trees"]] = [...$.model.trees]
    const current = trees[request.target]
    const growth = ([1, 2, 3, 3] as const)[current.growth]
    trees[request.target] = request._tag === "Rain" ? { ...current, wateredAt: $.tick } :
      { ...current, growth, grewAt: $.tick }
    // A restarted beam only earns light for new growth.
    const earned = trees[request.target].growth > current.growth
    return output.evolve({ trees, spells: earned ? Spells.gain(state, "light", 1) : state })
  },
  invariants: {
    "Light tracks growth until Bloom spends it": m => {
      const spent = m.bloomedAt !== null || m.spells.active?.request._tag === "Bloom"
      return m.trees.reduce((total, tree) => total + tree.growth, 0) === m.spells.resources.light + (spent ? 9 : 0)
    }
  }
})
