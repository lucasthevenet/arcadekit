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
  decide: {
    Rise: () => [new Appeared()],
    Dawn: () => [new Finished()],
    Catch: ({ model }, { cell }) => model.star >= 0 && model.star === cell ? [new Caught()] : new Miss(),
    Paint: () => [new Painted()]
  },
  evolve: {
    Appeared(m, _, $) {
      if (m.round + 1 === rounds) $.cancel("stars")
      return { ...m, round: m.round + 1, star: Math.floor($.random.for("stars")() * cells) }
    },
    Caught: m => ({ ...m, score: m.score + 1, star: -1 }),
    Painted: (m, _, $) => ({ ...m, sky: (m.sky + 1 + Math.floor($.random.for("sky")() * 3)) % 4 }),
    Finished: m => ({ ...m, finished: true, star: -1 })
  }
})
