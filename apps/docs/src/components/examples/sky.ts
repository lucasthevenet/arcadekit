import { Schema } from "effect"
import { Event } from "arcadekit"
import { Statechart } from "arcadekit/ai"

export class Shower extends Event.make("Shower", { strength: Schema.Int }) {}
export class Clear extends Event.make("Clear") {}

export const duration = { Rain: 240, Drizzle: 120 }
export const Sky = Statechart.make({
  name: "Sky", initial: "Sunny", events: [Shower, Clear],
  states: {
    Sunny: { on: { Shower: [{ target: "Drizzle", when: e => e.strength < 2 }, "Wet"] } },
    Wet: { initial: "Rain", on: { Clear: "Sunny" } },
    Rain: { parent: "Wet", after: { ticks: duration.Rain, target: "Drizzle" } },
    Drizzle: { parent: "Wet", after: { ticks: duration.Drizzle, target: "Sunny" } }
  }
})
