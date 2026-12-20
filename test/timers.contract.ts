import { Schema } from "effect"
import { Message, Scene, Tick } from "arcadekit"
class Wake extends Message.make("Wake") {}
class Nap extends Message.make("Nap") {}
Scene.define({ name: "Types", model: Schema.Int, clock: Tick.fixed(1), messages: [Wake] }).logic({
  init($) {
    $.after("wake", 1, new Wake())
    // @ts-expect-error timers dispatch registered scene messages
    $.every("nap", 5, new Nap())
    return $.random.for("weather")()
  },
  update: {
    Wake($) {
      $.cancel("wake")
      return $.model
    }
  },
  step($) {
    // @ts-expect-error stream keys are stable strings
    $.random.for(42)
    return $.model
  }
})
