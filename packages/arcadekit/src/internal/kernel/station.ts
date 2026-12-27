/**
 * The stations of one machine: a sampler per seat, the bindings they read, and the rebinding handshake.
 *
 * The browser host puts real devices in front of these; a story drives them directly. Both see the same frames,
 * which is why a story that taps a physical button exercises the routing a player would.
 */
import type { Binding, ButtonSource, Source } from "../../input/actions.js"
import { key as keyOf, pad as padOf, sourcesOf } from "../../input/actions.js"
import { type Frame, neutral } from "../../input/frame.js"
import { type Sampler, sampler } from "../../input/sampler.js"
import type { GamepadState } from "../../input/Devices.js"
import { inputOf, type Sampled } from "../input.js"

export interface Options {
  /** Stations on this machine. */
  readonly seats?: number
  /**
   * What every seat samples: groups of actions, and games and views of matches, which stand for all the actions they list.
   */
  readonly input?: readonly Sampled[]
  /** Read one gamepad slot for a seat instead of every connected pad. */
  readonly pads?: Readonly<Record<number, number>>
}

export interface Stations {
  /** One per seat, in seat order. A host hands device observations to these. */
  readonly seats: readonly Sampler[]
  /** Raw frames for one host tick. A seat waiting for a binding is mute. */
  readonly frames: (pads?: Parameters<Sampler["sample"]>[0]) => Record<string, Frame>
  /** Tell every sampler when a rebind changed what it reads. */
  readonly refresh: () => void
  /** Hand a physical button to a seat: its next binding while it listens, nothing otherwise. */
  readonly tap: (seat: number, source: ButtonSource) => boolean
  /** Whether a seat drives an action with this key, by its own binding or the declared default. */
  readonly drives: (code: string) => boolean
  /** The actions that a pointer presses on a picture, by the binding of any seat. */
  readonly pointed: () => readonly string[]
  /** Which seat waits for a binding, if one does. */
  readonly listening: () => { readonly seat: number; readonly action: string } | null
}

/** What the stations need of the node that owns the bindings. */
export interface Bound {
  readonly listening: () => { readonly seat: number; readonly action: string } | null
  readonly changed: () => readonly Binding[]
  readonly rebind: (seat: number, binding: Binding) => void
}

/**
 * The next pad button of one slot to go down, for a seat waiting for one. A button that was down before is not an
 * answer: a menu opens the question with a button that is still held.
 */
export function padPresses() {
  const before = new Map<number, ReadonlySet<number>>()
  return (pads: readonly (GamepadState | null)[]) => {
    const fresh = new Map<number, ButtonSource>()
    for (const [slot, pad] of pads.entries()) {
      const down = new Set<number>()
      for (const [index, button] of pad?.buttons.entries() ?? []) if (button.pressed || button.value > 0.5) down.add(index)
      const known = before.get(slot)
      const next = [...down].find(index => !known?.has(index))
      if (next !== undefined) fresh.set(slot, padOf(next))
      before.set(slot, down)
    }
    return fresh
  }
}

export const keyDown = keyOf

export function stations({ listening, changed, rebind }: Bound, options: Options = {}): Stations {
  const count = options.seats ?? 1
  const own = inputOf(options.input)
  let bindings = changed()
  /** Seats whose last press answered a rebind. It does nothing else, though its binding counts from now on. */
  const answered = new Set<number>()
  const seats = Array.from({ length: count }, (_, seat) =>
    sampler({
      actions: own,
      seat,
      bindings,
      ...(options.pads?.[seat] !== undefined && { pad: options.pads[seat]! })
    }))

  const points = () => own.filter(action => seats.some((_, seat) =>
    sourcesOf(action, seat, bindings).some(({ _tag }) => _tag === "PointerDown"))).map(({ id }) => id)
  let pointed = points()

  return {
    seats,
    drives: code => seats.some((_, seat) => own.some(action => sourcesOf(action, seat, bindings).some(source =>
      source._tag === "Key" ? source.code === code
        : source._tag === "Keys" && (source.negative === code || source.positive === code)))),
    pointed: () => pointed,
    listening,
    frames(pads) {
      const waiting = listening()
      const frames: Record<string, Frame> = {}
      for (const [seat, station] of seats.entries()) {
        const frame = station.sample(pads)
        frames[String(seat)] = answered.delete(seat) || waiting?.seat === seat ? neutral : frame
      }
      return frames
    },
    refresh() {
      const now = changed()
      if (now === bindings) return
      bindings = now
      pointed = points()
      for (const seat of seats) seat.rebind(bindings)
    },
    tap(seat, source) {
      const waiting = listening()
      if (!waiting || waiting.seat !== seat) return false
      answered.add(seat)
      rebind(seat, { action: waiting.action, sources: [source as Source], seat })
      return true
    }
  }
}
