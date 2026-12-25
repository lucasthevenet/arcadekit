import { Input } from "arcadekit"
import { Duelist } from "../fight/controls.ts"
import type { H } from "./ink.ts"

const words: Readonly<Record<string, string>> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc",
  Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]"
}
const caps = (code: string) => words[code] ?? code.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num ")
const pads: Readonly<Record<number, string>> = {
  0: "A", 1: "B", 2: "X", 3: "Y", 4: "LB", 5: "RB", 6: "LT", 7: "RT", 8: "Back", 9: "Start",
  12: "↑", 13: "↓", 14: "←", 15: "→"
}

/** One key cap. The arrows are drawn, because the text face has only two of the four. */
export function cap(h: H, text: string) {
  const turn = { "→": 0, "↓": 90, "←": 180, "↑": 270 }[text]
  if (turn === undefined) return h.kbd(text)
  return h.kbd.attr("aria-label", { 0: "right", 90: "down", 180: "left", 270: "up" }[turn]!).children(
    h.svg.attrs({ viewBox: "0 0 16 16", "aria-hidden": "true", style: `transform:rotate(${turn}deg)` }).children(
      h.path.attr("d", "M2 8h11M8.5 3.5 13 8l-4.5 4.5")
    )
  )
}

/** A row of the table: what the hands do, and every action that does it. */
interface Deed {
  readonly name: string
  readonly actions: readonly Input.Action[]
  readonly note?: string
  /** Where the stick goes for it. */
  readonly stick?: string
}
export const deeds: readonly Deed[] = [
  {
    name: "Walk", actions: [Duelist.Move, Duelist.Left, Duelist.Right], stick: "Stick",
    note: "Away from the rival guards. Tap twice to dash."
  },
  { name: "Jump", actions: [Duelist.Lean, Duelist.Up], stick: "Stick ↑" },
  { name: "Crouch", actions: [Duelist.Lean, Duelist.Down], stick: "Stick ↓" },
  { name: "Light", actions: [Duelist.Light] },
  { name: "Heavy", actions: [Duelist.Heavy] },
  { name: "Special", actions: [Duelist.Special] },
  { name: "Mend", actions: [Duelist.Mend], note: "Tap it as a blow lands to parry." },
  { name: "Grab", actions: [Duelist.Grab] },
  { name: "Art", actions: [Duelist.Art] },
  { name: "Dash", actions: [Duelist.Dash] }
]

/** What does a deed for a seat, as the player has bound it. */
export const keysOf = ({ actions, stick }: Deed, { sources }: Input.Bound, seat: number, device: "keyboard" | "pad") =>
  actions.flatMap(action => sources(seat, action)).flatMap(source => {
    switch (source._tag) {
      case "Key":
        return device === "keyboard" ? [caps(source.code)] : []
      case "Keys":
        return device === "keyboard" ? [caps(source.negative), caps(source.positive)] : []
      case "Pad":
        return device === "pad" ? [pads[source.button] ?? String(source.button)] : []
      case "PadAxis":
        return device === "pad" && stick ? [stick] : []
      // Fingers have their own picture of the controls.
      case "Pointer":
      case "PointerDown":
      case "Wheel":
        return []
      default:
        return source satisfies never
    }
  })
