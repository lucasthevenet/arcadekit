import { Effect } from "effect"
import { Input, Node, Player } from "arcadekit"

// Each lane has the same controls, whatever the player holding them is using.
export const lanes = ["coral", "mint"] as const
export const gates = [-0.45, 0.32, 0.7, -0.2, -0.72, 0.52, 0, -0.5, 0.73, 0.34, -0.6, 0.1]
export const period = 90
export const finish = gates.length * period
export const halfGap = 0.24

const half = (seat: number) => ({ x: seat / 2, y: 0, width: 0.5, height: 1 })

/**
 * The controls, declared beside the game they steer. Two players share this machine, so seat 1 takes the other
 * half of the keyboard, of the screen and the second gamepad. Anything here can be rebound through `Input.Bindings`.
 */
export const Pilot = Input.actions("Rush", {
  Move: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.15 })], {
    steps: 64, seats: { 1: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", { deadZone: 0.15 })] }
  }),
  Reach: Input.axis([Input.pointer("x", { zone: half(0) })], {
    steps: 64, seats: { 1: [Input.pointer("x", { zone: half(1) })] }
  }),
  Touching: Input.button([Input.press({ zone: half(0) })], { seats: { 1: [Input.press({ zone: half(1) })] } }),
  // One key starts the run for both lanes, so it reaches the race wherever a seat's attention is.
  Toggle: Input.button([Input.key("Space"), Input.pad("South")], {
    global: true, seats: { 1: [Input.pad("South")] }
  })
})

/** What a lane has to know about the run. The race spawns the lanes, so this half of it comes before them. */
export class Rush extends Node.Contract<Rush, {
  /** Ticks since the start of this run. */
  readonly time: Effect.Effect<number>
  readonly running: Effect.Effect<boolean>
  /** The score of each lane. */
  readonly scores: Effect.Effect<readonly number[]>
}>()("GateRush") {}

/** One lane. It knows the player who steers it, so each one reads its own seat's controls. */
export class Vehicle extends Node.Service<Vehicle>()("Vehicle", {
  make: Effect.fnUntraced(function*({ player, lane }: { readonly player: Player.Id; readonly lane: number }) {
    const x = yield* Node.state(0), score = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const race = yield* Rush
      if (!(yield* race.running)) return
      const { Move, Reach, Touching } = yield* Node.input(Pilot, player)
      const target = Touching ? Reach : (yield* x.get) + Move * 1.8 * (yield* Node.delta)
      yield* x.set(Math.min(0.9, Math.max(-0.9, target)))
    }))
    return {
      lane, x: x.get, score: score.get,
      /** The race's own, for the flame of the ship. */
      time: Effect.flatMap(Rush, race => race.time),
      /** Go through a gate, or miss it. */
      pass: Effect.fnUntraced(function*(gate: number) {
        if (Math.abs((yield* x.get) - gate) <= halfGap) yield* score.update(n => n + 1)
      }),
      restart: Effect.andThen(x.set(0), score.set(0))
    }
  })
}) {}

const RushNode = Node.implement(Rush, {
  make: Effect.fnUntraced(function*() {
    const time = yield* Node.state(0), running = yield* Node.state(false)
    const cars = yield* Node.group("Cars", Vehicle)
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      const lane = (yield* Player.all).find(({ id }) => id === player)!.slot
      if (lane < lanes.length) yield* cars.spawn({ player, lane })
    }))
    yield* Node.connect(Node.pressed(Pilot.Toggle), Effect.fnUntraced(function*() {
      if ((yield* time.get) < finish) return yield* running.update(on => !on)
      // A new run starts every lane over, wherever it had got to.
      for (const car of yield* cars.all) yield* car.restart
      yield* time.set(0)
      yield* running.set(true)
    }))
    yield* Node.process(Effect.gen(function*() {
      if (!(yield* running.get)) return
      const now = (yield* time.get) + 1
      yield* time.set(now)
      yield* running.set(now < finish)
      if (now % period === 0) for (const car of yield* cars.all) yield* car.pass(gates[now / period - 1]!)
    }))
    return {
      time: time.get, running: running.get, scores: Effect.flatMap(cars.all, Effect.forEach(car => car.score))
    }
  })
})

export const GateRush = Node.simulation(RushNode, { input: [Pilot] })
