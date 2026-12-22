/**
 * The old-runtime Starfall, kept as a fixture for the suites that still test the old runtime.
 *
 * `examples/timers` now runs on the scene kernel. `property.test.ts` and `worker.test.ts` cover `Scene.define`
 * machinery (generated batches, worker handoff) that has no kernel counterpart yet, and both need a scene with an
 * internal timer and named random streams. Phase 6 deletes this with the runtime it exercises.
 */
import { Schema } from "effect"
import { Event, Message, Scene, Tick } from "arcadekit"

const model = Schema.Struct({
  round: Schema.Int, star: Schema.Int, score: Schema.Int, sky: Schema.Int, finished: Schema.Boolean
})
class Appeared extends Event.make("Appeared") {}
class Caught extends Event.make("Caught") {}
class Painted extends Event.make("Painted") {}
class Finished extends Event.make("Finished") {}
class Miss extends Event.make("Miss") {}
class Rise extends Message.make("Rise") {}
class Dawn extends Message.make("Dawn") {}
export class Catch extends Message.make("Catch", { input: { cell: Schema.Int } }) {}
export class Paint extends Message.player("Paint") {}
export const period = 36
export const rounds = 12
export const cells = 12
export const Starfall = Scene.define({
  name: "Starfall", clock: Tick.fixed(30), model, messages: [Rise, Dawn, Catch, Paint],
  events: [Appeared, Finished, Caught, Miss, Painted]
}).logic({
  init($) {
    $.every("stars", period, new Rise())
    $.after("dawn", period * rounds, new Dawn())
    return { round: 1, star: Math.floor($.random.for("stars")() * cells), score: 0, sky: 0, finished: false }
  },
  update: {
    Rise($) {
      if ($.model.round + 1 === rounds) $.cancel("stars")
      return $.evolve({ round: n => n + 1, star: Math.floor($.random.for("stars")() * cells) }).emit(new Appeared())
    },
    Dawn: $ => $.evolve({ finished: true, star: -1 }).emit(new Finished()),
    Catch: ($, { cell }) => $.model.star >= 0 && $.model.star === cell
      ? $.evolve({ score: n => n + 1, star: -1 }).emit(new Caught()) : $.emit(new Miss()),
    Paint: $ => $.evolve({ sky: n => (n + 1 + Math.floor($.random.for("sky")() * 3)) % 4 }).emit(new Painted())
  }
})
