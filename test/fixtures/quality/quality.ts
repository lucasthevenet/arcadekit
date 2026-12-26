import { Effect, Option, Schema } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Visibility } from "arcadekit/quality"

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
  Pan: Input.choice({ position: Schema.Int }),
  Mode: Input.choice({ mode: Schema.String }),
  Load: Input.button()
})

/**
 * The display: what the viewer panned to, which resolution they chose, and whether the sky draws every star. These
 * belong to this machine, not to the simulation, so they live in the node of the page that holds the session.
 */
export class Display extends Node.Service<Display>()("Display", {
  make: Effect.fnUntraced(function*() {
    const sky = yield* Session.add("Sky", Session.local(SurveyGame))
    // It keeps what it sees from there, because culling 2400 stars for each drawing would be a cost of its own.
    const view = yield* Node.state(survey(640))
    const mode = yield* Node.state("auto")
    const heavy = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Controls.Pan), ({ data }) => view.set(survey(data.position)))
    yield* Node.connect(Seat.anyone.pressed(Controls.Mode), ({ data }) => mode.set(data.mode))
    // Drawing every star is a real cost, which is what the adaptive resolution answers to.
    yield* Node.connect(Seat.anyone.pressed(Controls.Load), () => Effect.andThen(mode.set("auto"), heavy.update(was => !was)))
    return {
      view: view.get, mode: mode.get, heavy: heavy.get,
      /** How far the sky has turned. A picture gets it between two ticks. */
      phase: Node.between(Effect.map(sky.predicted(({ phase }) => phase), Option.getOrElse(() => 0)))
    }
  })
}) {}

export const stars = Array.from({ length: 2400 }, (_, i) => {
  const x = (i * 6343.9) % 3600, y = (i * 435.8 + 191 * Math.sin(i)) % 1200
  return { x, y, radius: (1 + i % 5) * .45, box: Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(6, 6)) }
})
export function survey(position: number) {
  const camera = Camera2D.make({ viewport: Viewport.make(800, 400), center: Vec2.make(position, 600) })
  return { position, camera, visible: stars.filter(star => Visibility.visible(camera, star.box)) }
}
