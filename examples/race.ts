import { Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"

export class Boosted extends Event.make("Boosted", {
  readyAt: Schema.Int
}) {}

export class CoolingDown extends Rejection.make("CoolingDown", {
  remaining: Schema.Int
}) {}
export class Empty extends Rejection.make("Empty") {}
export class RaceOver extends Rejection.make("RaceOver") {}

export class Boost extends Action.make("Boost", {
  input: {},
  events: [Boosted],
  rejects: [CoolingDown, Empty, RaceOver]
}) {}

export class Finished extends Event.make("Finished", {
  ticks: Schema.Int
}) {}

const RaceDef = Scene.define({
  name: "Race",
  props: Schema.Struct({ runId: Schema.String }),
  model: Schema.Struct({
    distance: Schema.Int, charges: Schema.Int,
    readyAt: Schema.Int, finished: Schema.Boolean
  }),
  clock: Tick.fixed(60),
  actions: [Boost],
  events: [Finished]
})

export const Race = RaceDef.logic({
  init: () => ({
    distance: 0, charges: 2, readyAt: 0, finished: false
  }),

  decide: {
    Boost: ({ model: m, tick }) => {
      if (m.finished) return new RaceOver()
      if (m.charges === 0) return new Empty()
      if (tick < m.readyAt)
        return new CoolingDown({ remaining: m.readyAt - tick })
      return [new Boosted({ readyAt: tick + 30 })]
    }
  },

  evolve: {
    Boosted: (m, e) => ({
      ...m, charges: m.charges - 1,
      readyAt: e.readyAt, distance: m.distance + 12
    }),
    Finished: m => ({ ...m, distance: 100, finished: true })
  },

  step: $ => {
    if ($.model.finished) return $.model
    if ($.model.distance + 1 >= 100)
      return $.record(new Finished({ ticks: $.tick }))
    return $.evolve({ distance: n => n + 1 })
  },

  invariants: {
    ValidCharges: m => m.charges >= 0 && m.charges <= 2,
    ValidDistance: m => m.distance >= 0 && m.distance <= 100,
    FinishAtLine: m => m.finished === (m.distance === 100)
  }
})
