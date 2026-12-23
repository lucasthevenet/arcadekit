import { Message } from "arcadekit"
import { Timeline, Tween } from "arcadekit/timeline"
import { Crossing } from "../examples/timeline/timeline.ts"
class Cue extends Message.make("Cue", { name: Crossing.cue }) {}
new Cue({ name: "Harbor reached" })
const x: number = Crossing.at(2).x
void x
// @ts-expect-error unknown cue
new Cue({ name: "Unknown" })
// @ts-expect-error channel was never declared
Crossing.at(2).wind
// @ts-expect-error unknown easing
Tween.to("x", 5, 1, "cubicc")
// @ts-expect-error channel is absent from initial values
Timeline.define({ name: "Invalid", initial: { x: 1 }, timeline: Tween.to("y", 12, 4) })
