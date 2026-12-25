import { courses, type CourseId } from "../src/road/courses.ts"
import { engine } from "../src/world/engine.ts"
import { connect } from "../src/world/gpu.ts"
import type { CarState, PropState, RiderState, SceneState } from "../src/world/scene.ts"

// Draws one moment of a ride without its rules. `shot.mjs` drives it and lists the options.
const options = new URLSearchParams(location.search)
const number = (name: string, otherwise: number) => Number(options.get(name) ?? otherwise)
const list = <T>(name: string): readonly T[] => JSON.parse(options.get(name) ?? "[]") as T[]

const canvas = document.querySelector("canvas")!
const course = courses[(options.get("course") ?? "coast") as CourseId]
const kit = await connect()
const errors: string[] = []
kit.device.addEventListener("uncapturederror", event => errors.push((event as GPUUncapturedErrorEvent).error.message))
const format = navigator.gpu.getPreferredCanvasFormat()
const context = canvas.getContext("webgpu")!
context.configure({ device: kit.device, format, alphaMode: "opaque" })
canvas.width = innerWidth * devicePixelRatio
canvas.height = innerHeight * devicePixelRatio
const world = await engine(kit, course, format, share => { document.title = String(share) }, (options.get("hide") ?? "").split(","))

const end = number("s", 100)
const v = number("v", 22)
const fps = number("fps", 60)

function rider(prefix: string, s: number, time: number): RiderState {
  const get = (name: string, otherwise: number) => number(prefix + name, otherwise)
  const speed = get("v", v)
  const fallen = options.has(prefix + "fallen") ? get("fallen", 0) + time : null
  return {
    s: s + speed * (fallen === null ? time : 0),
    u: get("u", 1.88) + get("vu", 0) * time,
    v: speed,
    vu: get("vu", 0),
    steer: get("steer", 0),
    tuck: get("tuck", 1),
    slide: get("slide", 0),
    side: get("side", 1),
    carve: get("carve", speed * speed * course.road.curvature(s + speed * time)),
    strain: get("strain", 0),
    sway: get("sway", 0),
    fallen: fallen !== null && fallen >= 0 ? fallen : null,
    cause: fallen !== null && fallen >= 0 ? "edge" : null,
    finished: null
  }
}

/** The moment `time` seconds after the one asked for. */
function moment(time: number): SceneState {
  return {
    course,
    ride: "bench",
    player: rider("", end, time),
    rival: options.has("gap") ? rider("rival.", end + number("gap", 10), time) : null,
    cars: list<CarState>("cars").map(car => ({ ...car, s: car.s + car.v * car.direction * time })),
    props: list<PropState>("props"),
    pace: 1
  }
}

const draw = (time: number) =>
  world.draw(context, moment(time), 100 + time, canvas.width, canvas.height, number("share", 1))
const warm = number("warm", 24)
for (let i = -warm; i <= 0; i++) {
  draw(i / fps)
  await kit.device.queue.onSubmittedWorkDone()
}
Object.assign(window, {
  bench: {
    errors,
    /** Draw one more picture, `time` seconds after the first one shown. */
    draw: async (time: number) => {
      draw(time)
      await kit.device.queue.onSubmittedWorkDone()
    }
  }
})
