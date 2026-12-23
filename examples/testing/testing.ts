import { Effect, Schema } from "effect"
import { Input, Player, Scene } from "arcadekit"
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

const Stick = Input.actions("Stick", { Climb: Input.button([Input.key("Space")]) })

const Plane = Schema.Struct({ y: Schema.Finite, velocity: Schema.Finite, passed: Schema.Int, score: Schema.Int })
export const Flight = Scene.simulation({
  name: "EchoPass",
  input: { Climb: Stick.Climb },
  model: Plane,
  invariants: {
    Score: ({ model: m }) => 0 <= m.score && m.score <= m.passed && m.passed <= gates.length,
    Altitude: ({ model: m }) => m.y >= 34 && m.y <= height - 35
  }
})
export const FlightLogic = Flight.logic({
  init: () => ({ y: 183, velocity: 0, passed: 0, score: 0 }),
  step: $ => {
    const { model: m, input, tick } = $
    const v = Math.max(-6, Math.min(6, m.velocity * 0.87 + (input.Climb ? -0.95 : 0.95)))
    const y = Math.max(34, Math.min(height - 35, m.y + v))
    const atGate = m.passed < gates.length && tick === crossing(m.passed)
    const hit = atGate && Math.abs(y - gates[m.passed]!) <= radius
    return $.set({ y, velocity: y === m.y ? 0 : v, passed: m.passed + Number(atGate), score: m.score + Number(hit) })
  }
})

export type Mode = keyof typeof links
export const Pose = Schema.Struct({ tick: Schema.Int, y: Schema.Finite, velocity: Schema.Finite })
export type Pose = typeof Pose.Type
export const State = Schema.Struct({ tick: Schema.Int, model: Plane })
export type State = typeof State.Type
const pilot = Player.Id.make("0")

export const openFlight = (mode: Mode) => Effect.gen(function*() {
  const network = yield* TestNetwork.pair({ seed: 21, downstream: links[mode] })
  const devices = TestDevices.seats({ actions: [Stick] })
  const story = yield* Story.simulate(FlightLogic, { roster: [pilot] })
  const now = (): State => ({ tick: story.state.tick, model: story.model(Flight)! })
  let state = now()
  let echo: Pose = { tick: 0, y: state.model.y, velocity: 0 }
  const step = (held: boolean | "auto") => Effect.gen(function*() {
    network.advance()
    const { y, velocity, passed } = state.model
    const aim = gates[passed] ?? 165
    const climb = held === "auto" ? y + velocity * 4 > aim : held
    const [frame] = devices.key("Space", climb).sample()
    story.hold(pilot, Stick.Climb, Input.read(frame!, Stick.Climb))
    story.tick()
    state = now()
    // Full poses make loss harmless. A delayed or duplicated sample must never move the echo backwards.
    yield* network.server.send(JSON.stringify({ tick: state.tick, y: state.model.y, velocity: state.model.velocity }))
    for (const packet of yield* network.client.drain) {
      const next: Pose = JSON.parse(packet)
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
  const invariant = (now: Property.Look) => Math.abs(now.model(Flight)!.velocity) <= limit
  const options = { roster: [pilot], runs, seed: "echo-pass", maxTicks: 40, checkpointEvery: 10, invariant }
  const result = yield* Property.check(FlightLogic, options).pipe(Effect.match({
    onSuccess: passed => passed, onFailure: error => error.result
  }))
  if (result._tag === "Passed") return { ok: true, text: `${result.runs} runs passed · 8 hoops cleared · No leaks` } as const
  if (result._tag !== "Falsified") throw new Error(result._tag)
  const example = result.shrunkInput
  const problem = yield* Effect.flip(Property.run(FlightLogic, example, { invariant }))
  const keys = example.ticks.map(turn => turn[pilot]?.held?.[Stick.Climb.id] ? "hold" : "release")
  return {
    ok: false,
    text: `Speed exceeded ${limit} at tick ${problem.tick}. Replayed ${keys.length} inputs — ${keys.join(", ")}.`,
    replay: result.replay, shrinks: result.shrinks
  } as const
}))
