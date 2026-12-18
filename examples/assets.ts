import { Effect, Schema } from "effect"
import { Action, Simulation, Scene, Tick } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

const Course = Schema.Struct({
  name: Schema.String, start: Schema.Int, finish: Schema.Int, speed: Schema.Int
})

// Inline sources keep the example runnable offline. A deployed game can use HTTPS URLs.
const track = JSON.stringify({ name: "Coral Loop", start: 12, speed: 2, finish: 420 })
const car = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAABRUlEQVR4AaySu0oDQRSGz45E3CZFCFhoYUAsbBTMM9iK4DN4bX2HNLZqqYWNoIWtz7AWNilEiIUWQrAIwgopRr7AWWYmAxPILnx7bv+cf9ldI861tLJjYzgSL41p6bkiz4BBZ7MrCnUK1RJjWoMjxIZ19Mxod22yxxZHtnzqSr8nFdTALAYz1b+uDid7wlv1isaXQ4mR7xXS6rWmoA96hsU8bPn+ILYcWGqoDChicOi7+SYKmp+7Q2EReYqkQWpBOB+fngto3zNonLUlRIVuPPldEKAX6rVmBp4BjbrxDPSDuTFl6GrdXM95BtqcJzauLgR0R9Kg+fwhy6ONCg7eH1/L7fY+aZKkQfib6u9KH1wHHiZfP5As72TaNzQpFm8eM/Ktz7Yo1MAsBjPVEtkTYv6+XjIIB3XVU69o0C9EmcVEtcSY/h8AAP//tl5GhAAAAAZJREFUAwBL8dkdfY2/OgAAAABJRU5ErkJggg=="

export const Art = Asset.bundle("coral", {
  course: Asset.json("data:application/json," + encodeURIComponent(track), Course, {
    sha256: "2547936b595c2d174174e2930d33eefebaf2a13aa48b196448824dca6115b9fd"
  }),
  car: Asset.texture(car)
})

export const manifest = Manifest.version("1", Art)

export class Restart extends Action.make("Restart") {}
export const Sprint = Scene.define({
  name: "Sprint", actions: [Restart], clock: Tick.fixed(60),
  prepared: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
}).logic({
  init: $ => ({ x: $.prepared.course.start }),
  update: { Restart: $ => $.set({ x: $.prepared.course.start }) },
  step: $ => {
    const { speed, finish } = $.prepared.course
    return $.evolve({ x: x => Math.min(finish, x + speed) })
  }
})

export const Circuit = Simulation.fromScene(Sprint, Scene.prepare(Sprint, Effect.gen(function*() {
  const course = yield* Asset.acquire(Art.course)
  return { course }
})))
