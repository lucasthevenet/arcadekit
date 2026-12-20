import { sample } from "./layout.js"
import type { Layout, State } from "../Input.js"
import { InputFull } from "../internal/errors.js"
import { press, key, type AxisBinding, type ButtonBinding, type Profile } from "./bindings.js"
import { signals, type GamepadState } from "./signals.js"

export type { GamepadState }

/** Absolute positions are fractions of the surface. Movement and wheel distances are CSS pixels. */
export interface Pointer {
  readonly type: "down" | "move" | "up" | "cancel"
  readonly device: "mouse" | "pen" | "touch"
  readonly id: number
  readonly x: number
  readonly y: number
  readonly buttons: number
  readonly dx?: number
  readonly dy?: number
}

export interface Frame<L extends Layout, C> {
  readonly input: State<L>
  readonly commands: readonly C[]
}

export interface Controller<L extends Layout, C> {
  readonly devices: {
    readonly keys: ReadonlySet<string>
    readonly mouse: number
    readonly pointer: boolean
    readonly touch: boolean
    readonly wheel: boolean
    readonly pads: ReadonlySet<number>
  }
  readonly key: (code: string, down: boolean) => void
  readonly pointer: (pointer: Pointer) => void
  readonly wheel: (x: number, y: number) => void
  readonly clear: () => void
  /** Advance once per simulation tick. Throws Session.InputFull on command overflow. */
  readonly sample: (pads?: readonly (GamepadState | null)[]) => Frame<L, C>
}

/** DOM-free input for a single driver. Events preserve short taps and their arrival order between ticks. */
export function controller<const L extends Layout, const C = never>(
  layout: L, profile: Profile<NoInfer<L>, C>, options: { readonly inputCapacity?: number } = {}
): Controller<L, C> {
  const limit = options.inputCapacity ?? 256
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid input capacity")
  const state = signals()
  const { held, mouse, fingers, movement, scroll } = state
  const bindings: Readonly<Record<string, ButtonBinding | AxisBinding | import("./bindings.js").VectorBinding | null | undefined>> = profile.bindings ?? {}
  for (const name of Object.keys(bindings)) {
    if (!Object.hasOwn(layout.controls, name)) throw new TypeError(`Unknown input ${name}`)
  }
  const readers = Object.entries(layout.controls).map(([name, control]) => {
    const source = Object.hasOwn(bindings, name) ? bindings[name] : null
    const read = control._tag === "Vector"
      ? source ? state.vector(source as import("./bindings.js").VectorBinding) : () => ({ x: 0, y: 0 })
      : control._tag === "Axis"
      ? source ? state.axis(source as AxisBinding) : () => 0
      : source ? state.button(source as ButtonBinding) : () => false
    return { name, read }
  })
  const shortcuts = Object.entries<C>(profile.onPress ?? {}).map(([code, command]) => press(key(code), command))
  const triggers = [...shortcuts, ...profile.triggers ?? []].map(({ source, command, when }) => ({
    read: state.button(source), command, when, down: false, age: 0
  }))
  let pending: C[] = []
  let overflow = false
  let armPads = false
  const connected = new Set<number>()

  function enqueue(command: C) {
    if (pending.length === limit) overflow = true
    else pending.push(command)
  }

  // Re-evaluate chords after a complete event or gamepad poll, never between individual fields.
  function edges(cancel = false) {
    for (const trigger of triggers) {
      const down = trigger.read()
      if (trigger.down === down) continue
      trigger.down = down
      trigger.age = 0
      if (!cancel && down === (trigger.when !== "release")) enqueue(trigger.command)
    }
  }

  function pointer(event: Pointer) {
    const { id, type, x, y } = event
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Invalid pointer position")
    if (event.device === "touch") {
      if (type === "down") fingers.set(id, { start: { x, y }, x, y })
      else if (type === "move") {
        const f = fingers.get(id)
        if (f) { f.x = x; f.y = y }
      } else fingers.delete(id)
    } else {
      const cancel = type === "cancel"
      mouse.x = cancel ? 0 : Math.max(-1, Math.min(1, 2 * x - 1))
      mouse.y = cancel ? 0 : Math.max(-1, Math.min(1, 2 * y - 1))
      mouse.buttons = cancel ? 0 : event.buttons
      if (type === "move") {
        movement.x += event.dx ?? 0
        movement.y += event.dy ?? 0
      }
      if (cancel) movement.x = movement.y = 0
    }
    edges(type === "cancel")
  }

  return {
    devices: state.devices,
    key(code, down) {
      if (!state.devices.keys.has(code) || held.has(code) === down) return
      if (down) held.add(code)
      else held.delete(code)
      edges()
    },
    pointer,
    wheel(x, y) {
      scroll.x += x
      scroll.y += y
      edges()
    },
    clear() {
      held.clear()
      fingers.clear()
      mouse.x = mouse.y = mouse.buttons = 0
      state.flush()
      for (const readers of state.pads.values()) for (const poll of readers) poll(undefined, false)
      connected.clear()
      armPads = true
      edges(true)
      pending.length = 0
      overflow = false
    },
    sample(pads = []) {
      // Cancel only the missing devices before accepting live changes from the remaining players.
      for (const slot of connected) {
        if (pads[slot] && pads[slot].connected !== false) continue
        connected.delete(slot)
        for (const poll of state.pads.get(slot)!) poll(undefined, false)
        edges(true)
      }
      for (const [slot, readers] of state.pads) {
        const pad = pads[slot]
        if (!pad || pad.connected === false) continue
        connected.add(slot)
        for (const poll of readers) poll(pad, armPads)
      }
      if (pads.length) armPads = false
      edges()
      for (const t of triggers) {
        if (!t.down || typeof t.when !== "object") continue
        const { delay, interval } = t.when
        if (t.age >= delay && (t.age - delay) % interval === 0) enqueue(t.command)
        t.age++
      }
      const commands = Object.freeze(pending)
      pending = []
      const input = sample(layout, Object.fromEntries(readers.map(({ name, read }) => [name, read()])) as State<L>)
      state.flush()
      edges()
      if (overflow) {
        overflow = false
        throw new InputFull()
      }
      return Object.freeze({ input, commands })
    }
  }
}
