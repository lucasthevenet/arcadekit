/**
 * The race as a picture. One view reads the world of the simulation and hands each part of it to the module that
 * draws it: the road, the city, the craft, their trails and the camera.
 */
import { Quaternion, Vector3 } from "three"
import { Three } from "@arcadekit/three"
import type { Query } from "arcadekit/ecs"
import { Scalar, Vec3 } from "arcadekit/math"
import { Quality } from "arcadekit/quality"
import { Crafts } from "../../race/craft.ts"
import { handling, ticksPerSecond } from "../../race/handling.ts"
import { player, RaceLogic } from "../../race/race.ts"
import { type CourseId, frameAt, lift, type Track, trackOf } from "../../track/index.ts"
import { chase, facing, film, type Pose } from "./camera.ts"
import { city } from "./city.ts"
import { craft, ignite } from "./craft.ts"
import { focus, lens } from "./lens.ts"
import { illuminate } from "./light.ts"
import { palettes } from "./palette.ts"
import { particles, scraping, stir } from "./particles.ts"
import { overRoad, road } from "./road.ts"
import { sky } from "./sky.ts"
import { tips, trails } from "./trails.ts"

/** Everything drawn for one course alone. It takes a moment to build, so each course is built once. */
function scenery(id: CourseId) {
  const track = trackOf(id)
  return { track, palette: palettes[id], road: road(track), city: city(track), trails: trails() }
}
type Scenery = ReturnType<typeof scenery>
const built = new Map<CourseId, Scenery>()
const sceneryOf = (id: CourseId) => built.get(id) ?? built.set(id, scenery(id)).get(id)!

/**
 * Give up a little sharpness when frames take too long, and take it back once they take under three quarters of the
 * budget. A 60 Hz display never shows one in less than 16.7 ms, so the budget has to be well above that.
 */
const quality = Quality.adaptive({ scales: [0.5, 0.6, 0.7, 0.85, 1], budgetMs: 23, window: 40 })
let drawn = 0

/** The stage is 1920 by 1080 on paper and covers the window. A smaller window gets no more pixels than it can show. */
const needed = () =>
  Scalar.clamp(Math.max(window.innerWidth / 1920, window.innerHeight / 1080) * window.devicePixelRatio, 0.35, 1)

/** 0 for a player who asked their system for less motion, and 1 for everybody else. A test has no system to ask. */
const liveliness = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 1

/** One device for the whole game. Whoever gives it a canvas can draw the stage on it. */
export const renderer = Three.configure({
  graph: lens,
  resolution: () => quality.resolution() * needed(),
  beforeRender() {
    const now = performance.now()
    if (drawn > 0) quality.sample(now - drawn)
    drawn = now
  }
})

/** A craft floats a metre off the road and never quite holds still. */
const hover = (index: number, seconds: number) => 1.05 + Math.sin(seconds * 2.6 + index * 1.9) * 0.07

/** Lean into the slide, point along it and squat under power. */
function attitude({ speed, slide, heat }: Pose) {
  const lean = Scalar.clamp(slide / handling.strafe, -1.5, 1.5)
  return new Quaternion()
    .setFromAxisAngle(new Vector3(0, 1, 0), -slide / (speed + 30) * 0.9)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -lean * 0.5))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), heat * 0.035))
}

/** Where one craft is between the last two ticks, and how it hangs in the air there. */
function flown(track: Track, { before, place, motion, reactor, hull }: Query.Row<typeof Crafts>, index: number, alpha: number, seconds: number) {
  const pose: Pose = {
    distance: Scalar.lerp(before.distance, place.distance, alpha),
    offset: Scalar.lerp(before.offset, place.offset, alpha),
    speed: motion.speed, slide: motion.slide, heat: reactor.heat, scrape: hull.scrape
  }
  const frame = frameAt(track, pose.distance)
  return {
    pose, frame,
    at: lift(frame, pose.offset, hover(index, seconds)),
    turn: facing(frame.forward, frame.up).multiply(attitude(pose))
  }
}
type Flown = ReturnType<typeof flown>

/** Where the wing tips of a craft are in the world. */
const wingTips = ({ at, turn }: Flown) => tips.map(x => {
  const tip = new Vector3(x, -0.05, 3.2).applyQuaternion(turn)
  return Vec3.make(at.x + tip.x, at.y + tip.y, at.z + tip.z)
})

/**
 * Hand the shaders their numbers for this frame.
 *
 * A mesh has no props for the inputs of a hand-written material, so the stage sets them all in this one function.
 * Drawing a moment twice sets the same numbers twice.
 */
function expose({ track, palette, trails }: Scenery, field: readonly Flown[], { tick, seconds, burn, velocity }: {
  readonly tick: number
  readonly seconds: number
  /** How hard the craft in front of the camera burns, and how the camera flies. */
  readonly burn: number
  readonly velocity: Vec3.Vec3
}) {
  illuminate(palette, seconds)
  focus(palette, burn, liveliness())
  stir(velocity)
  field.forEach(({ pose, frame, at }, index) => {
    const side = Math.sign(pose.scrape)
    ignite(index, pose.heat)
    overRoad(index, Scalar.wrap(pose.distance, 0, track.length), pose.offset, pose.heat)
    scraping(index, Math.abs(pose.scrape), Vec3.add(at, Vec3.scale(frame.right, side * 2.4)),
      Vec3.scale(frame.forward, pose.speed), Vec3.scale(frame.right, -side))
  })
  trails.note(tick, field.map(craft => ({ tips: wingTips(craft), heat: craft.pose.heat })))
}

export const Stage = renderer.scene(RaceLogic).make({
  view(h) {
    const scenery = sceneryOf(h.props.course)
    const { track } = scenery
    const seconds = (h.tick - 1 + h.alpha) / ticksPerSecond
    const rows = h.world.rows(Crafts)
    const field = rows.map((row, index) => flown(track, row, index, h.alpha, seconds))

    const { pose, frame } = field[player]!
    // Nobody is at the controls on the title and after the flag, so the race is filmed instead.
    const filmed = h.props.demo || rows[player]!.log.finish > 0
    expose(scenery, field, {
      tick: h.tick, seconds, burn: filmed ? 0 : pose.heat, velocity: Vec3.scale(frame.forward, filmed ? 8 : pose.speed)
    })
    return [
      h.camera("eye", filmed ? film(track, pose, seconds) : chase(track, pose, seconds, liveliness())),
      ...scenery.road(h),
      ...scenery.city(h),
      ...field.map(({ at, turn, pose }, index) => craft(h, index, {
        position: Vec3.toTuple(at), quaternion: [turn.x, turn.y, turn.z, turn.w]
      }, { burn: pose.heat, push: pose.speed / handling.cruise })),
      sky(h),
      ...particles(h),
      scenery.trails.draw(h)
    ]
  }
})
