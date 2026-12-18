import { Schema } from "effect"
import { Simulation, Input, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"

const boat = Schema.Struct({ distance: Schema.Int, speed: Schema.Int, next: Schema.Int })
const fresh = () => ({ distance: 0, speed: 0, next: 0 })
export const finish = 2100
export const countdown = 90
export const gust = (tick: number) => Math.abs(tick % 48 - 24) / 24

export const Course = Scene.define({
  name: "WindwardCup", clock: Tick.fixed(30),
  model: Schema.Struct({ red: boat, blue: boat, winner: Schema.Literals(["", "red", "blue", "tie"]) }),
  input: { red: Input.button(), blue: Input.button() }
}).logic({
  init: () => ({ red: fresh(), blue: fresh(), winner: "" as const }),
  step({ model, input, tick }) {
    if (model.winner || tick < countdown) return model
    function sail(previous: typeof boat.Type, trim: boolean) {
      const pull = trim && tick >= previous.next
      const speed = pull ? (gust(tick) <= .3 ? 21 : 10) : Math.max(2, previous.speed - 1)
      return { distance: previous.distance + speed, speed, next: pull ? tick + 18 : previous.next }
    }
    const red = sail(model.red, input.red), blue = sail(model.blue, input.blue)
    if (Math.max(red.distance, blue.distance) < finish) return { red, blue, winner: "" }
    return { red, blue, winner: red.distance === blue.distance ? "tie" : red.distance > blue.distance ? "red" : "blue" }
  }
})

export const Cup = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(Course), {
  maxPlayers: 2, build: "cup-1", input: { trim: Input.button() }, predict: () => ({}),
  controls: ({ seats }) => ({ red: seats[0]!.trim, blue: seats[1]?.trim ?? false })
}), ["red", "blue"])
export type Boat = typeof Cup.players[number]
export type State = Scene.State<typeof Course.spec>
