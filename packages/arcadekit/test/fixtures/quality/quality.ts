import { Effect, Option } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Bounds2, Vec2 } from "arcadekit/math"

/** The sky, which turns by itself. */
class Survey extends Node.Service<Survey>()("StarCensus", {
  make: Effect.fnUntraced(function*() {
    const phase = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => phase.update(at => at + dt)))
    return { phase: phase.get }
  })
}) {}
const SurveyGame = Node.simulation(Survey)

export const Controls = Input.actions("Display", {
  Load: Input.button()
})

/**
 * The display: what the viewer panned to, which resolution they chose, and whether the sky draws every star. These
 * belong to this machine, not to the simulation, so they live in the node of the page that holds the session.
 */
export class Display extends Node.Service<Display>()("Display", {
  make: Effect.fnUntraced(function*() {
    const sky = yield* Session.add("Sky", SurveyGame)
    const position = yield* Node.state(640)
    const mode = yield* Node.state("auto")
    const heavy = yield* Node.state(false)
    // Drawing every star is a real cost, which is what the adaptive resolution answers to.
    yield* Node.connect(Seat.anyone.pressed(Controls.Load), () => Effect.andThen(mode.set("auto"), heavy.update(was => !was)))
    return {
      position: position.get, mode: mode.get, heavy: heavy.get,
      pan: position.set, choose: mode.set,
      /** How far the sky has turned. A picture gets it between two ticks. */
      phase: Node.between(Effect.map(sky.predicted(({ phase }) => phase), Option.getOrElse(() => 0)))
    }
  })
}) {}

export const stars = Array.from({ length: 2400 }, (_, i) => {
  const x = (i * 6343.9) % 3600, y = (i * 435.8 + 191 * Math.sin(i)) % 1200
  return { x, y, radius: (1 + i % 5) * .45, box: Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(6, 6)) }
})
