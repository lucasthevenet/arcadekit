/**
 * The stations of one machine: a sampler per seat, the bindings they read, and the rebinding handshake.
 *
 * The browser host puts real devices in front of these; a story drives them directly. Both see the same frames,
 * which is why a story that taps a physical button exercises the routing a player would.
 */
import type { Binding, ButtonSource, Source } from "../../input/actions.js"
import { key as keyOf, pad as padOf } from "../../input/actions.js"
import type { Action, Group } from "../../input/actions.js"
import { type Frame, neutral } from "../../input/frame.js"
import { Rebind } from "../../input/rebinding.js"
import { type Sampler, sampler } from "../../input/sampler.js"
import type { GamepadState } from "../../input/controller.js"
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
  /** Rebuild the samplers when a rebind changed what they read. */
  readonly refresh: () => void
  /** Hand a physical button to a seat: its next binding while it listens, nothing otherwise. */
  readonly tap: (seat: number, source: ButtonSource) => boolean
  /** Which seat waits for a binding, if one does. */
  readonly listening: () => { readonly seat: number; readonly action: string } | null
  /** The path of the built-in bindings scene the host mounted above the root. */
  readonly path: string
}

interface Bound {
  readonly listening: { readonly seat: number; readonly action: string } | null
  readonly sources: readonly Binding[]
}

/** The first pad button that is down, for a seat waiting for one. */
export const padDown = (pads: readonly (GamepadState | null)[], slot = 0) => {
  const found = pads[slot]?.buttons.findIndex(button => button.pressed || button.value > 0.5) ?? -1
  return found < 0 ? undefined : padOf(found as never)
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
  const made = (bindings: readonly Binding[]) =>
    Array.from({ length: count }, (_, seat) =>
      sampler({
        actions: own,
        seat,
        bindings,
        ...(options.pads?.[seat] !== undefined && { pad: options.pads[seat]! })
      }))

  let bindings = model()?.sources ?? []
  let seats = made(bindings)

  return {
    path,
    get seats() { return seats },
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
      seats = made(bindings)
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
