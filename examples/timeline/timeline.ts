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
