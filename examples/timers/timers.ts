import { Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"

const model = Schema.Struct({
  round: Schema.Int, star: Schema.Int, score: Schema.Int, sky: Schema.Int, finished: Schema.Boolean
})
class Appeared extends Event.make("Appeared") {}
class Caught extends Event.make("Caught") {}
class Painted extends Event.make("Painted") {}
class Finished extends Event.make("Finished") {}
class Miss extends Rejection.make("Miss") {}
class Rise extends Action.make("Rise", { events: [Appeared] }) {}
class Dawn extends Action.make("Dawn", { events: [Finished] }) {}
export class Catch extends Action.make("Catch", { input: { cell: Schema.Int }, events: [Caught], rejects: [Miss] }) {}
export class Paint extends Action.player("Paint", { events: [Painted] }) {}
export const period = 36
export const rounds = 12
export const cells = 12
export const Starfall = Scene.define({
  name: "Starfall", clock: Tick.fixed(30), model, actions: [Rise, Dawn, Catch, Paint]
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
      ? $.evolve({ score: n => n + 1, star: -1 }).emit(new Caught()) : $.reject(new Miss()),
    Paint: $ => $.evolve({ sky: n => (n + 1 + Math.floor($.random.for("sky")() * 3)) % 4 }).emit(new Painted())
  }
})
