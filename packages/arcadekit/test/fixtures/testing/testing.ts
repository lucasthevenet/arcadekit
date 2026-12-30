import { Effect, Schema } from "effect"
import { Input, Node, Player } from "arcadekit"
import { Leaks, Property, Story, TestDevices, TestNetwork } from "arcadekit/testing"

export const hz = 30, speed = 5, height = 370, radius = 42
export const gates = [130, 235, 108, 150, 248, 190, 96, 215] as const
export const crossing = (index: number) => 53 + 56 * index
export const finish = crossing(gates.length - 1) + 24
export const links = {
  clear: { latency: 0 },
  valley: { latency: 16, jitter: 2, loss: 0.08, reorder: true },
  storm: { latency: 23, jitter: 7, loss: 0.38, duplicate: 0.08, reorder: true }
} as const

const Stick = Input.actions("Stick", { Climb: Input.button() })
const StickKeys = Input.bind(Stick, { Climb: [Input.key("Space")] })

const pilot = Player.Id.make("0")
const start = { y: 183, velocity: 0 }

/** It climbs while its pilot holds the stick and dives when they let go. */
export class Plane extends Node.Service<Plane>()("Plane", {
  make: Effect.fnUntraced(function*() {
    const flying = yield* Node.state(start)
    yield* Node.process(Effect.gen(function*() {
      const { Climb } = yield* Input.read(Stick), now = yield* flying.get
      const v = Math.max(-6, Math.min(6, now.velocity * 0.87 + (Climb ? -0.95 : 0.95)))
      const y = Math.max(34, Math.min(height - 35, now.y + v))
      yield* flying.set({ y, velocity: y === now.y ? 0 : v })
    }))
    return { now: flying.get }
  })
}) {}

/** The hoops come by on time, one after the other. A plane goes through one or misses it. */
export class Course extends Node.Service<Course>()("Course", {
  make: Effect.fnUntraced(function*({ plane }: { readonly plane: typeof Plane.Service }) {
    const ticks = yield* Node.state(0), passed = yield* Node.state(0), score = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      const gate = yield* passed.get
      if (gate === gates.length || (yield* ticks.get) !== crossing(gate)) return
      yield* passed.set(gate + 1)
      if (Math.abs((yield* plane.now).y - gates[gate]!) <= radius) yield* score.update(n => n + 1)
    }))
    return { passed: passed.get, score: score.get }
  })
}) {}

export class Flight extends Node.Service<Flight>()("EchoPass", {
  make: Effect.fnUntraced(function*() {
    // The course is added after the plane, so it judges where the plane is in this tick.
    const plane = yield* Plane.add("Plane")
    const course = yield* Course.add("Course", { plane })
    return { plane, course }
  })
}) {}

const Model = Schema.Struct({ y: Schema.Finite, velocity: Schema.Finite, passed: Schema.Int, score: Schema.Int })
export const FlightGame = Node.simulation(Flight, {
  input: [Stick], players: 1,
  shows: {
    model: Model,
    read: ({ plane, course }) =>
      Effect.map(Effect.all([plane.now, course.passed, course.score]), ([now, passed, score]) => ({ ...now, passed, score }))
  }
})

export type Mode = keyof typeof links
export interface Pose {
  readonly tick: number
  readonly y: number
  readonly velocity: number
}
export interface State {
  readonly tick: number
  readonly model: typeof Model.Type
}
/** How every flight begins. */
export const ground: State = { tick: 0, model: { ...start, passed: 0, score: 0 } }

export const openFlight = (mode: Mode) => Effect.gen(function*() {
  const network = yield* TestNetwork.pair({ seed: 21, downstream: links[mode] })
  const devices = TestDevices.seats([{ controls: [StickKeys] }])
  const story = yield* Story.simulate(FlightGame, { roster: [pilot] })
  const now = (): State => ({ tick: story.state.tick, model: story.state.model })
  let state = now()
  let echo: Pose = { tick: 0, y: state.model.y, velocity: 0 }
  const step = (held: boolean | "auto") => Effect.gen(function*() {
    network.advance()
    const { y, velocity, passed } = state.model
    const aim = gates[passed] ?? 165
    const climb = held === "auto" ? y + velocity * 4 > aim : held
    const [frame] = devices.key("Space", climb).sample()
    story.hold(pilot, Stick.Climb, Stick.Climb.id in frame!.actions)
    story.tick()
    state = now()
    // Full poses make loss harmless. A delayed or duplicated sample must never move the echo backwards.
    yield* network.server.send(JSON.stringify({ tick: state.tick, y: state.model.y, velocity: state.model.velocity }))
    for (const packet of yield* network.client.drain) {
      const next: Pose = JSON.parse(String(packet))
      if (next.tick > echo.tick) echo = next
    }
    return state
  })
  return { network, step, get state() { return state }, get echo() { return echo } }
})

export const runs = 64
export const flightChecks = (mode: Mode, strict: boolean) => Leaks.check(resources => Effect.gen(function*() {
  const trial = yield* openFlight(mode)
  resources.track("test connection", () => !trial.network.closed)
  for (let i = 0; i < finish; i++) yield* trial.step("auto")
  if (trial.state.model.score !== gates.length || trial.echo.tick === 0) throw new Error("Autopilot missed the course")
  const limit = strict ? 2 : 6
  const sound = ({ y, velocity, passed, score }: State["model"]) => {
    if (score < 0 || score > passed || passed > gates.length) throw new Error("The score does not add up")
    if (y < 34 || y > height - 35) throw new Error("The plane left the sky")
    return Math.abs(velocity) <= limit
  }
  const result = yield* Property.check(FlightGame, {
    roster: [pilot], runs, seed: "echo-pass", maxTicks: 40, checkpointEvery: 10, invariant: now => sound(now.state.model)
  }).pipe(Effect.match({
    onSuccess: passed => passed, onFailure: error => error.result
  }))
  if (result._tag === "Passed") return { ok: true, text: `${result.runs} runs passed · 8 hoops cleared · No leaks` } as const
  if (result._tag !== "Falsified") throw new Error(result._tag)
  const example = result.shrunkInput
  const problem = yield* Effect.flip(Property.run(FlightGame, example, { invariant: now => sound(now.state.model) }))
  const keys = example.ticks.map(turn => turn[pilot]?.held?.[Stick.Climb.id] ? "hold" : "release")
  return {
    ok: false,
    text: `Speed exceeded ${limit} at tick ${problem.tick}. Replayed ${keys.length} inputs — ${keys.join(", ")}.`,
    replay: result.replay, shrinks: result.shrinks
  } as const
}))
