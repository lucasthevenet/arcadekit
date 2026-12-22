import { Schema } from "effect"
import { Actions, Event, Message, Player, Scene } from "arcadekit"

// Each lane has the same controls, whatever the player holding them is using.
export const lanes = ["coral", "mint"] as const
export const gates = [-0.45, 0.32, 0.7, -0.2, -0.72, 0.52, 0, -0.5, 0.73, 0.34, -0.6, 0.1]
export const period = 90
export const finish = gates.length * period
export const halfGap = 0.24

const half = (seat: number) => ({ x: seat / 2, y: 0, width: 0.5, height: 1 })

/**
 * The controls, declared beside the game they steer. Two players share this machine, so seat 1 takes the other
 * half of the keyboard, of the screen and the second gamepad. Anything here can be rebound through `Actions.Bindings`.
 */
export const Pilot = Actions.actions("rush", {
  move: Actions.axis([Actions.keys("KeyA", "KeyD"), Actions.padAxis("LeftX", { deadZone: 0.15 })], {
    steps: 64, seats: { 1: [Actions.keys("ArrowLeft", "ArrowRight"), Actions.padAxis("LeftX", { deadZone: 0.15 })] }
  }),
  reach: Actions.axis([Actions.pointer("x", { zone: half(0) })], {
    steps: 64, seats: { 1: [Actions.pointer("x", { zone: half(1) })] }
  }),
  touching: Actions.button([Actions.press({ zone: half(0) })], { seats: { 1: [Actions.press({ zone: half(1) })] } }),
  // One key starts the run for both lanes, so it reaches the race wherever a seat's attention is.
  toggle: Actions.button([Actions.key("Space"), Actions.pad("South")], {
    global: true, seats: { 1: [Actions.pad("South")] }
  })
})

const start = { x: 0, score: 0, run: 0 }

/** One lane. It is keyed by the player who steers it, so each one reads its own seat's controls. */
export const Vehicle = Scene.simulation({
  name: "Vehicle",
  key: Player.Id,
  props: Schema.Struct({ lane: Schema.Int }),
  model: Schema.Struct({ x: Schema.Finite, score: Schema.Int, run: Schema.Int }),
  input: { move: Pilot.move, reach: Pilot.reach, touching: Pilot.touching },
  shares: ({ model, props }) => ({ x: model.x, score: model.score, lane: props.lane })
})

export class Toggled extends Event.make("Toggled") {}
export class Toggle extends Message.player("Toggle") {}

const race = Schema.Struct({ time: Schema.Int, running: Schema.Boolean, run: Schema.Int })

export const Rush = Scene.simulation({
  name: "GateRush",
  model: race,
  messages: [Toggle],
  events: [Toggled],
  input: { toggle: Pilot.toggle },
  // The gate a lane can score on this tick, so that a lane needs nothing else about the run.
  shares: ({ model }) => ({
    time: model.time, running: model.running, run: model.run,
    gate: model.time > 0 && model.time % period === 0 ? gates[model.time / period - 1] : undefined
  })
})

const toggled = (m: typeof race.Type) =>
  m.time === finish ? { time: 0, running: true, run: m.run + 1 } : { ...m, running: !m.running }

export const VehicleLogic = Vehicle.logic({
  uses: [Rush],
  init: () => start,
  step($) {
    const race = $.get(Rush)
    // A new run starts every lane over, wherever it had got to.
    if (race.run !== $.model.run) return $.set({ ...start, run: race.run })
    if (!race.running) return $.model
    const { x: previous, score } = $.model
    const target = $.input.touching ? $.input.reach : previous + $.input.move * 1.8 * $.dt
    const x = Math.min(0.9, Math.max(-0.9, target))
    const point = race.gate !== undefined && Math.abs(x - race.gate) <= halfGap
    return $.evolve({ x, score: score + Number(point) })
  }
})

export const RushLogic = Rush.logic({
  uses: [Vehicle],
  children: ({ players }) => ({
    cars: players.slice(0, lanes.length).map((key, lane) => Scene.child(VehicleLogic, { key, props: { lane } }))
  }),
  init: () => ({ time: 0, running: false, run: 0 }),
  press: { toggle: $ => $.set(toggled($.model)).emit(new Toggled()) },
  update: { Toggle: $ => $.set(toggled($.model)).emit(new Toggled()) },
  step($) {
    const m = $.model
    if (!m.running) return m
    const time = m.time + 1
    return $.set({ ...m, time, running: time < finish })
  }
})
