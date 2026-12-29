import { freeze } from "../internal/data.js"
import { buttonBit, clamp, down as pressing, scalar } from "../internal/input.js"
import { levels, type Part, partsOf } from "../internal/parts.js"
import { magnitude } from "../math/internal.js"
import {
  type Action, type AxisSource, type Binding, type ButtonSource, type LevelOf, sourcesOf, type StickOptions, type VectorAction
} from "./actions.js"
import type { Entry, Frame } from "./frame.js"
import type { GamepadState, Pointer, Receiver } from "./Devices.js"
import { defaultsOf, type Station } from "./layer.js"

type Pads = readonly (GamepadState | null)[]

/** An action that is held without a device, such as by a button of the page under a finger. */
export interface Hold<V = LevelOf<Action>> {
  /** Put an axis or a vector somewhere else. */
  readonly move: (value: V) => void
  readonly end: () => void
}

/** A receiver that turns one seat's device observations into one raw frame per host tick. */
export interface Sampler extends Receiver {
  /**
   * Everything observed since the previous call, as one frame. `ago` says how many ticks before the end of this one a time
   * of the devices is.
   */
  readonly sample: (pads?: Pads, ago?: (time: number) => number) => Frame
  /**
   * Hold an action until `end`, whether or not a device drives it. A button is pressed by it unless something holds it
   * already. An axis stands at `value`, from -1 to 1, and a vector at `{ x, y }`. `time` is when it began.
   */
  readonly hold: <const A extends Action>(action: A, value?: LevelOf<A>, time?: number) => Hold<LevelOf<A>>
  /** Read other sources from now on. What is held stays held, and none of it counts as a new press. */
  readonly rebind: (bindings: readonly Binding[]) => void
}

/** What one seat samples: its tables, and its gamepad. Every connected one by default. */
export interface SamplerOptions extends Station {
  /** The station on this machine. Seat 0 by default. */
  readonly seat?: number
  /** What the player changed, by action id. */
  readonly bindings?: readonly Binding[]
}

interface Tracked {
  readonly id: string
  readonly axis: boolean
  readonly axes: readonly AxisSource[]
  readonly buttons: readonly ButtonSource[]
  readonly steps: number | undefined
  /** The vector that this is an axis of, and which one. */
  readonly of?: { readonly vector: VectorAction; readonly end: "x" | "y" }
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
 * and a `repeat` button is pressed again on its repeat ticks. A press says when the first of those taps was. Axes are
 * quantized to their `steps`, the strongest source wins an axis and any source holds a button. An axis that a wheel wins is also in `turned`, because only
 * sampling knows which source moved it. On the tick a physical button goes down, the actions it
 * drives for this seat form one press group, so that routing can tell one button from two. The two axes of a vector are
 * two entries. Its dead zone is round, and it counts for sticks and for what an element holds, so that a stick that rests
 * beside its center does not bend the way of a key.
 *
 * Bindings for actions this sampler does not know, and sources of the wrong kind for their action, are ignored.
 *
 * @example
 * ```ts
 * import { Input } from "arcadekit"
 *
 * const Sail = Input.actions("Sail", { Boost: Input.button() })
 * const seat = Input.sampler({ controls: [Input.bind(Sail, { Boost: [Input.key("Space")] })] })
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
  const own = options.controls.flatMap(({ actions }) => actions), table = defaultsOf([options])
  const defaults = (action: Action) => table(action, 0)
  const driven = new Map<string, string[]>()
  const pointerSources: (ButtonSource & { readonly _tag: "PointerDown" })[] = []
  const tracking = (action: Part, sources: readonly (AxisSource | ButtonSource)[], of?: Tracked["of"]): Tracked => {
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
      ...(of && { of }), delay: repeat?.delay ?? 0, interval: repeat?.interval ?? 0, age: 0
    }
  }
  const trackAll = (action: Action, from: (part: Part) => readonly (AxisSource | ButtonSource)[]) => partsOf(action).map((part, i) =>
    tracking(part, from(part), action.control._tag === "Vector" ? { vector: action as VectorAction, end: i === 0 ? "x" : "y" } : undefined))
  /** What was held here and is not among the actions of this seat. No device drives it. */
  const others = new Map<string, Action>()
  const track = (bindings: readonly Binding[] | undefined) => [
    ...own.flatMap(action => trackAll(action, part => sourcesOf(defaults, part, seat, bindings))),
    ...[...others.values()].flatMap(action => trackAll(action, () => []))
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
  type At = { readonly x: number; readonly y: number }
  /** Which pointers are down, what each one is and where it is on the picture. */
  const touching = new Map<number, At & { readonly device: Pointer["device"]; readonly buttons: number }>()
  /** Where a mouse or a pen was on the picture the last time. */
  let rests: At | undefined
  /** Where each finger that went down since the last tick pressed, so a tap is read where it landed. */
  const landed = new Map<number, At>()
  /** Where a finger pressed that has lifted since the last tick. A tap too short to span a tick is still read there. */
  let released: At | undefined
  const edges = new Set<string>()
  /**
   * The actions that went from nothing holding them to something, even when the last tick still saw them held, and when the
   * first time was.
   */
  const starts = new Map<string, number | undefined>()
  const start = (id: string, time: number | undefined) => { if (!starts.has(id)) starts.set(id, time) }
  const went: string[] = []
  const scroll = { x: 0, y: 0 }
  let pads: Pads = []

  /** A source goes down. Called before it counts as held, so an action that nothing else holds is pressed by it. */
  function edge(source: string, time?: number) {
    for (const action of tracked) {
      if (action.buttons.some(it => sourceKey(it) === source) && !holding(action)) start(action.id, time)
    }
    if (edges.has(source)) return
    edges.add(source)
    went.push(source)
  }

  /** The first pad that has this button down. */
  function padWith(index: number) {
    for (const [slot, state] of pads.entries()) {
      if (options.pad !== undefined && slot !== options.pad) continue
      if (!state || state.connected === false) continue
      if (state.buttons[index]?.pressed) return state
    }
    return undefined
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
      const by = padWith(index), pressed = by !== undefined
      if (!pressed) stale.delete(index)
      if (pressed === down.has(index) || stale.has(index)) continue
      if (pressed) {
        edge("Pad:" + index, by.timestamp)
        down.add(index)
      } else down.delete(index)
    }
  }

  const matches = (
    source: ButtonSource & { readonly _tag: "PointerDown" }, at: { readonly device: Pointer["device"]; readonly buttons: number }
  ) => (source.device === "any" || source.device === at.device) && (at.buttons & buttonBit(source.button)) !== 0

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

  /** Where the pointer axes are: under a finger, else where a mouse or a pen rests. */
  const pointed = () => [...touching.values()].find(({ device }) => device === "touch") ?? released ?? rests

  function value(source: AxisSource) {
    switch (source._tag) {
      case "Keys": return Number(held.has(source.positive)) - Number(held.has(source.negative))
      case "PadAxis": return shaped(padValue(source.axis), source)
      case "Pointer": {
        const at = pointed()
        return at === undefined ? 0 : clamp(2 * at[source.axis] - 1)
      }
      case "Wheel": return scroll[source.axis] / notch
    }
  }

  const heldAt = (id: string) => [...holds, ...tapped].filter(hold => hold.id === id).map(({ value }) => value)
  const most = (values: readonly number[]) => values.reduce((most, next) => Math.abs(next) > Math.abs(most) ? next : most, 0)

  /** Where a vector stands without its keys, after its dead zone. It leaves the dead zone from 0 and keeps its direction. */
  function tilted({ x, y, control: { deadZone = 0 } }: VectorAction) {
    const [atX, atY] = [x, y].map(({ id }) =>
      most([...tracked.find(action => action.id === id)!.axes.filter(({ _tag }) => _tag !== "Keys").map(value), ...heldAt(id)])) as [number, number]
    const far = magnitude(atX, atY), by = far <= deadZone ? 0 : Math.min(1, (far - deadZone) / (1 - deadZone)) / far
    return { x: atX * by, y: atY * by }
  }

  /** One thing that holds an entry. */
  function holdPart(action: Part, value: number, time: number | undefined): Hold<number> {
    const own = tracked.find(({ id }) => id === action.id)!, hold: Holding = { id: action.id, value, fresh: true }
    if (!own.axis && !holding(own)) start(action.id, time)
    holds.add(hold)
    return {
      move(value) { hold.value = value },
      end() {
        if (holds.delete(hold) && hold.fresh) tapped.add(hold)
      }
    }
  }

  return {
    key(code, pressed, time) {
      if (held.has(code) === pressed) return
      if (pressed) {
        edge("Key:" + code, time)
        held.add(code)
      } else held.delete(code)
    },
    pointer(event: Pointer) {
      const { id, type, device, x, y } = event
      // A finger that lifts is nowhere, so only a mouse or a pen rests.
      if (device !== "touch") rests = type === "cancel" ? undefined : { x, y }
      // A touch reports no buttons, so a finger counts as the primary one.
      const buttons = type === "up" || type === "cancel" ? 0 : event.buttons === 0 && device === "touch" ? 1 : event.buttons
      const was = touching.get(id), now = { device, buttons, x, y }
      if (device === "touch") {
        if (type === "down") landed.set(id, { x, y })
        if (type === "up" || type === "cancel") released = landed.get(id) ?? released
      }
      for (const source of pointerSources) {
        const before = was !== undefined && matches(source, was)
        if (!before && matches(source, now)) edge(sourceKey(source), event.time)
      }
      if (buttons === 0) touching.delete(id)
      else touching.set(id, now)
    },
    wheel(x, y) {
      scroll.x += x
      scroll.y += y
    },
    poll,
    hold(action, value, time) {
      const parts = partsOf(action)
      if (!tracked.some(({ id }) => id === parts[0]!.id)) {
        others.set(action.id, action)
        tracked = [...tracked, ...trackAll(action, () => [])]
      }
      const all = levels(action, value ?? (parts.length > 1 ? { x: 0, y: 0 } : 1)).map(([part, value]) => holdPart(part, value, time))
      return {
        move(value) { for (const [i, [, one]] of levels(action, value).entries()) all[i]!.move(one) },
        end() { for (const one of all) one.end() }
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
      rests = released = undefined
      landed.clear()
      scroll.x = scroll.y = 0
      touching.clear()
      holds.clear()
      tapped.clear()
      pads = []
      for (const action of tracked) action.age = 0
    },
    sample(list, ago) {
      if (list) poll(list)
      const actions: Record<string, Entry> = {}
      const turned: Record<string, number> = {}
      for (const action of tracked) {
        if (action.axis) {
          let best = 0
          let wheel = false
          /** Where the axis stands without a wheel. */
          let at = 0
          if (action.of) best = at = most([...action.axes.filter(({ _tag }) => _tag === "Keys").map(value), tilted(action.of.vector)[action.of.end]])
          else for (const source of action.axes) {
            const next = value(source)
            const turns = source._tag === "Wheel"
            if (Math.abs(next) > Math.abs(best)) {
              best = next
              wheel = turns
            }
            if (!turns && Math.abs(next) > Math.abs(at)) at = next
          }
          if (!action.of) for (const value of heldAt(action.id)) {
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
        const time = starts.get(action.id)
        if (pressed) actions[action.id] = pressing(isHeld, time === undefined || !ago ? 0 : ago(time))
        else if (isHeld) actions[action.id] = { held: isHeld, pressed }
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
