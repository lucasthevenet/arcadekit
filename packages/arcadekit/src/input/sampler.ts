import { freeze } from "../internal/data.js"
import { buttonBit, clamp, sampled, scalar } from "../internal/input.js"
import { type Action, type AxisSource, type Binding, type ButtonSource, type Group, sourcesOf, type StickOptions, type Zone } from "./actions.js"
import type { Entry, Frame } from "./frame.js"
import type { GamepadState, Pointer, Receiver } from "./Devices.js"

type Pads = readonly (GamepadState | null)[]

/** An action that is held without a device, such as by a button of the page under a finger. */
export interface Hold {
  /** Put an axis somewhere else. */
  readonly move: (value: number) => void
  readonly end: () => void
}

/** A receiver that turns one seat's device observations into one raw frame per host tick. */
export interface Sampler extends Receiver {
  /** Everything observed since the previous call, as one frame. */
  readonly sample: (pads?: Pads) => Frame
  /**
   * Hold an action until `end`, whether or not a device drives it. A button is pressed by it unless something holds it
   * already. An axis stands at `value`, from -1 to 1.
   */
  readonly hold: (action: Action, value?: number) => Hold
  /** Read other sources from now on. What is held stays held, and none of it counts as a new press. */
  readonly rebind: (bindings: readonly Binding[]) => void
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
 * source wins an axis and any source holds a button. An axis that a wheel wins is also in `turned`, because only
 * sampling knows which source moved it. On the tick a physical button goes down, the actions it
 * drives for this seat form one press group, so that routing can tell one button from two.
 *
 * Bindings for actions this sampler does not know, and sources of the wrong kind for their action, are ignored.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button([Input.key("Space")]) })
 * const seat = Input.sampler({ actions: [Sail] })
 * seat.key("Space", true)
 * seat.sample().actions // { "Sail.Boost": { held: true, pressed: true } }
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
  const own = sampled(options.actions)
  const driven = new Map<string, string[]>()
  const pointerSources: (ButtonSource & { readonly _tag: "PointerDown" })[] = []
  const tracking = (action: Action, sources: readonly (AxisSource | ButtonSource)[]): Tracked => {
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
        case "PadAxis":
        case "Pointer":
        case "Wheel":
          axes.push(source)
          break
        case "Key":
        case "Pad":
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
  }
  /** What was held here and is not among the actions of this seat. No device drives it. */
  const others = new Map<string, Action>()
  const track = (bindings: readonly Binding[] | undefined) => [
    ...own.map(action => tracking(action, sourcesOf(action, seat, bindings))), ...[...others.values()].map(action => tracking(action, []))
  ]
  let tracked = track(options.bindings)
  interface Holding {
    readonly id: string
    value: number
    /** Whether no tick has seen it yet. */
    fresh: boolean
  }
  const holds = new Set<Holding>()
  /** What was held and let go inside this tick, so an axis is still read where it was tapped. */
  const tapped = new Set<Holding>()

  const held = new Set<string>()
  const down = new Set<number>()
  /** Pad buttons that were down when the focus was lost. Each one has to be let go before it can press again. */
  const stale = new Set<number>()
  type Place = { readonly x: number; readonly y: number }
  /**
   * Which pointers are down, what each one is and where it is, so a press can ask for a mouse, a pen or a finger.
   * A pointer belongs to the region it went down in until it lifts, so a thumb may slide off its stick.
   */
  const touching = new Map<number, {
    readonly device: Pointer["device"]; readonly buttons: number; readonly x: number; readonly y: number
    readonly from: Place
    /** Where it is inside the renderer surface it is over, or `undefined` when it is over none. */
    readonly on?: { readonly x: number; readonly y: number }
  }>()
  /** Where a mouse or a pen rests, in fractions of the surface, which is what a zoned axis reads while hovering. */
  const hover: { x: number; y: number; seen: boolean; on: { readonly x: number; readonly y: number } | undefined } =
    { x: 0.5, y: 0.5, seen: false, on: undefined }
  type At = { readonly x: number; readonly y: number; readonly on?: { readonly x: number; readonly y: number } }
  /** Where each pointer that went down since the last tick pressed, so a tap is read where it landed. */
  const landed = new Map<number, At>()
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
      if (action.buttons.some(it => sourceKey(it) === source) && !holding(action)) starts.add(action.id)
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
    let buttons = 0
    for (const state of pads) buttons = Math.max(buttons, state?.buttons.length ?? 0)
    // A pad that was unplugged has no buttons left, and what it held is let go.
    for (const index of down) buttons = Math.max(buttons, index + 1)
    for (const index of stale) buttons = Math.max(buttons, index + 1)
    for (let index = 0; index < buttons; index++) {
      const pressed = padButton(index)
      if (!pressed) stale.delete(index)
      if (pressed === down.has(index) || stale.has(index)) continue
      if (pressed) {
        edge("Pad:" + index)
        down.add(index)
      } else down.delete(index)
    }
  }

  const matches = (
    source: ButtonSource & { readonly _tag: "PointerDown" },
    at: {
      readonly device: Pointer["device"]; readonly buttons: number; readonly from: Place
      readonly on?: Place
    }
  ) =>
    (source.device === "any" || source.device === at.device) && (at.buttons & buttonBit(source.button)) !== 0 &&
    (source.zone === undefined || within(source.zone, at.from)) && (source.surface !== true || at.on !== undefined)

  const isDown = (source: ButtonSource) => {
    switch (source._tag) {
      case "Key": return held.has(source.code)
      case "Pad": return down.has(source.button)
      case "PointerDown":
        for (const at of touching.values()) if (matches(source, at)) return true
        return false
    }
  }

  const holding = ({ id, buttons }: Tracked) => buttons.some(isDown) || [...holds].some(hold => hold.id === id)

  /** The pointer a zoned axis follows: one that went down in it, else a mouse or pen resting there if it `hovers`. */
  const pointing = (zone: Zone, hovers: boolean) => {
    for (const at of touching.values()) if (within(zone, at.from)) return at
    if (hovers && touching.size === 0 && hover.seen && within(zone, hover)) return hover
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
        const at = pointing(source.zone, source.hover !== false)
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
      if (held.has(code) === pressed) return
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
      const from = was?.from ?? { x: event.x, y: event.y }
      const now = { device: event.device, buttons, from, x: event.x, y: event.y, ...(event.on && { on: event.on }) }
      if (event.type === "down") landed.set(event.id, { x: event.x, y: event.y, ...(event.on && { on: event.on }) })
      if (buttons === 0 && event.type !== "move") released = landed.get(event.id) ?? released
      for (const source of pointerSources) {
        const before = was !== undefined && matches(source, was)
        if (!before && matches(source, now)) edge(sourceKey(source))
      }
      if (buttons === 0) touching.delete(event.id)
      else touching.set(event.id, now)
    },
    wheel(x, y) {
      scroll.x += x
      scroll.y += y
    },
    poll,
    hold(action, value = 1) {
      if (!tracked.some(({ id }) => id === action.id)) {
        others.set(action.id, action)
        tracked = [...tracked, tracking(action, [])]
      }
      const own = tracked.find(({ id }) => id === action.id)!, hold: Holding = { id: action.id, value, fresh: true }
      if (!own.axis && !holding(own)) starts.add(action.id)
      holds.add(hold)
      return {
        move(value) { hold.value = value },
        end() {
          if (holds.delete(hold) && hold.fresh) tapped.add(hold)
        }
      }
    },
    rebind(bindings) {
      const ages = new Map(tracked.map(action => [action.id, action.age]))
      driven.clear()
      pointerSources.length = 0
      tracked = track(bindings)
      for (const action of tracked) action.age = ages.get(action.id) ?? 0
    },
    clear() {
      held.clear()
      for (const index of down) stale.add(index)
      down.clear()
      edges.clear()
      starts.clear()
      went.length = 0
      mouse.x = mouse.y = 0
      hover.x = hover.y = 0.5
      hover.seen = false
      hover.on = undefined
      released = undefined
      landed.clear()
      scroll.x = scroll.y = 0
      touching.clear()
      holds.clear()
      tapped.clear()
      pads = []
      for (const action of tracked) action.age = 0
    },
    sample(list?: Pads) {
      if (list) poll(list)
      const actions: Record<string, Entry> = {}
      const turned: Record<string, number> = {}
      for (const action of tracked) {
        if (action.axis) {
          let best = 0
          let wheel = false
          /** Where the axis stands without a wheel. */
          let at = 0
          for (const source of action.axes) {
            const next = value(source)
            const turns = source._tag === "Wheel"
            if (Math.abs(next) > Math.abs(best)) {
              best = next
              wheel = turns
            }
            if (!turns && Math.abs(next) > Math.abs(at)) at = next
          }
          for (const { id, value } of [...holds, ...tapped]) if (id === action.id) {
            if (Math.abs(value) > Math.abs(best)) [best, wheel] = [value, false]
            if (Math.abs(value) > Math.abs(at)) at = value
          }
          const quantized = scalar(best, action.steps)
          if (quantized !== 0) {
            actions[action.id] = quantized
            if (wheel) turned[action.id] = scalar(at, action.steps)
          }
          continue
        }
        // An action already held keeps that press: a second source going down is not a second press.
        const isHeld = holding(action)
        let pressed = starts.has(action.id)
        if (pressed) action.age = 0
        else if (isHeld && action.interval > 0 && action.age >= action.delay &&
          (action.age - action.delay) % action.interval === 0) pressed = true
        action.age = isHeld ? action.age + 1 : 0
        if (isHeld || pressed) actions[action.id] = { held: isHeld, pressed }
      }
      const groups = went.map(source => driven.get(source) ?? []).filter(group => group.length > 1)
      released = undefined
      landed.clear()
      tapped.clear()
      for (const hold of holds) hold.fresh = false
      scroll.x = scroll.y = 0
      edges.clear()
      starts.clear()
      went.length = 0
      return freeze({ actions, ...(Object.keys(turned).length > 0 && { turned }), groups })
    }
  }
}
