import { Duration, Effect, Schema } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Timeline } from "arcadekit/timeline"

const { sequence, parallel, call, wait, to } = Timeline
export const hz = 60

export const Controls = Input.actions("Theater", {
  Toggle: Input.button(),
  Replay: Input.button(),
  Skip: Input.button(),
  Seek: Input.choice({ tick: Schema.Int })
})

/** The cutscene is presentation, so it is a node of the page. `cue` is the caption in the header. */
export class Theater extends Node.Service<Theater>()("Moonrise", {
  make: Effect.fnUntraced(function*() {
    const cue = yield* Node.state("Departure")
    const crossing = yield* Timeline.make({
      autoplay: true, from: { x: -120, y: 0, moon: 0, night: 0, lights: 0, sail: 0 },
      play: sequence(
        parallel(to("x", 240, "1.75 seconds", "outQuad"), to("sail", 1, "1 second", "smooth")),
        call(cue.set("At the dock")),
        parallel(
          sequence(wait("333 millis"), to("moon", 1, "2167 millis", [.3, .05, .1, 1])),
          to("night", 1, "2.5 seconds", "inOutQuad"),
          sequence(wait("1.5 seconds"), call(cue.set("Lanterns on")), to("lights", 1, "500 millis"))
        ),
        wait("250 millis"), call(cue.set("Setting sail")),
        parallel(to("x", 730, "2333 millis", "inOutCubic"), to("y", 20, "2333 millis", "smooth")),
        to("sail", 0, "500 millis", "smooth"),
        call(cue.set("Harbor reached"), { onSkip: true })
      )
    })
    const replay = Effect.andThen(crossing.play, cue.set("Departure"))
    yield* Node.connect(Seat.anyone.pressed(Controls.Toggle), Effect.fnUntraced(function*() {
      if (yield* crossing.playing) yield* crossing.pause
      else yield* (yield* crossing.left) === 0 ? replay : crossing.resume
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Replay), () => replay)
    yield* Node.connect(Seat.anyone.pressed(Controls.Skip), () => crossing.skip)
    yield* Node.connect(Seat.anyone.pressed(Controls.Seek), ({ data }) =>
      Effect.all([crossing.pause, crossing.seek(Duration.seconds(data.tick / hz)), cue.set("Preview")]))
    return { crossing, cue: cue.get }
  })
}) {}
