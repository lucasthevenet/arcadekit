import { freeze } from "../internal/data.js"
import { type Action, type AxisSource, type Binding, type ButtonSource, type Group, sourcesOf } from "./actions.js"
import type { Frame, Press } from "./frame.js"
import type { Pointer } from "./controller.js"
import type { Receiver } from "./Devices.js"
import type { GamepadState } from "./signals.js"

type Pads = readonly (GamepadState | null)[]

/** A receiver that turns one seat's device observations into one raw frame per host tick. */
export interface Sampler extends Receiver {
  /** Everything observed since the previous call, as one frame. */
  readonly sample: (pads?: Pads) => Frame
}

export interface SamplerOptions {
  /** The declarations this seat produces, as groups from `actions` or as single actions. */
  readonly actions: readonly (Action | Group)[]
  /** The station on this machine. Seat 0 by default. */
  readonly seat?: number
  /** Replacements for the declared defaults, by action id. Build a new sampler when a seat rebinds. */
  readonly bindings?: readonly Binding[]
  /** Read this gamepad slot only. Every connected pad by default. */
  readonly pad?: number
}

interface Tracked {
  readonly id: string
  readonly axis: boolean
  readonly axes: readonly AxisSource[]
  readonly buttons: readonly ButtonSource[]
  readonly steps: number | undefined
  readonly delay: number
  readonly interval: number
  age: number
}

const sourceKey = (source: ButtonSource) =>
  source._tag === "Key"
    ? "Key:" + source.code
    : source._tag === "Pad"
      ? "Pad:" + source.button
      : `PointerDown:${source.device}:${source.button}`

/** A notch of a typical wheel, in CSS pixels. One notch is a full step of a wheel axis. */
const notch = 100

const isAction = (entry: Action | Group): entry is Action =>
  typeof (entry as Action).id === "string" && typeof (entry as Action).control === "object"

const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0

function scalar(n: number, steps: number | undefined) {
  const value = clamp(n)
  return (steps ? Math.round(value * steps) / steps : value) || 0
}

/**
 * Sample one seat. The press edge is found here, because only sampling sees a button that went down and up
 * between two ticks, and only the bindings know which actions one physical button drives.
 *
 * A tap shorter than a tick is `{ held: false, pressed: true }`, several taps within one tick are one press,
 * and a `repeat` button is pressed again on its repeat ticks. Axes are quantized to their `steps`, the strongest
 * source wins an axis and any source holds a button. On the tick a physical button goes down, the actions it
 * drives for this seat form one press group, so that routing can tell one button from two.
 *
 * Bindings for actions this sampler does not know, and sources of the wrong kind for their action, are ignored.
 *
 * @example
 * ```ts
 * import { Actions } from "arcadekit"
 *
 * const Sail = Actions.actions("sail", { boost: Actions.button([Actions.key("Space")]) })
 * const seat = Actions.sampler({ actions: [Sail] })
 * seat.key("Space", true)
 * seat.sample().actions // { "sail.boost": { held: true, pressed: true } }
 * ```
 *
 * @category Sampling
 * @since 1.0.0-alpha.3
 */
export function sampler(options: SamplerOptions): Sampler {
  const seat = options.seat ?? 0
  if (!Number.isSafeInteger(seat) || seat < 0) throw new RangeError("Invalid seat")
  if (options.pad !== undefined && (!Number.isSafeInteger(options.pad) || options.pad < 0)) {
    throw new RangeError("Invalid gamepad index")
  }
  const declared = options.actions.flatMap(entry => isAction(entry) ? [entry] : Object.values(entry))
  let pointers = false
  let wheeled = false
  const codes = new Set<string>()
  const buttonIndices = new Set<number>()
  const driven = new Map<string, string[]>()
  const pointerSources: (ButtonSource & { readonly _tag: "PointerDown" })[] = []
  const tracked = declared.map((action): Tracked => {
    const sources = sourcesOf(action, seat, options.bindings)
    const axes: AxisSource[] = []
    const buttons: ButtonSource[] = []
    function drives(source: ButtonSource) {
      buttons.push(source)
      const group = driven.get(sourceKey(source)) ?? []
      group.push(action.id)
      driven.set(sourceKey(source), group)
    }
    for (const source of sources) {
      switch (source._tag) {
        case "Keys":
          codes.add(source.negative)
          codes.add(source.positive)
          axes.push(source)
          break
        case "PadAxis":
        case "Pointer":
          axes.push(source)
          break
        case "Wheel":
          wheeled = true
          axes.push(source)
          break
        case "Key":
          codes.add(source.code)
          drives(source)
          break
        case "Pad":
          buttonIndices.add(source.button)
          drives(source)
          break
        case "PointerDown":
          pointers = true
          pointerSources.push(source)
          drives(source)
          break
      }
    }
    const control = action.control
    const repeat = control._tag === "Button" ? control.repeat : undefined
    return {
      id: action.id, axis: control._tag === "Axis", axes, buttons,
      steps: control._tag === "Axis" ? control.steps : undefined,
      delay: repeat?.delay ?? 0, interval: repeat?.interval ?? 0, age: 0
    }
  })

  const held = new Set<string>()
  const down = new Set<number>()
  /** Which pointers are down, and what each one is, so a press can ask for a mouse, a pen or a finger. */
  const touching = new Map<number, { readonly device: Pointer["device"]; readonly buttons: number }>()
  const edges = new Set<string>()
  const went: string[] = []
  const mouse = { x: 0, y: 0 }
  const scroll = { x: 0, y: 0 }
  let pads: Pads = []

  function edge(source: string) {
    if (edges.has(source)) return
    edges.add(source)
    went.push(source)
  }

  function padButton(index: number) {
    for (const [slot, state] of pads.entries()) {
      if (options.pad !== undefined && slot !== options.pad) continue
      if (!state || state.connected === false) continue
      if (state.buttons[index]?.pressed) return true
    }
    return false
  }

  function padValue(index: number) {
    let best = 0
    for (const [slot, state] of pads.entries()) {
      if (options.pad !== undefined && slot !== options.pad) continue
      if (!state || state.connected === false) continue
      const value = clamp(state.axes[index] ?? 0)
      if (Math.abs(value) > Math.abs(best)) best = value
    }
    return best
  }

  function poll(list: Pads) {
    pads = list
    for (const index of buttonIndices) {
      const pressed = padButton(index)
      if (pressed === down.has(index)) continue
      if (pressed) {
        down.add(index)
        edge("Pad:" + index)
      } else down.delete(index)
    }
  }

  const matches = (source: ButtonSource & { readonly _tag: "PointerDown" }, device: Pointer["device"], buttons: number) =>
    (source.device === "any" || source.device === device) && (buttons & (1 << source.button)) !== 0

  const isDown = (source: ButtonSource) => {
    switch (source._tag) {
      case "Key": return held.has(source.code)
      case "Pad": return down.has(source.button)
      case "PointerDown":
        for (const { device, buttons } of touching.values()) if (matches(source, device, buttons)) return true
        return false
    }
  }

  function value(source: AxisSource) {
    switch (source._tag) {
      case "Keys": return Number(held.has(source.positive)) - Number(held.has(source.negative))
      case "PadAxis": return padValue(source.axis)
      case "Pointer": return mouse[source.axis]
      case "Wheel": return scroll[source.axis] / notch
    }
  }

  return {
    key(code, pressed) {
      if (!codes.has(code) || held.has(code) === pressed) return
      if (pressed) {
        held.add(code)
        edge("Key:" + code)
      } else held.delete(code)
    },
    pointer(event: Pointer) {
      // A finger has no resting position, so only a mouse or a pen moves the pointer axes.
      if (event.device !== "touch") {
        const cancel = event.type === "cancel"
        mouse.x = cancel ? 0 : clamp(2 * event.x - 1)
        mouse.y = cancel ? 0 : clamp(2 * event.y - 1)
      }
      if (!pointers) return
      // A touch reports no buttons, so a finger counts as the primary one.
      const buttons = event.type === "up" || event.type === "cancel"
        ? 0
        : event.buttons === 0 && event.device === "touch" ? 1 : event.buttons
      const was = touching.get(event.id)
      if (buttons === 0) touching.delete(event.id)
      else touching.set(event.id, { device: event.device, buttons })
      for (const source of pointerSources) {
        const before = was !== undefined && matches(source, was.device, was.buttons)
        if (!before && matches(source, event.device, buttons)) edge(sourceKey(source))
      }
    },
    wheel(x, y) {
      if (!wheeled) return
      scroll.x += x
      scroll.y += y
    },
    poll,
    clear() {
      held.clear()
      down.clear()
      edges.clear()
      went.length = 0
      mouse.x = mouse.y = 0
      scroll.x = scroll.y = 0
      touching.clear()
      pads = []
      for (const action of tracked) action.age = 0
    },
    sample(list?: Pads) {
      if (list) poll(list)
      const actions: Record<string, number | Press> = {}
      for (const action of tracked) {
        if (action.axis) {
          let best = 0
          for (const source of action.axes) {
            const next = value(source)
            if (Math.abs(next) > Math.abs(best)) best = next
          }
          const quantized = scalar(best, action.steps)
          if (quantized !== 0) actions[action.id] = quantized
          continue
        }
        // An action already held keeps that press: a second source going down is not a second press.
        const before = action.age > 0
        const holding = action.buttons.some(isDown)
        let pressed = !before && action.buttons.some(source => edges.has(sourceKey(source)))
        if (pressed) action.age = 0
        else if (holding && action.interval > 0 && action.age >= action.delay &&
          (action.age - action.delay) % action.interval === 0) pressed = true
        action.age = holding ? action.age + 1 : 0
        if (holding || pressed) actions[action.id] = { held: holding, pressed }
      }
      const groups = went.map(source => driven.get(source) ?? []).filter(group => group.length > 1)
      scroll.x = scroll.y = 0
      edges.clear()
      went.length = 0
      return freeze({ actions, groups, messages: [] })
    }
  }
}
