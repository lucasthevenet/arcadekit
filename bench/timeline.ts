import { Effect } from "effect"
import { Node } from "arcadekit"
import { Timeline } from "arcadekit/timeline"
import { measure } from "./measure.ts"

const { call, parallel, sequence, to, wait } = Timeline
const actors = 1000
// Somebody looks at every actor on every tick, which is when the values are worked out.
class Actor extends Node.Service<Actor>()("Actor", {
  make: Effect.gen(function*() {
    const beats = yield* Node.state(0)
    const { values } = yield* Timeline.make({
      autoplay: true, loop: true, from: { x: 0, y: 0, glow: 0 },
      play: sequence(
        parallel(to("x", 240, "1 second", "outQuad"), to("glow", 1, "500 millis", "smooth")),
        call(beats.update(n => n + 1)),
        parallel(sequence(wait("200 millis"), to("y", 40, "1 second", [.3, .05, .1, 1])), to("x", 0, "1500 millis", "inOutCubic")),
        parallel(to("y", 0, "300 millis"), to("glow", 0, "300 millis"))
      )
    })
    return { look: Effect.all(values) }
  })
}) {}
class Stage extends Node.Service<Stage>()("Stage", {
  make: Effect.gen(function*() {
    const cast = yield* Node.group("Cast", Actor), total = yield* Node.state(0)
    for (let index = 0; index < actors; index++) yield* cast.spawn()
    yield* Node.process(Effect.gen(function*() {
      let sum = 0
      for (const actor of yield* cast.all) sum += (yield* actor.look).x
      yield* total.set(sum)
    }))
  })
}) {}

await measure(Node.simulation(Stage), { warm: 60, ticks: 300 }, { actors })
