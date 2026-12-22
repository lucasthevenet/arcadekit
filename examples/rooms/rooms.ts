/**
 * Windward Cup on the scene tree: a course every peer runs, and one skipper per member the room seated.
 *
 * A skipper records the tick its own player asked to trim. The course sails both lanes from those asks, so one set of
 * rules decides the gust, the cooldown and the finish, and a lane the room has seated nobody on sails at idle speed.
 */
import { Schema } from "effect"
import { Actions, Message, Player, Scene } from "arcadekit"

/** Which lane a seat of the match sails. Seat zero is Coral. */
export const sides = ["red", "blue"] as const
export type Side = typeof sides[number]

const boat = Schema.Struct({ distance: Schema.Int, speed: Schema.Int, next: Schema.Int })
const fresh = () => ({ distance: 0, speed: 0, next: 0 })
export const finish = 2100
export const countdown = 90
export const gust = (tick: number) => Math.abs(tick % 48 - 24) / 24

/** The trim button of a skipper's own view. A press of the control is the same ask on any device. */
export class Trim extends Message.player("Trim") {}

export const Pad = Actions.actions("cup", {
  trim: Actions.button([Actions.key("Space"), Actions.pad("South")])
})

export const Skipper = Scene.simulation({
  name: "Skipper",
  key: Player.Id,
  props: Schema.Struct({ side: Schema.Literals(sides) }),
  /** The tick this skipper last asked to pull on, or -1 while it never has. */
  model: Schema.Struct({ asked: Schema.Int }),
  messages: [Trim],
  input: { trim: Pad.trim },
  shares: ({ model, props }) => ({ side: props.side, asked: model.asked })
})

const course = Schema.Struct({
  tick: Schema.Int, red: boat, blue: boat, winner: Schema.Literals(["", "red", "blue", "tie"])
})
export type Model = typeof course.Type

export const Course = Scene.simulation({
  name: "WindwardCup",
  model: course,
  shares: ({ model }) => model
})

/** A skipper reads the course it sails, so that its own controls can show the cooldown and the countdown. */
export const SkipperLogic = Skipper.logic({
  uses: [Scene.optional(Course)],
  init: () => ({ asked: -1 }),
  update: { Trim: $ => $.set({ asked: $.tick }) },
  press: { trim: $ => $.set({ asked: $.tick }) }
})

export const CourseLogic = Course.logic({
  uses: [Skipper],
  children: ({ players }) => ({
    skippers: players.map((key, slot) => Scene.child(SkipperLogic, { key, props: { side: sides[slot] ?? "blue" } }))
  }),
  init: () => ({ tick: 0, red: fresh(), blue: fresh(), winner: "" as const }),
  step($) {
    const { model, tick } = $
    if (model.winner) return $
    if (tick < countdown) return $.set({ ...model, tick })
    // A read sees the commit before this tick, so the newest ask a skipper can have made is the previous tick's.
    const skippers = [...$.all(Skipper).values()]
    const asking = (side: Side) => skippers.find(skipper => skipper.side === side)?.asked === tick - 1
    function sail(previous: typeof boat.Type, trim: boolean) {
      const pull = trim && tick >= previous.next
      const speed = pull ? (gust(tick) <= .3 ? 21 : 10) : Math.max(2, previous.speed - 1)
      return { distance: previous.distance + speed, speed, next: pull ? tick + 18 : previous.next }
    }
    const red = sail(model.red, asking("red")), blue = sail(model.blue, asking("blue"))
    if (Math.max(red.distance, blue.distance) < finish) return $.set({ tick, red, blue, winner: "" })
    return $.set({
      tick, red, blue, winner: red.distance === blue.distance ? "tie" : red.distance > blue.distance ? "red" : "blue"
    })
  }
})
