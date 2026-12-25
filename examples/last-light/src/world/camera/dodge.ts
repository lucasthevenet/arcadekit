import { clamp, mix, smooth } from "../../road/road.ts"
import { boards, worksAt } from "../loose/works.ts"
import { ease } from "../math.ts"
import type { SceneState } from "../scene.ts"

/** Something on the road that a camera must not pass through. `half` and `long` hold the room the lens needs too. */
interface Thing {
  readonly key: string
  readonly s: number
  readonly u: number
  /** Metres per second along the road, negative when it comes the other way. */
  readonly v: number
  readonly half: number
  readonly long: number
}

/** The camera stays over the asphalt: posts, signs, rails and trunks all stand further out. */
const rim = 3.9
/** Metres per second across the road, out of the way and back again. */
const glide = { away: 3.8, back: 1.5 }
/** The room of a car with its mirrors, and of a rider with his arms out. */
const car = { half: 1.35, long: 2.8 }
const person = { half: 0.8, long: 0.5 }

function thingsOf({ cars, props, rival }: SceneState): readonly Thing[] {
  return [
    ...cars.map(({ id, s, u, v, direction }) => ({ key: `car ${id}`, s, u, v: v * direction, ...car })),
    // The camera looks over everything but the largest stones.
    ...props.flatMap(({ kind, id, s, u, y, size }) =>
      kind === "stone" && y + size * 0.9 > 0.7
        ? [{ key: `stone ${id}`, s, u, v: 0, half: size + 0.35, long: size + 0.3 }]
        : []
    ),
    ...(rival ? [{ key: "rival", s: rival.s, u: rival.u, v: rival.v, ...person }] : [])
  ]
}

/** The boards at the roadworks, which stand up to the edge of the asphalt. */
function boardsOf({ props }: SceneState): readonly Thing[] {
  const first = worksAt(props)
  if (first === undefined) return []
  return Object.entries(boards).map(([key, { s, u, half }]) => ({
    key, s: first + s, u, v: 0, half: half + 0.3, long: 0.5
  }))
}

/** Keeps a camera that follows a rider out of whatever he passes. It moves over early, and comes back slowly. */
export function dodge() {
  let goal = 0
  let shift = 0
  let ride: string | undefined
  let still: readonly Thing[] = []
  /** The side on which each thing is being passed, so that nobody changes his mind half way. */
  const sides = new Map<string, number>()

  /** The place across the road for a camera at `s` that would like to be at `u`. */
  return (state: SceneState, s: number, u: number, dt: number, cut: boolean) => {
    const { player } = state
    if (cut) sides.clear()
    // The first cone may be knocked over later, but the boards stay.
    if (state.ride !== ride) still = boardsOf(state)
    ride = state.ride
    let [low, high] = [-rim, rim]
    for (const thing of [...thingsOf(state), ...still]) {
      // From the lens to the rider's back nothing may be in the way.
      const ahead = thing.s - thing.long - (player.s - 0.6)
      const behind = s - (thing.s + thing.long)
      const gap = Math.max(0, ahead, behind)
      const closing = (player.v - thing.v) * (ahead > 0 ? 1 : -1)
      const soon = closing > 0.5 ? gap / closing : Infinity
      const near = Math.max(1 - smooth(0.2, 1.2, soon), 1 - smooth(0.2, 1.4, gap))
      if (near <= 0) {
        sides.delete(thing.key)
        continue
      }
      // Go where the rider went, or the thing comes between the two. Beside it there is no more choice.
      const beside = player.u - thing.u
      const free = s < thing.s - thing.long && Math.abs(beside) > 0.6
      const known = free ? undefined : sides.get(thing.key)
      const side = known ?? ((Math.abs(beside) > 0.6 ? beside : u - thing.u) < 0 ? -1 : 1)
      sides.set(thing.key, side)
      const edge = thing.u + side * thing.half
      if (side > 0 && u < edge) low = Math.max(low, mix(u, edge, near))
      if (side < 0 && u > edge) high = Math.min(high, mix(u, edge, near))
    }
    // Two riders who change places would throw the camera from one side to the other, so it may only glide.
    const wish = (low > high ? (low + high) / 2 : clamp(u, low, high)) - u
    const most = (Math.abs(wish) > Math.abs(goal) || wish * goal < 0 ? glide.away : glide.back) * dt
    goal = cut ? wish : clamp(wish, goal - most, goal + most)
    shift = cut ? goal : ease(shift, goal, 12, dt)
    return u + shift
  }
}
