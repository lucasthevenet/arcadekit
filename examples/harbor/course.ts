import { Schema } from "effect"
import { Event, Message, Player, Scene } from "arcadekit"

export const Buoy = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

/** A boat completed its last lap. */
export class Finish extends Message.make("Finish", { input: { player: Player.Id } }) {}

/** The first boat is home. */
export class Won extends Event.make("Won", { player: Player.Id }) {}

export const Course = Scene.simulation({
  name: "Course",
  props: Schema.Struct({ laps: Schema.Int }),
  model: Schema.Struct({ buoys: Schema.NonEmptyArray(Buoy), finished: Schema.Array(Player.Id) }),
  messages: [Finish],
  events: [Won],
  shares: ({ model, props }) => ({
    laps: props.laps,
    finished: model.finished,
    /** The next buoy of a boat that has rounded `count` so far. */
    next: (count: number) => model.buoys[count % model.buoys.length] ?? model.buoys[0],
    lapOf: (count: number) => Math.floor(count / model.buoys.length)
  })
})

export const CourseLogic = Course.logic({
  init: $ => ({
    buoys: [{ x: 20, y: 10 }, { x: 60 + $.random() * 20, y: 40 }, { x: 25, y: 70 }] as const,
    finished: []
  }),
  update: {
    Finish: ($, { player }) => {
      const { finished } = $.model
      if (finished.includes(player)) return $
      const next = $.evolve({ finished: [...finished, player] })
      return finished.length === 0 ? next.emit(new Won({ player })) : next
    }
  }
})
