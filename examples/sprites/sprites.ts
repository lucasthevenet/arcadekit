import { Schema } from "effect"
import { Input, Message, Scene } from "arcadekit"
import type { Level } from "arcadekit/level"
import { Animation } from "arcadekit/animation"
import { Vec2 } from "arcadekit/math"

export const sheet = Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 })
export const rails: Level.Grid = {
  layer: "Rails", origin: Vec2.zero, width: 160, height: 10, cellWidth: 16, cellHeight: 16,
  data: Array.from({ length: 1600 }, (_, i) => [4, 8].includes(Math.floor(i / 160)) ? 1 : 0)
}
export const stars = Array.from({ length: 20 }, (_, i) => ({
  x: 148 + i * 110, y: [1, 2, 4].includes(i % 5) ? 48 : 112
}))
export const start = () => ({ distance: 0, y: 112, score: 0 })
export function advance(run: ReturnType<typeof start>) {
  const star = stars.find(s => s.x === run.distance + 48)
  if (star?.y === run.y) run.score++
  run.distance++
  return run.distance >= rails.width * 16 - 320
}

const ride = Schema.Struct({
  run: Schema.Struct({ distance: Schema.Int, y: Schema.Int, score: Schema.Int }),
  status: Schema.Literals(["Waiting", "Riding", "Paused", "Arrived"])
})

/** Tap the sky, or press up or down, to change rails. */
export const Pad = Input.actions("cart", {
  hop: Input.button([Input.key("ArrowUp"), Input.key("ArrowDown"), Input.press({ surface: true })])
})
export class Hop extends Message.make("Hop") {}
export class Play extends Message.make("Play") {}

export const Cart = Scene.local({ name: "CloudCart", model: ride, messages: [Hop, Play], input: Pad })

const hop = (m: typeof ride.Type) => m.status === "Arrived" ? m : { ...m, run: { ...m.run, y: 160 - m.run.y } }

export const CartLogic = Cart.logic({
  init: () => ({ run: start(), status: "Waiting" }),
  update: {
    Hop: $ => $.set(hop($.model)),
    Play($) {
      if ($.model.status === "Arrived") return $.set({ run: start(), status: "Riding" })
      return $.evolve({ status: was => was === "Riding" ? "Paused" : "Riding" })
    }
  },
  press: { hop: $ => $.set(hop($.model)) },
  step($) {
    if ($.model.status !== "Riding") return $
    const run = { ...$.model.run }
    return $.set({ status: advance(run) ? "Arrived" : "Riding", run })
  }
})
