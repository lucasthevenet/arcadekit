import type { AxisBinding, ButtonBinding, VectorBinding, Zone } from "./bindings.js"

export interface GamepadState {
  readonly connected?: boolean
  readonly axes: readonly number[]
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[]
}

interface Point {
  x: number
  y: number
}
interface Finger extends Point {
  readonly start: Point
}

const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0
const point = (): Point => ({ x: 0, y: 0 })

function inside(n: number, start: number, length: number) {
  return n >= start && (n < start + length || n === 1 && start + length === 1)
}

/** Compile the signal tree once. Only referenced devices need to be read by the platform. */
export function signals() {
  const keys = new Set<string>()
  const held = new Set<string>()
  const fingers = new Map<number, Finger>()
  const mouse = { x: 0, y: 0, buttons: 0 }
  const movement = point()
  const scroll = point()
  const devices = { keys, mouse: 0, pointer: false, touch: false, wheel: false, pads: new Set<number>() }
  const pads = new Map<number, Array<(p: GamepadState | undefined, arm: boolean) => void>>()

  function finger(zone: Zone) {
    for (const f of fingers.values()) {
      if (inside(f.start.x, zone.x, zone.width) && inside(f.start.y, zone.y, zone.height)) return f
    }
  }

  // Cache each referenced pad value at the tick boundary. Some browsers mutate Gamepad objects in place.
  function pad(slot: number, read: (pad: GamepadState) => number) {
    devices.pads.add(slot)
    let value = 0
    let blocked = false
    if (!pads.has(slot)) pads.set(slot, [])
    pads.get(slot)!.push((p, arm) => {
      const next = p ? clamp(read(p)) : 0
      blocked = (arm || blocked) && Math.abs(next) >= 0.1
      value = blocked ? 0 : next
    })
    return () => value
  }

  function axis(binding: AxisBinding): () => number {
    switch (binding._tag) {
      case "Keys": {
        const { negative, positive } = binding
        keys.add(negative)
        keys.add(positive)
        return () => Number(held.has(positive)) - Number(held.has(negative))
      }
      case "Buttons": {
        const negative = button(binding.negative)
        const positive = button(binding.positive)
        return () => Number(positive()) - Number(negative())
      }
      case "Pointer":
        devices.pointer = true
        return () => mouse[binding.axis]
      case "Delta":
        devices.pointer = true
        return () => clamp(movement[binding.axis] / binding.scale)
      case "Wheel":
        devices.wheel = true
        return () => clamp(scroll[binding.axis] / binding.scale)
      case "TouchAxis": {
        devices.touch = true
        const { zone, axis } = binding
        const length = axis === "x" ? zone.width : zone.height
        return () => {
          const f = finger(zone)
          return f ? clamp(2 * (f[axis] - zone[axis]) / length - 1) : 0
        }
      }
      case "PadAxis": return pad(binding.pad, p => p.axes[binding.index] ?? 0)
      case "PadValue": return pad(binding.pad, p => p.buttons[binding.index]?.value ?? 0)
      case "Strongest": {
        const sources = binding.sources.map(axis)
        return () => {
          let best = 0
          for (const get of sources) {
            const value = get()
            if (Math.abs(value) > Math.abs(best)) best = value
          }
          return best
        }
      }
      case "Analog": {
        const get = axis(binding.source)
        const { deadZone = 0, curve = 1, invert, quantize } = binding.options
        return () => {
          const value = get()
          if (Math.abs(value) <= deadZone) return 0
          const amount = ((Math.abs(value) - deadZone) / (1 - deadZone)) ** curve
          const magnitude = quantize ? Math.round(amount * quantize) / quantize : amount
          return magnitude === 0 ? 0 : (value < 0) !== !!invert ? -magnitude : magnitude
        }
      }
      default: throw new TypeError("Expected an axis binding")
    }
  }

  function vector(binding: VectorBinding): () => Point {
    if (binding._tag === "XY") {
      const x = axis(binding.x), y = axis(binding.y)
      return () => ({ x: x(), y: y() })
    }
    if (binding._tag !== "Radial") throw new TypeError("Expected a vector binding")
    const get = vector(binding.source)
    const { deadZone = 0, curve = 1, invert, quantize } = binding.options
    return () => {
      const { x, y } = get()
      const length = Math.hypot(x, y)
      if (length <= deadZone) return point()
      const amount = ((Math.min(1, length) - deadZone) / (1 - deadZone)) ** curve
      const magnitude = quantize ? Math.round(amount * quantize) / quantize : amount
      const scale = (invert ? -magnitude : magnitude) / length
      return { x: x * scale, y: y * scale }
    }
  }

  function button(binding: ButtonBinding): () => boolean {
    switch (binding._tag) {
      case "Key":
        keys.add(binding.code)
        return () => held.has(binding.code)
      case "Mouse":
        devices.mouse |= binding.mask
        return () => (mouse.buttons & binding.mask) !== 0
      case "Touch":
        devices.touch = true
        return () => finger(binding.zone) !== undefined
      case "PadButton": {
        const get = pad(binding.pad, p => p.buttons[binding.index]?.pressed ? 1 : 0)
        return () => get() === 1
      }
      case "Any": {
        const sources = binding.sources.map(button)
        return () => sources.some(get => get())
      }
      case "Chord": {
        const sources = binding.sources.map(button)
        return () => sources.every(get => get())
      }
      case "Threshold": {
        const get = axis(binding.source)
        return binding.at > 0 ? () => get() >= binding.at : () => get() <= binding.at
      }
      default: throw new TypeError("Expected a button binding")
    }
  }

  function flush() {
    movement.x = movement.y = scroll.x = scroll.y = 0
  }

  return { axis, button, vector, held, fingers, mouse, movement, scroll, devices, pads, flush }
}
