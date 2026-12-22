import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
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

export class Toggle extends Message.make("Toggle") {}
export class Replay extends Message.make("Replay") {}
export class Skip extends Message.make("Skip") {}
export class Seek extends Message.make("Seek", { input: { tick: Schema.Int } }) {}

/** The cutscene is presentation, so its cursor lives in a scene of this machine: where it is, and the last cue. */
const viewing = Schema.Struct({ playback: Crossing.schema, cue: Schema.String })
type Viewing = typeof viewing.Type
export const Theater = Scene.local({ name: "Moonrise", model: viewing, messages: [Toggle, Replay, Skip, Seek] })

const opening = (): Viewing => ({ playback: Crossing.initial(), cue: "Departure" })
const played = (was: Viewing, { state, cues }: ReturnType<typeof Crossing.advance>): Viewing =>
  ({ playback: state, cue: cues.at(-1) ?? was.cue })

export const TheaterLogic = Theater.logic({
  init: opening,
  update: {
    Toggle($) {
      const { playback } = $.model
      if (playback.status === "Finished") return $.set(opening())
      return $.evolve({ playback: playback.status === "Running" ? Crossing.pause : Crossing.resume })
    },
    Replay: $ => $.set(opening()),
    Skip: $ => $.set(played($.model, Crossing.skip($.model.playback))),
    Seek: ($, { tick }) => $.set({ playback: Crossing.pause(Crossing.seek($.model.playback, tick)), cue: "Preview" })
  },
  // A paused or finished timeline does not move, so the step asks it on every tick.
  step: $ => $.set(played($.model, Crossing.advance($.model.playback)))
})
