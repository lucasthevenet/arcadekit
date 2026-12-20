import * as Equal from "effect/Equal"
import { InputFull } from "../internal/errors.js"
import { compile, type Controller, type Frame, type GamepadState, type Pointer } from "./controller.js"
import { key, press, type AxisBinding, type Bindings, type ButtonBinding, type Trigger } from "./bindings.js"
import type { Entry, Profiles } from "./profiles.js"
import type { Layout, State } from "./layout.js"

type Pads = readonly (GamepadState | null)[]
type Value = number | boolean | { readonly x: number; readonly y: number }
const strength = (value: Value) => typeof value === "object" ? Math.hypot(value.x, value.y) : Math.abs(Number(value))

// A gamepad assignment only distinguishes triggers that actually read gamepads.
function usesPad(source: ButtonBinding | AxisBinding): boolean {
  switch (source._tag) {
    case "PadAxis": case "PadValue": case "PadButton": return true
    case "Analog": case "Threshold": return usesPad(source.source)
    case "Buttons": return usesPad(source.negative) || usesPad(source.positive)
    case "Any": case "Chord": case "Strongest": return source.sources.some(usesPad)
    default: return false
  }
}

/** Sample one frame per local seat. Replacing a list retains unchanged sources. */
export function controllers<L extends Layout, const C = never>(
  layout: L, initial: Profiles<NoInfer<L>, C>, options: { readonly players?: number; readonly inputCapacity?: number } = {}
) {
  const count = options.players ?? 1, limit = options.inputCapacity ?? 256
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("Invalid local player count")
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid input capacity")
  type Unit = {
    seat: number; pad: number | undefined; field: string | undefined; source: unknown
    reader: Controller<L, C>
  }
  const devices = { keys: new Set<string>(), gamepad: false, mouse: 0, pointer: false, touch: false, wheel: false }
  const held = new Set<string>()
  let units = new Map<string, Unit>()
  let claimed = new Set<number>()
  let pending: { unit: Unit; command: C; gamepad: number | undefined }[] = []
  let overflow = false
  let current: Profiles<L, C> | undefined
  let previous: Pads = []

  function select(list: Profiles<L, C>) {
    if (list === current || Equal.equals(list, current)) return
    const names = new Set<string>(), pads = new Set<number>()
    const next = new Map<string, Unit>()
    const entries = list.filter((p): p is Entry<L, C> => !!p)
    const owners = new Map<string, Entry<L, C>>()
    const configs = entries.map(p => {
      const seat = p.seat ?? 0
      if (!Number.isSafeInteger(seat) || seat < 0 || seat >= count) throw new RangeError("Unassigned local seat")
      const id = JSON.stringify([seat, p.name])
      if (names.has(id)) throw new TypeError("Duplicate profile on seat " + seat)
      names.add(id)
      if (p.gamepad !== undefined) {
        if (!Number.isSafeInteger(p.gamepad) || p.gamepad < 0) throw new RangeError("Invalid gamepad index")
        if (pads.has(p.gamepad)) throw new TypeError("Duplicate gamepad claim")
        pads.add(p.gamepad)
      }
      if (!p.name.trim() || (p.controls && !Equal.equals(p.controls, layout.controls))) throw new TypeError("Incompatible input layout")
      const triggers = [
        ...Object.entries<C>(p.onPress ?? {}).map(([code, command]) => press(key(code), command)),
        ...p.triggers ?? []
      ]
      const identity = (t: Trigger<C>) => JSON.stringify([seat, usesPad(t.source) ? p.gamepad : null, t.source])
      for (const t of triggers) owners.set(identity(t), p)
      return { p, id, seat, triggers, identity }
    })
    for (const { p, id, seat, triggers, identity } of configs) {
      function add(name: string, source: unknown, field?: string, trigger?: Trigger<C>) {
        const k = JSON.stringify([id, name])
        const old = units.get(k)
        if (old && (!old.reader.devices.gamepad || old.pad === p.gamepad) && Equal.equals(old.source, source)) {
          next.set(k, old)
          return
        }
        const mapping = trigger ? { triggers: [trigger] } : { bindings: { [field!]: source } as Bindings<L> }
        const reader = compile<L, C>(layout, mapping, options, (command, _, gamepad) => {
          if (pending.length >= limit) overflow = true
          else pending.push({ unit, command, gamepad })
        })
        const unit: Unit = { seat, pad: p.gamepad, field, source, reader }
        if (current) {
          reader.clear()
          reader.poll(filter(previous, p.gamepad, pads))
        }
        next.set(k, unit)
      }
      for (const [field, source] of Object.entries(p.bindings ?? {})) {
        if (source != null) add("field:" + field, source, field)
      }
      for (const [index, trigger] of triggers.entries()) {
        if (owners.get(identity(trigger)) === p) add("trigger:" + index, trigger, undefined, trigger)
      }
    }
    const retained = new Set(next.values())
    pending = pending.filter(({ unit, gamepad }) => retained.has(unit) &&
      (gamepad === undefined || unit.pad === gamepad || !pads.has(gamepad)))
    if (!pending.length) overflow = false
    units = next
    claimed = pads
    current = list
    devices.keys.clear()
    devices.gamepad = false
    devices.mouse = 0
    devices.pointer = devices.touch = devices.wheel = false
    for (const { reader } of units.values()) {
      const d = reader.devices
      for (const code of d.keys) devices.keys.add(code)
      devices.gamepad ||= d.gamepad
      devices.mouse |= d.mouse
      devices.pointer ||= d.pointer
      devices.touch ||= d.touch
      devices.wheel ||= d.wheel
    }
  }
  function filter(list: Pads, pad: number | undefined, used: Set<number>) {
    return pad === undefined && !used.size ? list :
      list.map((p, index) => (pad === undefined ? used.has(index) : index !== pad) ? null : p)
  }
  function observe(pads: Pads) {
    previous = pads
    if (pending.length) pending = pending.filter(({ gamepad }) =>
      gamepad === undefined || (pads[gamepad] && pads[gamepad].connected !== false))
  }
  select(initial)
  return {
    devices, select,
    key(code: string, down: boolean) {
      if (held.has(code) === down) return
      if (down) held.add(code)
      else held.delete(code)
      for (const unit of units.values()) unit.reader.key(code, down)
    },
    pointer(event: Pointer) { for (const unit of units.values()) unit.reader.pointer(event) },
    wheel(x: number, y: number) { for (const unit of units.values()) unit.reader.wheel(x, y) },
    poll(pads: Pads) {
      observe(pads)
      for (const unit of units.values()) unit.reader.poll(filter(pads, unit.pad, claimed))
    },
    clear() {
      held.clear()
      pending = []
      overflow = false
      previous = []
      for (const unit of units.values()) unit.reader.clear()
    },
    sample(pads: Pads = previous): readonly Frame<L, C>[] {
      observe(pads)
      const frames = Array.from({ length: count }, () => ({
        input: { ...layout.neutral } as Record<string, Value>, commands: [] as C[]
      }))
      for (const { seat, field, reader, pad } of units.values()) {
        const { input } = reader.sample(filter(pads, pad, claimed))
        if (field === undefined) continue
        const result = frames[seat]!.input, value = input[field] as Value
        if (strength(value) > strength(result[field]!)) result[field] = value
      }
      for (const { unit, command } of pending) frames[unit.seat]!.commands.push(command)
      pending = []
      if (overflow) {
        overflow = false
        throw new InputFull()
      }
      return Object.freeze(frames.map(({ input, commands }) =>
        Object.freeze({ input: Object.freeze(input) as State<L>, commands: Object.freeze(commands) })))
    }
  }
}

export type Controllers<L extends Layout, C> = ReturnType<typeof controllers<L, C>>
