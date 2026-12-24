import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"

export const Pad = Input.actions("Race", { Boost: Input.button([Input.key("Space")]) })

export class Boosted extends Message.make("Boosted", {
  readyAt: Schema.Int
}) {}

export class CoolingDown extends Message.make("CoolingDown", {
  remaining: Schema.Int
}) {}
export class Empty extends Message.make("Empty") {}
export class RaceOver extends Message.make("RaceOver") {}

export class Finished extends Message.make("Finished", {
  runId: Schema.String,
  ticks: Schema.Int
}) {}

export const Race = Scene.simulation({
  name: "Race",
  props: Schema.Struct({ runId: Schema.String }),
  model: Schema.Struct({
    ticks: Schema.Int, distance: Schema.Int, charges: Schema.Int,
    readyAt: Schema.Int, finished: Schema.Boolean
  }),
  input: Pad,
  emits: [Boosted, CoolingDown, Empty, RaceOver, Finished],
  // What a HUD or another scene may read.
  shares: ({ model }) => ({ distance: model.distance, charges: model.charges }),
  invariants: {
    ValidCharges: ({ model }) => model.charges >= 0 && model.charges <= 2,
    ValidDistance: ({ model }) => model.distance >= 0 && model.distance <= 100,
    FinishAtLine: ({ model }) => model.finished === (model.distance === 100)
  }
})

export const RaceLogic = Race.logic({
  init: () => ({ ticks: 0, distance: 0, charges: 2, readyAt: 0, finished: false }),

  on: {
    Boost: $ => {
      const { charges, finished, readyAt } = $.model
      // Input is handled before the step, so this is the tick that is about to run.
      const tick = $.model.ticks + 1
      if (finished) return $.emit(new RaceOver())
      if (charges === 0) return $.emit(new Empty())
      if (tick < readyAt) return $.emit(new CoolingDown({ remaining: readyAt - tick }))
      return $.evolve({ charges: n => n - 1, readyAt: tick + 30, distance: n => n + 12 })
        .emit(new Boosted({ readyAt: tick + 30 }))
    }
  },

  step: $ => {
    if ($.model.finished) return $
    const ticks = $.model.ticks + 1
    if ($.model.distance + 1 >= 100)
      return $.evolve({ ticks, distance: 100, finished: true }).emit(new Finished({ runId: $.props.runId, ticks }))
    return $.evolve({ ticks, distance: n => n + 1 })
  }
})
