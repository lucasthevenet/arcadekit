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
  type Pads = readonly (GamepadState | null)[]
  const pads: Array<(list: Pads, arm: boolean, disconnect: boolean) => void> = []
  let source: number | undefined

  function finger(zone: Zone) {
    for (const f of fingers.values()) {
      if (inside(f.start.x, zone.x, zone.width) && inside(f.start.y, zone.y, zone.height)) return f
    }
  }

  // Cache physical values on every poll. Browsers can mutate Gamepad objects in place.
  function pad(slot: number | undefined, read: (pad: GamepadState) => number) {
    devices.pads.add(slot ?? 0)
    let value = 0
    let selected: number | undefined
    const blocked = new Set<number>()
    pads.push((list, arm, disconnect) => {
      if (disconnect) {
        if (selected !== undefined && !list[selected]) {
          selected = undefined
          value = 0
        }
        for (const id of blocked) if (!list[id]) blocked.delete(id)
        return
      }
      value = 0
      selected = undefined
      for (let i = slot ?? 0; i < (slot !== undefined ? slot + 1 : list.length); i++) {
        const gamepad = list[i]
        if (!gamepad || gamepad.connected === false) continue
        const next = clamp(read(gamepad))
        if (arm && Math.abs(next) >= 0.1) blocked.add(i)
        if (Math.abs(next) < 0.1) blocked.delete(i)
        if (!blocked.has(i) && Math.abs(next) > Math.abs(value)) {
          selected = i
          value = next
        }
      }
    })
    return () => {
      if (selected !== undefined) source = selected
      return value
    }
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

  return {
    axis, button, vector, held, fingers, mouse, movement, scroll, devices, flush,
    poll(list: Pads, arm: boolean, disconnect: boolean) {
      for (const poll of pads) poll(list, arm, disconnect)
    },
    start() { source = undefined },
    get source() { return source }
  }
}
