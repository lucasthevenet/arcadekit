/**
 * The stations of one machine: a sampler per seat, the bindings they read, and the rebinding handshake.
 *
 * The browser host puts real devices in front of these; a story drives them directly. Both see the same frames,
 * which is why a story that taps a physical button exercises the routing a player would.
 */
import type { Action, Binding, LevelOf } from "../../input/actions.js"
import { key as keyOf, pad as padOf, padAxis, sourcesOf } from "../../input/actions.js"
import { type Frame, neutral } from "../../input/frame.js"
import type { Waiting } from "../../input/rebinding.js"
import { type Hold, type Sampler, sampler } from "../../input/sampler.js"
import { beside } from "../input.js"
import { partsOf } from "../parts.js"
import type { Exchangeable } from "../../input/slots.js"
import type { GamepadState } from "../../input/Devices.js"
import type { Given } from "../../input/layer.js"

export interface Stations {
  /** One per seat, in seat order. A host hands device observations to these. */
  readonly seats: readonly Sampler[]
  /** Raw frames for one host tick, from what `Sampler.sample` takes. A seat waiting for a binding is mute. */
  readonly frames: (...given: Parameters<Sampler["sample"]>) => Record<string, Frame>
  /** Hold an action for a tool. It stays held when the window loses the focus, which lets go of what the devices hold. */
  readonly hold: <const A extends Action>(seat: number, action: A, value?: LevelOf<A>) => Hold<LevelOf<A>>
  /** Tell every sampler when a rebind changed what it reads. */
  readonly refresh: () => void
  /** Hand what a seat just used to it: an answer while it listens, nothing otherwise. Says whether it listened. */
  readonly tap: (seat: number, source: Exchangeable) => boolean
  /** Whether a seat drives an action with this key, by its own binding or the default. */
  readonly drives: (code: string) => boolean
  /** The actions that a pointer presses on a picture, by the binding of any seat. */
  readonly pointed: () => readonly string[]
  /** Whether a seat drives an action with this button of a mouse. */
  readonly clicks: (button: number) => boolean
  /** Which seat waits for a binding, if one does. */
  readonly listening: () => Waiting | null
}

/** What the stations need of the node that owns the bindings. */
export interface Bound {
  readonly listening: () => Waiting | null
  readonly changed: () => readonly Binding[]
  /** Hand a seat what it waits for. Says whether it waits on. */
  readonly answer: (seat: number, source: Exchangeable) => boolean
}

/**
 * What each pad was just used for: the next button to go down, and the stick that was just pushed more than halfway. A
 * button that was down before is not an answer: a menu opens the question with a button that is still held. A stick has to
 * be seen at rest first, because some triggers report -1 when nobody touches them.
 */
export function padPresses() {
  const before = new Map<number, ReadonlySet<number>>(), rested = new Map<number, ReadonlySet<number>>()
  return (pads: readonly (GamepadState | null)[]) => {
    const fresh = new Map<number, readonly Exchangeable[]>()
    for (const [slot, pad] of pads.entries()) {
      const down = new Set<number>()
      for (const [index, button] of pad?.buttons.entries() ?? []) if (button.pressed || button.value > 0.5) down.add(index)
      const known = before.get(slot)
      const next = [...down].find(index => !known?.has(index))
      const rests = new Set<number>()
      let pushed: number | undefined
      let most = 0.5
      // A device that a test makes up may have no axes.
      for (const [index, value] of pad?.axes?.entries() ?? []) {
        const far = Math.abs(value)
        if (far <= 0.5) rests.add(index)
        else if (rested.get(slot)?.has(index) && far > most) [pushed, most] = [index, far]
      }
      fresh.set(slot, [...(next === undefined ? [] : [padOf(next)]), ...(pushed === undefined ? [] : [padAxis(pushed)])])
      before.set(slot, down)
      rested.set(slot, rests)
    }
    return fresh
  }
}

export const keyDown = keyOf

export function stations({ listening, changed, answer }: Bound, { actions, defaults, seats: places }: Given): Stations {
  const own = actions.flatMap(partsOf)
  let bindings = changed()
  /** Seats whose last press answered a rebind. It does nothing else, though its binding counts from now on. */
  const answered = new Set<number>()
  const seats = places.map((place, seat) => sampler({ ...place, seat, bindings }))
  /** What tools hold, by seat. No device drives these, and a page that no tool plays has none. */
  const tools = new Map<number, Sampler>()

  const points = () => own.flatMap(action => {
    const buttons = seats.flatMap((_, seat) => sourcesOf(defaults, action, seat, bindings)).flatMap(it => it._tag === "PointerDown" ? [it.button] : [])
    return buttons.length > 0 ? [{ id: action.id, buttons }] : []
  })
  let pointed = points()

  return {
    seats,
    drives: code => seats.some((_, seat) => own.some(action => sourcesOf(defaults, action, seat, bindings).some(source =>
      source._tag === "Key" ? source.code === code
        : source._tag === "Keys" && (source.negative === code || source.positive === code)))),
    pointed: () => pointed.map(({ id }) => id),
    clicks: button => pointed.some(({ buttons }) => buttons.includes(button)),
    listening,
    frames(pads, ago) {
      const waiting = listening()
      const frames: Record<string, Frame> = {}
      for (const [seat, station] of seats.entries()) {
        const own = station.sample(pads, ago), tool = tools.get(seat)
        const frame = tool ? beside(own, tool.sample()) : own
        frames[String(seat)] = answered.delete(seat) || waiting?.seat === seat ? neutral : frame
      }
      return frames
    },
    hold(seat, action, value) {
      if (!places[seat]) throw new RangeError(`There is no seat ${seat} at this machine, which has ${places.length}`)
      const tool = tools.get(seat) ?? sampler({ controls: [{ actions, bindings: [] }], seat })
      tools.set(seat, tool)
      return tool.hold(action, value)
    },
    refresh() {
      const now = changed()
      if (now === bindings) return
      bindings = now
      pointed = points()
      for (const seat of seats) seat.rebind(bindings)
    },
    tap(seat, source) {
      if (listening()?.seat !== seat) return false
      if (!answer(seat, source)) answered.add(seat)
      return true
    }
  }
}
