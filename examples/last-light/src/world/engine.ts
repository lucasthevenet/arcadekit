import { Gpu } from "@arcadekit/gpu"
import type { Course } from "../road/courses.ts"
import { ground as survey } from "../road/ground.ts"
import { place, smooth } from "../road/road.ts"
import { bake } from "./bake.ts"
import { blueNoise } from "./bluenoise.ts"
import { chase } from "./camera.ts"
import { cars } from "./cars.ts"
import { world, type World } from "./given.ts"
import { dust } from "./dust.ts"
import { grass } from "./grass.ts"
import { blocks, land } from "./land.ts"
import { loose } from "./loose.ts"
import { markers } from "./markers.ts"
import { projection, type Lens } from "./math.ts"
import { add, scale, type Vec } from "./mesh.ts"
import { film } from "./post.ts"
import { beside } from "./rider/beside.ts"
import type { SceneState } from "./scene.ts"
import { riders } from "./riders.ts"
import { roadside } from "./roadside.ts"
import { sea } from "./sea.ts"
import { lightOf } from "./sky.ts"
import { moving, standing } from "./solid.ts"
import { themes, type Site } from "./themes.ts"
import { verge } from "./verge.ts"
import { strung, wires } from "./wires.ts"

/** Metres from the middle of each sun map to its rim. */
const reach = { body: 3, near: 22, wide: 85 }
/** Seconds that the shutter is open. */
const shutter = 1 / 96

export interface Moment {
  readonly state: SceneState
  /** Seconds since the page opened. */
  readonly time: number
  /** How many times as wide as high the picture is. */
  readonly aspect: number
}

/**
 * Everything that draws one course: a picture of `@arcadekit/gpu`, and what it is shown with at each moment. `hidden`
 * leaves parts out while working on others.
 */
export async function engine(course: Course, progress: (share: number) => void, hidden: readonly string[] = []) {
  const { road, evening } = course
  const theme = themes[course.id]
  const ground = survey(course)
  const site: Site = { course, ground, verge: verge(course, theme.roadside) }
  const growth = theme.plants(site)
  const rocks = theme.rocks?.(site) ?? []
  const near = beside(site, growth, rocks)
  const people = await riders(site, near)
  progress(0.1)
  const { surfaces, sky } = await bake(evening, theme.paints)
  progress(0.3)

  const shown = (name: string) => !hidden.includes(name)
  const built = roadside(site)
  const things = standing([...(shown("plants") ? growth : []), ...(shown("roadside") ? built.crowds : [])])
  const hung = shown("roadside") ? strung(built.wires) : []
  const posts = markers(site)
  const props = loose(course)
  const water = shown("sea") && theme.sea ? sea(ground, theme.sea) : undefined
  const turf = shown("grass") && theme.grass ? grass(course, ground, theme.grass) : undefined
  const motors = cars(course)
  const traces = dust(course, theme.dust)
  const bodies = shown("riders") ? [people.thing] : []
  const lands = shown("land") ? land(course, theme) : []
  const picture = Gpu.picture({
    given: world,
    sees: {
      camera: [...bodies, ...motors.solid, ...things.camera, moving.camera, ...(turf?.camera ?? []), ...lands, ...(water ? [water.camera] : [])],
      clear: [wires, ...motors.clear, ...(shown("dust") ? traces.clear : [])],
      body: bodies,
      near: [...bodies, ...motors.solid, ...things.near, moving.shade, ...(turf ? [turf.shade] : []), ...lands],
      wide: [...bodies, ...motors.solid, ...things.wide, moving.shade, ...lands],
      still: [...things.still, ...lands]
    },
    show: film
  })

  const [l0, l1, l2, l3, l4, l5, l6, l7, l8] = Array.from({ length: 9 }, (_, i) => four(sky.light, i * 4))
  const still = {
    evening: lightOf(evening),
    light: { l0: l0!, l1: l1!, l2: l2!, l3: l3!, l4: l4!, l5: l5!, l6: l6!, l7: l7!, l8: l8! },
    dither: { four: new Uint32Array(blueNoise().buffer) },
    clouds: { texel: sky.clouds },
    surroundings: { texel: sky.surroundings },
    surfaces: surfaces.map(({ color, relief }, layer) => ({ at: [layer * 4, 0, 0] as const, reach: 1, color, relief })),
    still: { sun: evening.sun, ...bounds(course) },
    ...blocks(course, ground, theme, rocks),
    ...things.fixed,
    ...people.still,
    wires: hung,
    shore: water?.shore ?? { root: new Float32Array(1) },
    models: motors.models,
    ...(turf?.still ?? { meadow: { place: new Float32Array(4) }, meadow_line: { line: new Float32Array(4) } })
  } satisfies Partial<World>
  const camera = chase({ height: ground.height, near })

  let last: { readonly lens: Lens; readonly clip: Float32Array; readonly time: number; readonly ride: string } | undefined
  let count = 0
  let clock = 0

  function draw({ state, time, aspect }: Moment): World {
    const wait = last?.ride === state.ride && time >= last.time ? time - last.time : Infinity
    const cut = wait > 0.5
    // A picture that comes late must not hand cloth and smoke one huge step.
    const real = wait === Infinity ? 1 / 60 : Math.min(0.1, Math.max(1e-4, wait))
    const dt = real * state.pace
    clock += dt
    people.update(state, dt, cut)
    const { bars, center, fallen } = people.now()
    const lens = camera.follow(course, state, fallen.player, dt, cut, aspect)
    const clip = projection(lens)
    const player = place(road, state.player.s, state.player.u)
    const gust = 0.5 + 0.5 * Math.sin(clock * 0.61) * Math.sin(clock * 1.13 + 1)
    const way = (s: number): Vec => {
      const p = road.at(s)
      return [Math.sin(p.heading), -p.grade, -Math.cos(p.heading)]
    }
    const { rival } = state
    const [x, y, z] = center
    const here = ground.height(x, z)
    // What gives way so that one sees him lie there does so soon after the fall.
    const down = [x, Math.max(here + 0.04, y - 0.4), z, smooth(0, 0.3, state.player.fallen ?? 0)] as const
    const traffic = state.cars.slice(0, 4)
    // The maps sit a little ahead of the rider, where the camera looks. They move in steps, so that what stands still is
    // drawn into them once in a while only.
    const ahead = (metres: number, up: number, step: number): Vec => {
      const p = road.at(state.player.s + metres)
      return add([p.x, p.y, p.z], [0, up, 0]).map(n => Math.round(n / step) * step) as unknown as Vec
    }
    const sees = { eye: lens.eye, target: add(lens.eye, lens.forward), up: lens.up, near: 0.1, far: 30000 }
    const look = { ...sees, projection: { kind: "perspective", fov: 2 * Math.atan(lens.spread[1]) } } as const
    const given: World = {
      ...still,
      ...people.rows(lens.eye),
      ...things.rows(lens.eye),
      ...motors.rows(shown("cars") ? state.cars : [], dt, cut),
      ...traces.rows(state, fallen, clock, dt, cut),
      sea: water?.rows(lens.eye) ?? [],
      loose: moving.rows([
        ...(shown("markers") ? posts(bars, dt, cut, state.player.s) : []),
        ...(shown("loose") ? props(state, dt, cut) : [])
      ]),
      camera: look,
      clear: look,
      body: { sun: evening.sun, around: center, reach: reach.body },
      near: { sun: evening.sun, around: ahead(9, 2, 2), reach: reach.near },
      wide: { sun: evening.sun, around: ahead(52, 8, 8), reach: reach.wide },
      frame: {
        eye: lens.eye,
        clock,
        dt: cut ? -1 : dt,
        open: cut ? 0 : Math.min(4, (shutter * state.pace) / Math.max(dt, 1e-4)),
        count: count % 64,
        spread: lens.spread,
        right: lens.right,
        up: lens.up,
        was: cut ? clip : last!.clip,
        wind: [...evening.wind, gust],
        player: [...player, state.player.v],
        player_way: [...way(state.player.s), state.player.slide * state.player.side],
        rival: rival ? [...place(road, rival.s, rival.u), rival.v] : [0, -1e4, 0, 0],
        rival_way: rival ? [...way(rival.s), rival.slide * rival.side] : [0, 0, 0, 0],
        down,
        down_land: ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([dx, dz]) => ground.height(x + dx, z + dz) - here) as unknown as Four,
        meadow: turf?.stretch(state.player.s) ?? [0, 0]
      },
      bars: { from: halves(bars, 0), to: halves(bars, 4) },
      lain: turf?.pressed(bars, [fallen.player, fallen.rival]) ?? nowhere,
      traffic: {
        at: Float32Array.from(traffic.flatMap(car => [...place(road, car.s, car.u), 1])),
        way: Float32Array.from(traffic.flatMap(car => [...scale(way(car.s), car.direction), car.v]))
      }
    }
    last = { lens, clip, time, ride: state.ride }
    count++
    return given
  }
  progress(0.9)
  return { picture, draw, course, fallen: () => people.now().fallen }
}
export type Engine = Awaited<ReturnType<typeof engine>>

/** Where nobody lies. */
const nowhere = { head: new Float32Array(4), hips: new Float32Array(4), feet: new Float32Array(4) }
type Four = readonly [number, number, number, number]
const four = (all: Float32Array, at: number): Four => [all[at]!, all[at + 1]!, all[at + 2]!, all[at + 3]!]
/** Four of every eight numbers of the bars, from the one at `first` on. */
const halves = (bars: Float32Array, first: number) =>
  Float32Array.from({ length: bars.length / 2 }, (_, i) => bars[Math.floor(i / 4) * 8 + first + (i % 4)]!)

/** A place and a reach that hold the road and enough land around it to throw shade on it. */
function bounds({ road }: Course) {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let s = 0; s < road.length; s += 5) {
    const p = road.at(s)
    ;[p.x, p.y, p.z].forEach((n, i) => {
      low[i] = Math.min(low[i]!, n)
      high[i] = Math.max(high[i]!, n)
    })
  }
  return {
    around: low.map((n, i) => (n + high[i]!) / 2) as unknown as Vec,
    reach: Math.hypot(high[0]! - low[0]!, high[2]! - low[2]!) / 2 + 120
  }
}
