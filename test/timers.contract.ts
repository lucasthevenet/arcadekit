import { Schema } from "effect"
import { Action, Scene, Tick } from "arcadekit"
class Wake extends Action.make("Wake") {}
class Nap extends Action.make("Nap") {}
Scene.define({ name: "Types", model: Schema.Int, clock: Tick.fixed(1), actions: [Wake] }).logic({
  init($) {
    $.after("wake", 1, new Wake())
    // @ts-expect-error timers dispatch registered scene actions
    $.every("nap", 5, new Nap())
    return $.random.for("weather")()
  },
  decide: {
    Wake($) {
      // @ts-expect-error decisions cannot mutate timers
      $.cancel("wake")
      return []
    }
  },
  step($) {
    // @ts-expect-error stream keys are stable strings
    $.random.for(42)
    return $.model
  }
})
