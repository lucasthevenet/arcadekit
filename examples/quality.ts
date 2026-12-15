import { Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Visibility } from "arcadekit/quality"

export const Survey = Scene.define({
  name: "StarCensus", clock: Tick.fixed(30), model: Schema.Struct({ phase: Schema.Finite })
}).logic({
  init: () => ({ phase: 0 }),
  step: $ => $.evolve({ phase: p => p + $.dt })
})

export const stars = Array.from({ length: 2400 }, (_, i) => {
  const x = (i * 6343.9) % 3600, y = (i * 435.8 + 191 * Math.sin(i)) % 1200
  return { x, y, radius: (1 + i % 5) * .45, box: Bounds2.fromCenter(Vec2.make(x, y), Vec2.make(6, 6)) }
})
export function survey(x: number) {
  const camera = Camera2D.make({ viewport: Viewport.make(800, 400), center: Vec2.make(x, 600) })
  return { camera, visible: stars.filter(star => Visibility.visible(camera, star.box)) }
}
