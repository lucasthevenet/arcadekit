import { reasonOf } from "../../game/game.ts"
import type { Rider, RideState } from "../../ride/contract.ts"
import type { Falling, Placed } from "../../world/riders.ts"
import { lands } from "./falls.ts"
import type { Fall, RideSound } from "./levels.ts"

/** How a rider falls. Without a body in the picture yet, he comes down when most do. */
function falling({ v, vu, fallen }: Rider, body: Falling | null): Fall | null {
  if (!fallen) return null
  const seconds = fallen.ticks / 60
  const reason = reasonOf(fallen)
  return {
    seconds,
    down: body ? (body.down ?? -1) : seconds - lands(reason),
    reason,
    speed: fallen.met?.speed ?? v,
    // The side of a car throws him away from it.
    side: fallen.met?.face === "side" ? -Math.sign(vu) : 0
  }
}

/** What the player hears of a ride: himself, and the others from where he is. `bodies` are those that have fallen. */
export function listen({ player, rival, cars, pace }: RideState, bodies: Placed["fallen"]): RideSound {
  const from = ({ s, u, v }: { readonly s: number; readonly u: number; readonly v: number }) =>
    ({ gap: s - player.s, side: u - player.u, v })
  const { s, u, tuck, slide, strain } = player
  const fallen = falling(player, bodies.player)
  return {
    s, u, tuck, slide, strain, pace, fallen,
    v: fallen && bodies.player ? Math.hypot(bodies.player.speed[0], bodies.player.speed[2]) : player.v,
    rival: { ...from(rival), slide: rival.slide, fallen: falling(rival, bodies.rival) },
    cars: cars.map(car => ({ ...from(car), id: car.id, direction: car.direction, brake: car.brake }))
  }
}
