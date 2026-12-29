import { Context, Effect, Layer } from "effect"
import * as Input from "../Input.js"
import { axisIndex, buttonIndex } from "../input/pads.js"

type Axis = Parameters<typeof Input.padAxis>[0]
type Button = Parameters<typeof Input.pad>[0]

/**
 * What a player does with the devices of a machine. A `time` says when. On a page it is a time of
 * `performance.now()`, and for `seats` it counts in ticks: 2.6 is in the third one.
 */
export interface Hardware {
  key(code: string, down: boolean, time?: number): this
  tap(code: string, time?: number): this
  /** Mouse, pen or touch. Positions are fractions of the picture and deltas are CSS pixels. */
  pointer(event: Input.Pointer): this
  touch(id: number, type: Input.Pointer["type"], x: number, y: number, time?: number): this
  wheel(x: number, y: number): this
  axis(slot: number, axis: Axis, value: number): this
  button(slot: number, button: Button, value: number | boolean, time?: number): this
  /** Replace all controls on a slot, or pass null to unplug it. */
  pad(slot: number, state: Input.GamepadState | null): this
  /** Cancel unconsumed commands and held inputs as losing focus does. */
  blur(): this
}

interface Pad {
  timestamp?: number | undefined
  axes: number[]
  buttons: { pressed: boolean; value: number }[]
}

function range(value: number, minimum: number) {
  if (!Number.isFinite(value) || value < minimum || value > 1) throw new RangeError("Invalid device value")
  return value
}
function index(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 0xffff_ffff) throw new RangeError("Invalid device index")
  return value
}

function hardware(controller: Input.Receiver) {
  const pads: Array<Pad | null> = []
  const connected = (slot: number): Pad => pads[index(slot)] ??= { axes: [], buttons: [] }
  const device: Hardware = {
    key(code, down, time) {
      controller.key(code, down, time)
      return this
    },
    tap(code, time) {
      return this.key(code, true, time).key(code, false, time)
    },
    pointer(event) {
      if (![event.dx ?? 0, event.dy ?? 0].every(Number.isFinite)) throw new RangeError("Invalid pointer delta")
      controller.pointer(event)
      return this
    },
    touch(id, type, x, y, time) {
      return this.pointer({ ...(time !== undefined && { time }), id, type, device: "touch", x, y, buttons: type === "down" || type === "move" ? 1 : 0 })
    },
    wheel(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Invalid wheel delta")
      controller.wheel(x, y)
      return this
    },
    axis(slot, axis, value) {
      const n = range(value, -1)
      connected(slot).axes[index(axisIndex(axis))] = n
      controller.poll(pads)
      return this
    },
    button(slot, button, value, time) {
      const n = range(Number(value), 0)
      connected(slot).timestamp = time
      connected(slot).buttons[index(buttonIndex(button))] = { pressed: n >= 0.5, value: n }
      controller.poll(pads)
      return this
    },
    pad(slot, state) {
      pads[index(slot)] = !state || state.connected === false ? null : {
        axes: state.axes.map(n => range(n, -1)),
        ...(state.timestamp !== undefined && { timestamp: state.timestamp }),
        buttons: state.buttons.map(b => ({ pressed: b.pressed, value: range(b.value, 0) }))
      }
      controller.poll(pads)
      return this
    },
    blur() {
      controller.clear()
      return this
    },
  }
  return { device, pads }
}

export class Controls extends Context.Service<Controls, Hardware>()("arcadekit/testing/TestDevices") {}

/** Inject virtual hardware into every surface of one host. */
export const layer = Layer.effectContext(Effect.sync(() => {
  const readers = new Set<Input.Receiver>()
  const { device, pads } = hardware({
    key: (code, down, time) => readers.forEach(r => r.key(code, down, time)),
    pointer: event => readers.forEach(r => r.pointer(event)),
    wheel: (x, y) => readers.forEach(r => r.wheel(x, y)),
    poll: states => readers.forEach(r => r.poll(states)),
    clear: () => readers.forEach(r => r.clear())
  })
  return Context.make(Controls, device).pipe(Context.add(Input.Devices, {
    listen(receiver) {
      readers.add(receiver)
      return () => { readers.delete(receiver) }
    },
    gamepads: () => pads
  }))
}))

const control = (run: (device: Hardware) => void) => Effect.map(Controls, device => { run(device) })
export const key = (code: string, down: boolean, time?: number) => control(d => d.key(code, down, time))
export const tap = (code: string, time?: number) => control(d => d.tap(code, time))
export const pointer = (event: Input.Pointer) => control(d => d.pointer(event))
export const touch = (...args: Parameters<Hardware["touch"]>) => control(d => d.touch(...args))
export const wheel = (x: number, y: number) => control(d => d.wheel(x, y))
export const axis = (...args: Parameters<Hardware["axis"]>) => control(d => d.axis(...args))
export const button = (...args: Parameters<Hardware["button"]>) => control(d => d.button(...args))
export const pad = (...args: Parameters<Hardware["pad"]>) => control(d => d.pad(...args))
export const blur = control(d => d.blur())

/** Absolute device ticks with the events each one applies before sampling. */
function clock() {
  const pending = new Map<number, ((devices: Hardware) => void)[]>()
  let tick = 0
  return {
    get tick() { return tick },
    at(time: number, event: (devices: Hardware) => void) {
      if (!Number.isSafeInteger(time) || time <= tick) throw new RangeError("Expected a future device tick")
      const events = pending.get(time) ?? []
      events.push(event)
      pending.set(time, events)
    },
    /** Enter the next tick and apply what was scheduled for it. */
    next(rig: Hardware) {
      const events = pending.get(++tick)
      pending.delete(tick)
      if (events) for (const event of events) event(rig)
    },
    span(ticks: number) {
      if (!Number.isSafeInteger(ticks) || ticks < 0 || !Number.isSafeInteger(tick + ticks)) {
        throw new RangeError("Invalid device tick count")
      }
      return { length: ticks }
    }
  }
}

export interface Seats extends Hardware {
  readonly tick: number
  /** Apply events before sampling this absolute tick. Equal ticks preserve insertion order. */
  at(tick: number, event: (devices: Hardware) => void): this
  /** One raw frame per seat, in seat order. */
  sample(): readonly Input.Frame[]
  advance(ticks: number): readonly (readonly Input.Frame[])[]
}

/**
 * Drive the action samplers of one or more seats with virtual hardware, one absolute tick at a time. Each seat has its tables,
 * as `Input.layerSeats` takes them, and what its player changed.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 * import { TestDevices } from "arcadekit/testing"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button() })
 * const seats = TestDevices.seats([{ controls: [Input.bind(Sail, { Boost: [Input.key("Space")] })] }])
 * seats.tap("Space").sample()[0]!.actions // { "Sail.Boost": { held: false, pressed: true } }
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function seats(all: readonly Omit<Input.SamplerOptions, "seat">[]): Seats {
  if (all.length === 0) throw new RangeError("Invalid local player count")
  const samplers = all.map((one, seat) => Input.sampler({ ...one, seat }))
  const every = (run: (sampler: Input.Sampler) => void) => { for (const sampler of samplers) run(sampler) }
  const { device, pads } = hardware({
    key: (code, down, time) => every(s => s.key(code, down, time)),
    pointer: event => every(s => s.pointer(event)),
    wheel: (x, y) => every(s => s.wheel(x, y)),
    poll: states => every(s => s.poll(states)),
    clear: () => every(s => s.clear())
  })
  const time = clock()
  function sample() {
    time.next(rig)
    return Object.freeze(samplers.map(sampler => sampler.sample(pads, at => time.tick - at)))
  }
  const rig: Seats = Object.assign({
    sample,
    get tick() { return time.tick },
    at(when: number, event: (devices: Hardware) => void) {
      time.at(when, event)
      return rig
    },
    advance: (ticks: number) => Array.from(time.span(ticks), sample)
  }, device)
  return rig
}
