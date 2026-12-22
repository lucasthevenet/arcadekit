import { freeze } from "../internal/data.js"
import { type Action, type AxisSource, type Binding, type ButtonSource, type Group, sourcesOf, type StickOptions, type Zone } from "./actions.js"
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

const zoneKey = (zone: Zone | undefined) =>
  zone === undefined ? "" : `:${zone.x},${zone.y},${zone.width},${zone.height}`

const sourceKey = (source: ButtonSource) =>
  source._tag === "Key"
    ? "Key:" + source.code
    : source._tag === "Pad"
      ? "Pad:" + source.button
      : `PointerDown:${source.device}:${source.button}${zoneKey(source.zone)}${source.surface ? ":surface" : ""}`

/** Whether a point of the surface, in fractions from its top left, lies in a region of it. */
const within = (zone: Zone, at: { readonly x: number; readonly y: number }) =>
  at.x >= zone.x && at.x <= zone.x + zone.width && at.y >= zone.y && at.y <= zone.y + zone.height

/** A notch of a typical wheel, in CSS pixels. One notch is a full step of a wheel axis. */
const notch = 100

const isAction = (entry: Action | Group): entry is Action =>
  typeof (entry as Action).id === "string" && typeof (entry as Action).control === "object"

const clamp = (n: number) => Number.isFinite(n) ? Math.min(1, Math.max(-1, n)) : 0

function scalar(n: number, steps: number | undefined) {
  const value = clamp(n)
  return (steps ? Math.round(value * steps) / steps : value) || 0
}

/** The value of a stick after its dead zone and its curve, so that it leaves the dead zone from 0 without a jump. */
function shaped(n: number, { deadZone = 0, curve = 1 }: StickOptions) {
  const size = Math.abs(n)
  return size <= deadZone ? 0 : Math.sign(n) * ((size - deadZone) / (1 - deadZone)) ** curve
}

/**
 * Sample one seat. The press edge is found here, because only sampling sees a button that went down and up
 * between two ticks, and only the bindings know which actions one physical button drives.
 *
 * A tap shorter than a tick is `{ held: false, pressed: true }`, several taps within one tick are one press, a button
 * let go and pressed again between two ticks is a second press although both ticks see it held,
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
  /**
   * Which pointers are down, what each one is and where it is, so a press can ask for a mouse, a pen or a finger,
   * and a zoned source can ask whether it is in its own region of the surface.
   */
  const touching = new Map<number, {
    readonly device: Pointer["device"]; readonly buttons: number; readonly x: number; readonly y: number
    /** Where it is inside the renderer surface it is over, or `undefined` when it is over none. */
    readonly on?: { readonly x: number; readonly y: number }
  }>()
  /** Where a mouse or a pen rests, in fractions of the surface, which is what a zoned axis reads while hovering. */
  const hover: { x: number; y: number; seen: boolean; on: { readonly x: number; readonly y: number } | undefined } =
    { x: 0.5, y: 0.5, seen: false, on: undefined }
  type At = { readonly x: number; readonly y: number; readonly on?: { readonly x: number; readonly y: number } }
  /** Where each pointer that went down since the last tick pressed, so a tap is read where it landed. */
  const tapped = new Map<number, At>()
  /**
   * Where a tap that started and ended inside this tick pressed. A finger holds nothing once it lifts, so a drag
   * that ends recentres its axis, but a tap too short to span a tick is still read at the place it happened.
   */
  let released: At | undefined
  const edges = new Set<string>()
  /** The actions that went from nothing holding them to something, even when the last tick still saw them held. */
  const starts = new Set<string>()
  const went: string[] = []
  const mouse = { x: 0, y: 0 }
  const scroll = { x: 0, y: 0 }
  let pads: Pads = []

  /** A source goes down. Called before it counts as held, so an action that nothing else holds is pressed by it. */
  function edge(source: string) {
    for (const action of tracked) {
      if (action.buttons.some(it => sourceKey(it) === source) && !action.buttons.some(isDown)) starts.add(action.id)
    }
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
        edge("Pad:" + index)
        down.add(index)
      } else down.delete(index)
    }
  }

  const matches = (
    source: ButtonSource & { readonly _tag: "PointerDown" },
    at: {
      readonly device: Pointer["device"]; readonly buttons: number; readonly x: number; readonly y: number
      readonly on?: { readonly x: number; readonly y: number }
    }
  ) =>
    (source.device === "any" || source.device === at.device) && (at.buttons & (1 << source.button)) !== 0 &&
    (source.zone === undefined || within(source.zone, at)) && (source.surface !== true || at.on !== undefined)

  const isDown = (source: ButtonSource) => {
    switch (source._tag) {
      case "Key": return held.has(source.code)
      case "Pad": return down.has(source.button)
      case "PointerDown":
        for (const at of touching.values()) if (matches(source, at)) return true
        return false
    }
  }

  /** The pointer a zoned axis follows: one that is down in the region, else a mouse or pen resting in it. */
  const pointing = (zone: Zone) => {
    for (const at of touching.values()) if (within(zone, at)) return at
    if (hover.seen && within(zone, hover)) return hover
    return released && within(zone, released) ? released : undefined
  }

  /** The pointer a surface axis follows: one that is down on a surface, else a mouse or pen resting on one. */
  const onSurface = () => {
    for (const at of touching.values()) if (at.on) return at.on
    return (hover.seen ? hover.on : undefined) ?? released?.on
  }

  function value(source: AxisSource) {
    switch (source._tag) {
      case "Keys": return Number(held.has(source.positive)) - Number(held.has(source.negative))
      case "PadAxis": return shaped(padValue(source.axis), source)
      case "Pointer": {
        if (source.surface === true) {
          const at = onSurface()
          return at === undefined ? 0 : clamp(2 * at[source.axis] - 1)
        }
        if (source.zone === undefined) return mouse[source.axis]
        const at = pointing(source.zone)
        if (at === undefined) return 0
        const start = source.zone[source.axis]
        const span = source.axis === "x" ? source.zone.width : source.zone.height
        return clamp(2 * (at[source.axis] - start) / span - 1)
      }
      case "Wheel": return scroll[source.axis] / notch
    }
  }

  return {
    key(code, pressed) {
      if (!codes.has(code) || held.has(code) === pressed) return
      if (pressed) {
        edge("Key:" + code)
        held.add(code)
      } else held.delete(code)
    },
    pointer(event: Pointer) {
      // A finger has no resting position, so only a mouse or a pen moves the pointer axes.
      if (event.device !== "touch") {
        const cancel = event.type === "cancel"
        mouse.x = cancel ? 0 : clamp(2 * event.x - 1)
        mouse.y = cancel ? 0 : clamp(2 * event.y - 1)
        hover.x = event.x
        hover.y = event.y
        hover.seen = !cancel
        hover.on = cancel || event.on === undefined ? undefined : event.on
      }
      // A touch reports no buttons, so a finger counts as the primary one.
      const buttons = event.type === "up" || event.type === "cancel"
        ? 0
        : event.buttons === 0 && event.device === "touch" ? 1 : event.buttons
      const was = touching.get(event.id)
      const now = { device: event.device, buttons, x: event.x, y: event.y, ...(event.on && { on: event.on }) }
      if (event.type === "down") tapped.set(event.id, { x: event.x, y: event.y, ...(event.on && { on: event.on }) })
      if (buttons === 0 && event.type !== "move") released = tapped.get(event.id) ?? released
      for (const source of pointerSources) {
        const before = was !== undefined && matches(source, was)
        if (!before && matches(source, now)) edge(sourceKey(source))
      }
      if (buttons === 0) touching.delete(event.id)
      else touching.set(event.id, now)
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
      starts.clear()
      went.length = 0
      mouse.x = mouse.y = 0
      hover.x = hover.y = 0.5
      hover.seen = false
      hover.on = undefined
      released = undefined
      tapped.clear()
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
        const holding = action.buttons.some(isDown)
        let pressed = starts.has(action.id)
        if (pressed) action.age = 0
        else if (holding && action.interval > 0 && action.age >= action.delay &&
          (action.age - action.delay) % action.interval === 0) pressed = true
        action.age = holding ? action.age + 1 : 0
        if (holding || pressed) actions[action.id] = { held: holding, pressed }
      }
      const groups = went.map(source => driven.get(source) ?? []).filter(group => group.length > 1)
      released = undefined
      tapped.clear()
      scroll.x = scroll.y = 0
      edges.clear()
      starts.clear()
      went.length = 0
      return freeze({ actions, groups, messages: [] })
    }
  }
}
