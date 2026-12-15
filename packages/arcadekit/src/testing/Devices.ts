import * as Input from "../Input.js"
import { sync } from "../internal/simulation.js"

type Axis = Parameters<typeof Input.gamepadAxis>[0]
type Button = Parameters<typeof Input.gamepad>[0]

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

/** Drive the production input controller without DOM events or global gamepad mocks. */
export function make<const L extends Input.Layout, const C = never>(
  layout: L, profile: Input.Profile<NoInfer<L>, C>, options: { readonly inputCapacity?: number } = {}
): Rig<L, C> {
  const controller = Input.controller(layout, profile, options)
  const pads: Array<Pad | null> = []
  const connected = (slot: number): Pad => pads[index(slot)] ??= { axes: [], buttons: [] }
  const pending = new Map<number, ((devices: Hardware) => void)[]>()
  let tick = 0
  function sample() {
    const events = pending.get(++tick)
    pending.delete(tick)
    if (events) for (const event of events) sync(event(rig))
    return controller.sample(pads)
  }
  const rig: Rig<L, C> = {
    get tick() { return tick },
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
      const source = Input.gamepadAxis(axis, slot)
      const n = range(value, -1)
      if (source._tag === "PadAxis") connected(slot).axes[index(source.index)] = n
      return this
    },
    button(slot, button, value) {
      const source = Input.gamepad(button, slot)
      const n = range(Number(value), 0)
      if (source._tag === "PadButton") connected(slot).buttons[index(source.index)] = { pressed: n >= 0.5, value: n }
      return this
    },
    pad(slot, state) {
      pads[index(slot)] = !state || state.connected === false ? null : {
        axes: state.axes.map(n => range(n, -1)),
        buttons: state.buttons.map(b => ({ pressed: b.pressed, value: range(b.value, 0) }))
      }
      return this
    },
    blur() {
      controller.clear()
      return this
    },
    at(time, event) {
      if (!Number.isSafeInteger(time) || time <= tick) throw new RangeError("Expected a future device tick")
      const events = pending.get(time) ?? []
      events.push(event)
      pending.set(time, events)
      return this
    },
    sample,
    advance(ticks) {
      if (!Number.isSafeInteger(ticks) || ticks < 0 || !Number.isSafeInteger(tick + ticks)) {
        throw new RangeError("Invalid device tick count")
      }
      return Array.from({ length: ticks }, sample)
    }
  }
  return rig
}
