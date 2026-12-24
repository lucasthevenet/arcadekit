import { Schema } from "effect"
import { Message, Player, Scene } from "arcadekit"
import { Sail } from "./controls.ts"
import { Course } from "./course.ts"
import { Inventory, InventoryLogic } from "./inventory.ts"

export class LapCompleted extends Message.make("LapCompleted", { lap: Schema.Int }) {}

export const Boat = Scene.simulation({
  name: "Boat",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Int }),
  model: Schema.Struct({
    x: Schema.Finite, y: Schema.Finite, heading: Schema.Finite, speed: Schema.Finite,
    rounded: Schema.Int, boost: Schema.Int, bag: Schema.Boolean
  }),
  emits: [LapCompleted],
  input: Sail,
  shares: ({ model }) => ({ x: model.x, y: model.y, speed: model.speed, rounded: model.rounded })
})

export const BoatLogic = Boat.logic({
  uses: [Boat, Course, Scene.optional(Inventory)],
  children: ({ model }) => ({ bag: model.bag && Scene.child(InventoryLogic) }),
  init: $ => ({ x: 10, y: 10 + $.props.lane * 8, heading: 0, speed: 0, rounded: 0, boost: 0, bag: false }),
  on: {
    Boost: $ => $.evolve({ boost: 45 }),
    Bag: $ => $.evolve({ bag: open => !open }),
    Inventory: {
      Used: ($, { item }) => item === "Turbo" ? $.evolve({ boost: 180, bag: false }) : $.evolve({ bag: false }),
      Closed: $ => $.evolve({ bag: false })
    }
  },
  step: $ => {
    const course = $.get(Course)
    const { boost, rounded, x, y } = $.model
    const heading = $.model.heading + $.input.Steer * 2 * $.dt
    // `Boat` seen from a boat is its rivals. Sailing in a wake is faster.
    const drafting = [...$.all(Boat).values()].some(rival => Math.hypot(rival.x - x, rival.y - y) < 3)
    const speed = Math.max(0, $.input.Throttle) * (boost > 0 ? 24 : 12) * (drafting ? 1.1 : 1)
    const buoy = course.next(rounded)
    const reached = Math.hypot(buoy.x - x, buoy.y - y) < 4
    const next = $.evolve({
      heading, speed,
      x: x + Math.cos(heading) * speed * $.dt,
      y: y + Math.sin(heading) * speed * $.dt,
      boost: Math.max(0, boost - 1),
      rounded: reached ? rounded + 1 : rounded
    })
    const lap = course.lapOf(rounded + 1)
    return reached && lap > course.lapOf(rounded) ? next.emit(new LapCompleted({ lap })) : next
  }
})
