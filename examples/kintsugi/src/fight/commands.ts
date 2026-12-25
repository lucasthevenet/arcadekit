import { airborne, sideOf, type Body } from "./bout.ts"
import { Bit, held, pressed, type Pad } from "./controls.ts"
import type { Fighter } from "./model.ts"
import { moves, type MoveId } from "./moves.ts"

/** Ticks a press is remembered, and how soon a second tap of a direction has to follow the first to make a dash. */
const memory = 6
const tapping = 12
const buttons = [Bit.Art, Bit.Grab, Bit.Special, Bit.Heavy, Bit.Light, Bit.Mend, Bit.Dash] as const
const ways = Bit.Left | Bit.Right | Bit.Down

/** Remember what was pressed. It also runs while a blow is frozen, so a string can be tapped in during it. */
export function listen(f: Body, pad: Pad, frozen: boolean) {
  if (!frozen) {
    if (f.buffer.ticks > 0) f.buffer = { ...f.buffer, ticks: f.buffer.ticks - 1 }
    if (f.tap.ticks > 0) f.tap = { ...f.tap, ticks: f.tap.ticks - 1 }
  }
  const way = pad & ways
  for (const bit of [Bit.Left, Bit.Right]) {
    if (!pressed(pad, bit)) continue
    if (f.tap.ticks > 0 && f.tap.bit === bit) {
      f.tap = { bit: 0, ticks: 0 }
      f.buffer = { bit: Bit.Dash, ticks: memory, way: bit }
    } else {
      f.tap = { bit, ticks: tapping }
    }
  }
  const bit = buttons.find(button => pressed(pad, button))
  if (bit !== undefined) f.buffer = { bit, ticks: memory, way }
}
export const forget = (f: Body) => {
  f.buffer = { bit: 0, ticks: 0, way: 0 }
}

export type Command = MoveId | "mend" | "dash" | "backdash"
const aloft: Readonly<Record<number, MoveId>> = {
  [Bit.Light]: "airLight", [Bit.Heavy]: "airHeavy", [Bit.Special]: "dive"
}
const afford = (f: Fighter, id: MoveId) => f.gold >= moves[f.look][id].cost

/** What the remembered button means for a fighter who stands, flies or attacks as this one does. */
export function command(f: Fighter, foe: Fighter): Command | undefined {
  const { bit, ticks, way } = f.buffer
  if (ticks === 0) return undefined
  if (airborne(f)) return aloft[bit]
  const side = sideOf(f, foe)
  const ahead = held(way, side === 1 ? Bit.Right : Bit.Left)
  const behind = held(way, side === 1 ? Bit.Left : Bit.Right)
  const down = held(way, Bit.Down)
  switch (bit) {
    case Bit.Light:
      if (down) return "low"
      if (f.contact === "none") return "jab"
      return f.action === "jab" || f.action === "low" ? "cross" : f.action === "cross" ? "kick" : "jab"
    case Bit.Heavy:
      return down ? "launcher" : ahead ? "overhead" : "palm"
    case Bit.Special:
      return down ? "rise" : ahead ? "rush" : "wave"
    case Bit.Grab:
      return "grab"
    case Bit.Art:
      return afford(f, "art") ? "art" : undefined
    case Bit.Mend:
      return "mend"
    case Bit.Dash:
      return behind ? "backdash" : "dash"
    default:
      return undefined
  }
}
