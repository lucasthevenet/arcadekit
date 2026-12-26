import { Effect, Schema } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Timeline, Tween } from "arcadekit/timeline"

const { sequence, parallel, cue, wait } = Timeline
const { to } = Tween
export const Crossing = Timeline.define({
  name: "Moonrise", initial: { x: -120, y: 0, moon: 0, night: 0, lights: 0, sail: 0 },
  timeline: sequence(
    parallel(to("x", 240, 105, "outQuad"), to("sail", 1, 60, "smooth")),
    cue("At the dock"),
    parallel(
      sequence(wait(20), to("moon", 1, 130, [.3, .05, .1, 1])),
      to("night", 1, 150, "inOutQuad"),
      sequence(wait(90), cue("Lanterns on"), to("lights", 1, 30))
    ),
    wait(15), cue("Setting sail"),
    parallel(to("x", 730, 140, "inOutCubic"), to("y", 20, 140, "smooth")),
    to("sail", 0, 30, "smooth"),
    cue("Harbor reached", { onSkip: true })
  )
})

export const Controls = Input.actions("Theater", {
  Toggle: Input.button(),
  Replay: Input.button(),
  Skip: Input.button(),
  Seek: Input.choice({ tick: Schema.Int })
})

/** The cutscene is presentation, so it is a node of the page. `cue` is the caption in the header. */
export class Theater extends Node.Service<Theater>()("Moonrise", {
  make: Effect.fnUntraced(function*() {
    const playback = yield* Node.state(Crossing.initial())
    const cue = yield* Node.state("Departure")
    const replay = Effect.andThen(playback.set(Crossing.initial()), cue.set("Departure"))
    const show = Effect.fnUntraced(function*({ state, cues }: ReturnType<typeof Crossing.advance>) {
      yield* playback.set(state)
      if (cues.length > 0) yield* cue.set(cues.at(-1)!)
    })
    yield* Node.connect(Seat.anyone.pressed(Controls.Toggle), Effect.fnUntraced(function*() {
      const { status } = yield* playback.get
      if (status === "Finished") return yield* replay
      yield* playback.update(status === "Running" ? Crossing.pause : Crossing.resume)
    }))
    yield* Node.connect(Seat.anyone.pressed(Controls.Replay), () => replay)
    yield* Node.connect(Seat.anyone.pressed(Controls.Skip), () => Effect.flatMap(playback.get, now => show(Crossing.skip(now))))
    yield* Node.connect(Seat.anyone.pressed(Controls.Seek), Effect.fnUntraced(function*({ data }) {
      yield* playback.update(now => Crossing.pause(Crossing.seek(now, data.tick)))
      yield* cue.set("Preview")
    }))
    // A paused or finished timeline does not move, so the node asks it on every tick.
    yield* Node.process(Effect.flatMap(playback.get, now => show(Crossing.advance(now))))
    return { playback: playback.get, cue: cue.get }
  })
}) {}
