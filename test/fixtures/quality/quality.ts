import { Effect, Schema } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Visibility } from "arcadekit/quality"

/** The sky, which turns by itself. */
export class Survey extends Node.Service<Survey>()("StarCensus", {
  make: Effect.fnUntraced(function*() {
    const phase = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Node.delta, dt => phase.update(at => at + dt)))
    return { phase: phase.get }
  })
}) {}
/** The display reads the sky through what it shows, because the display is on this machine and not in the simulation. */
export const SurveyGame = Node.simulation(Survey, {
  shows: { model: Schema.Struct({ phase: Schema.Finite }), read: sky => Effect.map(sky.phase, phase => ({ phase })) }
})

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
    const position = yield* Node.state(640)
    const mode = yield* Node.state("auto")
    const heavy = yield* Node.state(false)
    yield* Node.connect(Node.pressed(Controls.Pan), ({ data }) => position.set(data.position))
    yield* Node.connect(Node.pressed(Controls.Mode), ({ data }) => mode.set(data.mode))
    // Drawing every star is a real cost, which is what the adaptive resolution answers to.
    yield* Node.connect(Node.pressed(Controls.Load), () => Effect.andThen(mode.set("auto"), heavy.update(was => !was)))
    return { sky, position: position.get, mode: mode.get, heavy: heavy.get }
  })
}) {}

export const stars = Array.from({ length: 2400 }, (_, i) => {
  const x = (i * 6343.9) % 3600, y = (i * 435.8 + 191 * Math.sin(i)) % 1200
  return { x, y, radius: (1 + i % 5) * .45, box: Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(6, 6)) }
})
export function survey(x: number) {
  const camera = Camera2D.make({ viewport: Viewport.make(800, 400), center: Vec2.make(x, 600) })
  return { camera, visible: stars.filter(star => Visibility.visible(camera, star.box)) }
}
