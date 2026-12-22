import { Context, Effect, Layer } from "effect"
import * as Actions from "../Actions.js"
import * as Input from "../Input.js"
import { sync } from "../internal/simulation.js"

type Axis = Parameters<typeof Input.padAxis>[0]
type Button = Parameters<typeof Input.pad>[0]

export interface Hardware {
  key(code: string, down: boolean): this
  tap(code: string): this
  /** Mouse, pen or touch. Positions are surface fractions and deltas are CSS pixels. */
  pointer(event: Input.Pointer): this
  touch(id: number, type: Input.Pointer["type"], x: number, y: number): this
  wheel(x: number, y: number): this
  axis(slot: number, axis: Axis, value: number): this
  button(slot: number, button: Button, value: number | boolean): this
  /** Replace all controls on a slot, or pass null to unplug it. */
  pad(slot: number, state: Input.GamepadState | null): this
  /** Cancel unconsumed commands and held inputs using the controller's focus-loss rules. */
  blur(): this
}

export interface Rig<L extends Input.Layout, C> extends Hardware {
  readonly tick: number
  /** Apply events before sampling this absolute tick. Equal ticks preserve insertion order. */
  at(tick: number, event: (devices: Hardware) => void): this
  frames(): readonly Input.Frame<L, C>[]
  sample(): Input.Frame<L, C>
  advance(ticks: number): readonly Input.Frame<L, C>[]
}

interface Pad {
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
    key(code, down) {
      controller.key(code, down)
      return this
    },
    tap(code) {
      return this.key(code, true).key(code, false)
    },
    pointer(event) {
      if (![event.dx ?? 0, event.dy ?? 0].every(Number.isFinite)) throw new RangeError("Invalid pointer delta")
      controller.pointer(event)
      return this
    },
    touch(id, type, x, y) {
      return this.pointer({ id, type, device: "touch", x, y, buttons: type === "down" || type === "move" ? 1 : 0 })
    },
    wheel(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError("Invalid wheel delta")
      controller.wheel(x, y)
      return this
    },
    axis(slot, axis, value) {
      const source = Input.padAxis(axis)
      const n = range(value, -1)
      if (source._tag === "PadAxis") connected(slot).axes[index(source.index)] = n
      controller.poll(pads)
      return this
    },
    button(slot, button, value) {
      const source = Input.pad(button)
      const n = range(Number(value), 0)
      if (source._tag === "PadButton") connected(slot).buttons[index(source.index)] = { pressed: n >= 0.5, value: n }
      controller.poll(pads)
      return this
    },
    pad(slot, state) {
      pads[index(slot)] = !state || state.connected === false ? null : {
        axes: state.axes.map(n => range(n, -1)),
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

/** Inject virtual hardware into a browser host or standalone reader. */
export const layer = Layer.effectContext(Effect.sync(() => {
  const readers = new Set<Input.Receiver>()
  const { device, pads } = hardware({
    key: (code, down) => readers.forEach(r => r.key(code, down)),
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
export const key = (code: string, down: boolean) => control(d => d.key(code, down))
export const tap = (code: string) => control(d => d.tap(code))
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
      if (events) for (const event of events) sync(event(rig))
    },
    span(ticks: number) {
      if (!Number.isSafeInteger(ticks) || ticks < 0 || !Number.isSafeInteger(tick + ticks)) {
        throw new RangeError("Invalid device tick count")
      }
      return { length: ticks }
    }
  }
}

/** Drive the same profiles as a browser host, one absolute tick at a time. */
export function make<const L extends Input.Layout, const C = never>(
  layout: L, profiles: Input.Profiles<NoInfer<L>, C>, options: { readonly inputCapacity?: number; readonly players?: number } = {}
): Rig<L, C> {
  const controller = Input.controllers(layout, profiles, options)
  const { device, pads } = hardware(controller)
  const time = clock()
  function frames() {
    time.next(rig)
    return controller.sample(pads)
  }
  const sample = () => frames()[0]!
  const rig: Rig<L, C> = Object.assign({
    frames,
    get tick() { return time.tick },
    at(when: number, event: (devices: Hardware) => void) {
      time.at(when, event)
      return rig
    },
    sample,
    advance: (ticks: number) => Array.from(time.span(ticks), sample)
  }, device)
  return rig
}

export interface Seats extends Hardware {
  readonly tick: number
  /** Apply events before sampling this absolute tick. Equal ticks preserve insertion order. */
  at(tick: number, event: (devices: Hardware) => void): this
  /** One raw frame per seat, in seat order. */
  sample(): readonly Actions.Frame[]
  advance(ticks: number): readonly (readonly Actions.Frame[])[]
}

/**
 * Drive the action samplers of one or more seats with virtual hardware, one absolute tick at a time.
 *
 * @example
 * ```ts
 * import { Actions } from "arcadekit"
 * import { TestDevices } from "arcadekit/testing"
 *
 * const Sail = Actions.actions("sail", { boost: Actions.button([Actions.key("Space")]) })
 * const seats = TestDevices.seats({ actions: [Sail] })
 * seats.tap("Space").sample()[0]!.actions // { "sail.boost": { held: false, pressed: true } }
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function seats(options: {
  readonly actions: readonly (Actions.Action | Actions.Group)[]
  /** Stations on this machine. One by default. */
  readonly count?: number
  /** Replacements for the declared defaults, by seat. */
  readonly bindings?: Readonly<Record<number, readonly Actions.Binding[]>>
}): Seats {
  const count = options.count ?? 1
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Invalid local player count")
  const samplers = Array.from({ length: count }, (_, seat) => {
    const bindings = options.bindings?.[seat]
    return Actions.sampler({ actions: options.actions, seat, ...(bindings && { bindings }) })
  })
  const every = (run: (sampler: Actions.Sampler) => void) => { for (const sampler of samplers) run(sampler) }
  const { device, pads } = hardware({
    key: (code, down) => every(s => s.key(code, down)),
    pointer: event => every(s => s.pointer(event)),
    wheel: (x, y) => every(s => s.wheel(x, y)),
    poll: states => every(s => s.poll(states)),
    clear: () => every(s => s.clear())
  })
  const time = clock()
  function sample() {
    time.next(rig)
    return Object.freeze(samplers.map(sampler => sampler.sample(pads)))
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
