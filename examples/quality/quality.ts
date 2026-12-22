import { Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Visibility } from "arcadekit/quality"

export const Survey = Scene.simulation({
  name: "StarCensus", model: Schema.Struct({ phase: Schema.Finite }),
  // The display reads the sky through this, because it is a scene of this machine and not part of the simulation.
  shares: ({ model }) => model.phase
})
export const SurveyLogic = Survey.logic({
  init: () => ({ phase: 0 }),
  step: $ => $.evolve({ phase: p => p + $.dt })
})

export class Pan extends Message.make("Pan", { input: { position: Schema.Int } }) {}
export class Mode extends Message.make("Mode", { input: { mode: Schema.String } }) {}
export class Load extends Message.make("Load") {}

/**
 * The display: what the viewer panned to, which resolution they chose, and whether the sky draws every star. These
 * belong to this machine, not to the simulation, so they live in a local scene that owns the session.
 */
const settings = Schema.Struct({ position: Schema.Int, mode: Schema.String, heavy: Schema.Boolean })
export type Settings = typeof settings.Type
export const Display = Scene.local({ name: "Display", model: settings, messages: [Pan, Mode, Load] })

export const DisplayLogic = Display.logic({
  uses: [Scene.optional(Survey)],
  children: () => ({ sky: Session.local(SurveyLogic) }),
  init: () => ({ position: 640, mode: "auto", heavy: false }),
  update: {
    Pan: ($, { position }) => $.evolve({ position }),
    Mode: ($, { mode }) => $.evolve({ mode }),
    // Drawing every star is a real cost, which is what the adaptive resolution answers to.
    Load: $ => $.evolve({ mode: "auto", heavy: h => !h })
  }
})

export const stars = Array.from({ length: 2400 }, (_, i) => {
  const x = (i * 6343.9) % 3600, y = (i * 435.8 + 191 * Math.sin(i)) % 1200
  return { x, y, radius: (1 + i % 5) * .45, box: Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(6, 6)) }
})
export function survey(x: number) {
  const camera = Camera2D.make({ viewport: Viewport.make(800, 400), center: Vec2.make(x, 600) })
  return { camera, visible: stars.filter(star => Visibility.visible(camera, star.box)) }
}
