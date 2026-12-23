/**
 * The stations of one machine: a sampler per seat, the bindings they read, and the rebinding handshake.
 *
 * The browser host puts real devices in front of these; a story drives them directly. Both see the same frames,
 * which is why a story that taps a physical button exercises the routing a player would.
 */
import type { Binding, ButtonSource, Source } from "../../input/actions.js"
import { key as keyOf, pad as padOf, sourcesOf } from "../../input/actions.js"
import type { Action, Group } from "../../input/actions.js"
import { type Frame, neutral } from "../../input/frame.js"
import { Rebind } from "../../input/rebinding.js"
import { type Sampler, sampler } from "../../input/sampler.js"
import type { GamepadState } from "../../input/Devices.js"
import type { Shell } from "./local.js"

export interface Options {
  /** Stations on this machine. */
  readonly seats?: number
  /** The declarations every seat samples, as groups from `actions` or as single actions. */
  readonly actions?: readonly (Action | Group)[]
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
  /** Which seat waits for a binding, if one does. */
  readonly listening: () => { readonly seat: number; readonly action: string } | null
  /** The path of the built-in bindings scene the host mounted above the root. */
  readonly path: string
}

interface Bound {
  readonly listening: { readonly seat: number; readonly action: string } | null
  readonly sources: readonly Binding[]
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

/** The actions a host samples, flattened out of the groups it was given, in declaration order. */
export const declared = (actions: readonly (Action | Group)[] = []): readonly Action[] =>
  actions.flatMap(entry => "id" in entry ? [entry as Action] : Object.values(entry as Group))

export function stations(tree: Pick<Shell, "snapshots" | "raise">, options: Options = {}): Stations {
  const count = options.seats ?? 1
  const own = declared(options.actions)
  const path = [...tree.snapshots().keys()].find(at => at.endsWith("/Bindings"))
  if (path === undefined) throw new TypeError("The host did not mount Bindings above the root")
  const model = () => tree.snapshots().get(path)?.model as Bound | undefined
  let bindings = model()?.sources ?? []
  const seats = Array.from({ length: count }, (_, seat) =>
    sampler({
      actions: own,
      seat,
      bindings,
      ...(options.pads?.[seat] !== undefined && { pad: options.pads[seat]! })
    }))

  return {
    path,
    seats,
    drives: code => seats.some((_, seat) => own.some(action => sourcesOf(action, seat, bindings).some(source =>
      source._tag === "Key" ? source.code === code
        : source._tag === "Keys" && (source.negative === code || source.positive === code)))),
    listening: () => model()?.listening ?? null,
    frames(pads) {
      const waiting = model()?.listening
      const frames: Record<string, Frame> = {}
      for (const [seat, station] of seats.entries()) {
        const frame = station.sample(pads)
        frames[String(seat)] = waiting?.seat === seat ? neutral : frame
      }
      return frames
    },
    refresh() {
      const now = model()?.sources ?? bindings
      if (now === bindings) return
      bindings = now
      for (const seat of seats) seat.rebind(bindings)
    },
    tap(seat, source) {
      const waiting = model()?.listening
      if (!waiting || waiting.seat !== seat) return false
      tree.raise({
        path,
        seat,
        message: new Rebind({ seat, binding: { action: waiting.action, sources: [source as Source], seat } })
      })
      return true
    }
  }
}
