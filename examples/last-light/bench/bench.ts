import { Effect, Exit, Scope } from "effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { courses, type CourseId } from "../src/road/courses.ts"
import { engine, type Engine } from "../src/world/engine.ts"
import type { Stand } from "../src/world/camera.ts"
import { carView } from "../src/world/cars.ts"
import { show as picture } from "../src/world/picture.ts"
import { riderView } from "../src/world/riders.ts"
import type { CarState, PropState, RiderState, SceneState } from "../src/world/scene.ts"
import { stopwatch } from "./stopwatch.ts"

// Draws one moment of a ride without its rules. `shot.mjs` and `time.mjs` drive it, and `shot.mjs` lists the options.
let options = new URLSearchParams(location.search)
const number = (name: string, otherwise: number) => Number(options.get(name) ?? otherwise)
const list = <T>(name: string): readonly T[] => JSON.parse(options.get(name) ?? "[]") as T[]

const read = options.has("time") ? stopwatch() : undefined
const errors: string[] = []
const renderer = Gpu.configure({ pixelRatio: devicePixelRatio, onError: error => void errors.push(error.message) })
const main = document.querySelector("main")!

/** The engine for the course that the options name. It is built anew when they name another, or hide other parts. */
let world: Engine
let built: string | undefined
let elapsed = 0
let present: (time: number) => void
let scope: Scope.Closeable | undefined
async function build() {
  const [id, hide] = [(options.get("course") ?? "coast") as CourseId, options.get("hide") ?? ""]
  if (built === `${id} ${hide}`) return
  world = await engine(courses[id], share => { document.title = String(share) }, hide.split(","))
  const old = scope
  const next = Effect.runSync(Scope.make())
  await Effect.runPromise(
    Effect.gen(function* () {
      const loaded = yield* renderer.load(world.picture)
      // The same drawing nodes as the game, with a scripted moment in place of the ride session.
      class Picture extends Node.Service<Picture>()("Picture", {
        make: Effect.fnUntraced(function* () {
          const frame = yield* picture({ engine: world, loaded }, Effect.sync(() => moment(elapsed)), () => clock + elapsed)
          const figures = Effect.map(frame, f => f.riders)
          yield* Node.box("Player", riderView(0, figures), Effect.void)
          yield* Node.box("Remy", riderView(1, figures), Effect.void)
          for (let i = 0; world.showCars && i < 4; i++) {
            const read = Effect.map(frame, ({ state, dt, cut }) => {
              const car = state.cars[i]
              return car && { car, dt, cut }
            })
            yield* Node.box("Car " + i, carView(world.course, read), Effect.void)
          }
        })
      }) {}
      // Let Browser.attach unmount its own surface before another root uses the same element.
      if (old) yield* Scope.close(old, Exit.void)
      const handle = yield* Browser.attach(Browser.surface(Picture, { size: [innerWidth, innerHeight] }), main)
      present = time => {
        const failed = handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, time)
        if (failed) throw failed
      }
    }).pipe(
      Effect.provide(renderer.layer),
      Scope.provide(next),
      Effect.onError(() => Scope.close(next, Exit.void))
    )
  )
  scope = next
  built = `${id} ${hide}`
}

function rider(prefix: string, s: number, time: number): RiderState {
  const get = (name: string, otherwise: number) => number(prefix + name, otherwise)
  const speed = get("v", number("v", 22))
  const fallen = options.has(prefix + "fallen") ? get("fallen", 0) + time : null
  return {
    s: s + speed * (fallen === null ? time : time - Math.max(0, fallen)),
    u: get("u", 1.88) + get("vu", 0) * time,
    v: speed,
    vu: get("vu", 0),
    steer: get("steer", 0),
    tuck: get("tuck", 1),
    slide: get("slide", 0),
    side: get("side", 1),
    carve: get("carve", speed * speed * world.course.road.curvature(s + speed * time)),
    strain: get("strain", 0),
    sway: get("sway", 0),
    fallen: fallen !== null && fallen >= 0 ? fallen : null,
    cause: fallen !== null && fallen >= 0 ? ((options.get(prefix + "cause") ?? "edge") as RiderState["cause"]) : null,
    finished: options.has(prefix + "finished") ? get("finished", 0) + time : null
  }
}

/** Drive on for `time` seconds. Once the rider is down, a car stops as hard as `halt` says. */
function driven(car: CarState, time: number): CarState {
  const [halt, since] = [number("halt", 0), time + number("fallen", -Infinity)]
  const braking = halt > 0 ? Math.min(Math.max(0, since), car.v / halt) : 0
  const v = car.v - halt * braking
  const way = car.v * time - (halt * braking * braking) / 2 - (halt > 0 ? car.v * Math.max(0, since - braking) : 0)
  return { ...car, v, s: car.s + way * car.direction, brake: braking > 0 && v > 0 ? halt : car.brake }
}

const spot = (name: string) => options.get(name)!.split(",").map(Number) as unknown as Stand["eye"]

/** The moment `time` seconds after the one asked for. */
function moment(time: number): SceneState & { readonly stand?: Stand } {
  const end = number("s", 100)
  const props = list<PropState>("props")
  const cones = props.filter(({ kind }) => kind === "cone").map(({ s }) => s)
  return {
    ...(options.has("eye") && { stand: { eye: spot("eye"), target: spot("target"), fov: number("fov", 0.7) } }),
    course: world.course,
    ride: options.toString(),
    player: rider("", end, time),
    rival: options.has("gap") ? rider("rival.", end + number("gap", 10), time) : null,
    cars: list<CarState>("cars").map(car => driven(car, time)),
    props,
    works: cones.length > 0 ? Math.min(...cones) : null,
    pace: 1
  }
}

let clock = 100
function paint(time: number) {
  elapsed = time
  present((clock + time) * 1000)
}
async function draw(time: number) {
  paint(time)
  // The picture is on the page once the browser has shown the canvas.
  await new Promise(requestAnimationFrame)
}
/** Ride up to the moment that `query` describes. */
async function show(query: string) {
  options = new URLSearchParams(query)
  await build()
  clock += 100
  for (let i = -number("warm", 24); i <= 0; i++) await draw(i / number("fps", 60))
}

/** Ride on for some seconds as a player would see it, and give the middle time of every pass in milliseconds. */
async function time(query: string, seconds: number) {
  if (!read) throw new Error("Open the bench with time=1")
  await show(query)
  await read()
  const own: Record<string, number>[] = []
  const start = await new Promise(requestAnimationFrame)
  for (let last = start; last < start + seconds * 1000; ) {
    const now = await new Promise(requestAnimationFrame)
    const before = performance.now()
    paint((now - start) / 1000)
    own.push({ interval: now - last, script: performance.now() - before })
    last = now
  }
  const middle: Record<string, number> = {}
  for (const pictures of [own.slice(1), await read()]) {
    for (const name of Object.keys(pictures[0] ?? {})) {
      const all = pictures.map(picture => picture[name] ?? 0).sort((a, b) => a - b)
      middle[name] = all[all.length >> 1]!
    }
  }
  return middle
}

await show(location.search)
Object.assign(window, { bench: { errors, draw, show, time } })
