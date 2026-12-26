import { expect, it } from "@effect/vitest"
import { Gpu } from "@arcadekit/gpu"
import { Input, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { type Context, Effect, Stream } from "effect"
import { fade } from "../src/game/game.ts"
import { Menu } from "../src/game/menu.ts"
import { Platform } from "../src/game/platform.ts"
import { patience } from "../src/game/roads.ts"
import { Run } from "../src/game/run.ts"
import { Skater } from "../src/ride/controls.ts"
import { sceneOf } from "../src/ride/moment.ts"
import { courses, type Course } from "../src/road/courses.ts"
import { Page } from "../src/web/page.ts"
import type { Moment } from "../src/world/engine.ts"
import { world } from "../src/world/given.ts"
import { lens } from "../src/world/math.ts"
import type { Stage } from "../src/world/world.ts"

const view = Browser.surface(Page, { size: "fill" })
type Shape = ReturnType<Context.Service.Shape<typeof Gpu.Gpu3D>["stage"]["place"]>
interface Part {
  readonly pose: Node3D.Pose
  readonly shape: Exclude<Shape, { _tag: "Placed" }>
}
function parts(shapes: readonly Shape[], pose = Node3D.space.identity): readonly Part[] {
  return shapes.flatMap(shape => shape._tag === "Placed"
    ? parts(shape.nodes, Node3D.compose(pose, shape.pose))
    : [{ pose, shape }])
}

// Use the real page, sessions and GPU drawing nodes. Stand in for the assets and the cloth and terrain calculations.
const open = Effect.gen(function* () {
  const frames: Moment[] = []
  const stage = (course: Course) => Effect.succeed({
    loaded: {},
    engine: {
      course, fixed: {}, bounds: { around: [0, 0, 0], reach: 900 },
      water: course === courses.coast ? () => [16, 0, 32] : undefined,
      step(moment: Moment) {
        frames.push(moment)
        const { state, aspect } = moment
        return {
          state, data: {}, dt: 1 / 60, cut: frames.at(-2)?.state.ride !== state.ride,
          lens: lens([1, 2, 3], [2, 2, -1], 1, aspect, 0.2),
          center: [2, 3, 4],
          riders: [state.player, state.rival].map(r => r && { at: [r.s, 0, r.u], shape: {} })
        }
      }
    }
  } as unknown as Stage)
  const story = yield* Story.run(view, { actions: [Menu, Skater], props: { world: { stage } } }).pipe(
    Effect.provide(Gpu.layer),
    Effect.provideService(Platform, {
      road: "coast", records: {}, load: () => Stream.empty, away: Stream.empty, body: Stream.empty,
      save: () => Effect.void, play: () => Effect.void, mute: () => Effect.void, rest: () => Effect.void
    })
  )
  const ride = Effect.map(story.look(Run, run => run.ride), ride => ride!)
  const pass = (ticks: number) => Effect.replicateEffect(Effect.andThen(story.tick(), Effect.yieldNow), ticks, { discard: true })
  expect(story.paint(view, { size: [640, 360] })).toEqual([])
  yield* pass(fade + 4)
  const draw = Effect.fnUntraced(function* (alpha = 1) {
    const before = frames.length
    yield* story.display(1 / 60)
    const drawn = parts(story.paint(view, { alpha, size: [960, 480] }) as readonly Shape[])
    expect(frames.length).toBe(before + 1)
    const rows = (list: unknown) => drawn.filter(({ shape }) => shape._tag === "Row" && Object.is(shape.list, list))
    const looks = drawn.filter(({ shape }) => shape._tag === "Look")
    const shows = drawn.flatMap(({ shape }) => shape._tag === "Show" ? [shape] : [])
    expect(shows).toHaveLength(1)
    return { rows, looks, show: shows[0]!, ...frames.at(-1)! }
  })
  return { story, ride, draw, pass, frames }
})

it.effect("the camera, shadow maps, riders and traffic draw from one interpolated moment", () =>
  Effect.gen(function* () {
    const { draw, story, ride } = yield* open
    const before = yield* ride
    yield* story.tick()
    const now = yield* ride
    const { rows, looks, show, state, aspect } = yield* draw(0.25)
    expect(aspect).toBe(2)
    expect(state).toEqual({ ...sceneOf(now, courses.coast, before, 0.25), ride: state.ride })
    for (const name of ["camera", "clear", "body", "near", "wide", "still", "sea", "riders", "cars", "glass", "lamps"]) {
      expect(show.data[name]).toBe(Gpu.fromNodes)
    }
    expect(looks).toHaveLength(6)
    expect(looks[0]!.pose).toMatchObject({ x: 1, y: 2, z: 3 })
    expect(looks[1]!.pose).toEqual(looks[0]!.pose)
    expect(looks[2]!.pose).toMatchObject({ x: 2, y: 3, z: 4 })
    expect(rows(world.sea)[0]!.pose).toMatchObject({ x: 16, y: 0, z: 32 })
    expect(rows(world.riders).map(({ pose }) => pose.x)).toEqual([state.player.s, state.rival!.s])

    // In the demo the first car enters the road, passes the riders, then disappears behind them.
    let seen = false
    for (let i = 0; i < 40; i++) {
      yield* story.tick(40)
      const { cars } = yield* ride
      const { rows, state } = yield* draw()
      expect(state.cars.map(car => car.id)).toEqual(cars.map(car => car.id))
      expect(rows(world.cars)).toHaveLength(5 * cars.length)
      expect(rows(world.glass)).toHaveLength(cars.length)
      if (cars.some(car => car.id === 0)) {
        seen = true
        expect(rows(world.lamps).length).toBeGreaterThan(0)
        const [body, wheel] = rows(world.cars)
        expect(Vec3.distance(body!.pose, rows(world.glass)[0]!.pose)).toBe(0)
        expect(wheel!.pose).toEqual(body!.pose)
      } else if (seen) return
    }
    throw new Error("The first driver never entered and left the picture")
  })
)

it.effect("a second paint without a display tick uses its own size and interpolation", () =>
  Effect.gen(function* () {
    const { draw, story, frames, ride } = yield* open
    const before = yield* ride
    yield* story.tick()
    const now = yield* ride
    yield* draw()
    story.paint(view, { size: [600, 800], alpha: 0.5 })
    expect(frames).toHaveLength(2)
    expect(frames[1]!.aspect).toBe(0.75)
    expect(frames[1]!.state.player.s).toBeCloseTo((before.player.s + now.player.s) / 2, 9)
  })
)

it.effect("a fresh run replaces its riders and keeps the picture until the course changes", () =>
  Effect.gen(function* () {
    const { draw, story, pass } = yield* open
    const demo = yield* draw()
    yield* story.tap(0, Input.key("Enter"))
    yield* pass(fade)
    const started = yield* draw()
    yield* story.tap(0, Input.key("KeyR"))
    yield* pass(fade)
    const again = yield* draw()
    expect(started.show.key).toBe(demo.show.key)
    expect(again.show.key).toBe(demo.show.key)
    expect(new Set([demo.state.ride, started.state.ride, again.state.ride]).size).toBe(3)
    expect(again.rows(world.riders)).toHaveLength(2)
    yield* story.press(0, Menu.Leave)
    yield* pass(fade)
    yield* story.tap(0, Input.key("ArrowRight"))
    yield* pass(patience + fade + 5)
    const next = yield* draw()
    expect(next.show.key).not.toBe(again.show.key)
    expect(next.state.course).toBe(courses.canyon)
    expect(next.rows(world.sea)).toHaveLength(0)
    expect(next.rows(world.riders)).toHaveLength(2)
  })
)
