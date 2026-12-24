import { Input } from "arcadekit"
import { Duelist } from "../fight/controls.ts"
import type { H } from "./ink.ts"

const words: Readonly<Record<string, string>> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space", Enter: "Enter", Escape: "Esc"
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

type Bound = Input.Bound
/** The caps that drive an action for a seat, as the player has bound them. */
export const capsOf = (h: H, { sources }: Bound, seat: number, action: Input.Action, device: "keyboard" | "pad") =>
  sources(seat, action).flatMap(source => {
    switch (source._tag) {
      case "Key":
        return device === "keyboard" ? [cap(h, caps(source.code))] : []
      case "Keys":
        return device === "keyboard" ? [cap(h, caps(source.negative)), cap(h, caps(source.positive))] : []
      case "Pad":
        return device === "pad" ? [cap(h, pads[source.button] ?? String(source.button))] : []
      case "PadAxis":
        return device === "pad" ? [cap(h, "Stick")] : []
      default:
        return []
    }
  })

export const deeds: readonly { readonly action: Input.Action; readonly name: string; readonly note: string }[] = [
  { action: Duelist.Move, name: "Walk", note: "Away from the rival guards. Tap twice to dash." },
  { action: Duelist.Up, name: "Jump", note: "" },
  { action: Duelist.Down, name: "Crouch", note: "" },
  { action: Duelist.Light, name: "Light", note: "" },
  { action: Duelist.Heavy, name: "Heavy", note: "" },
  { action: Duelist.Special, name: "Special", note: "" },
  { action: Duelist.Mend, name: "Mend", note: "Tap it as a blow lands to parry." },
  { action: Duelist.Grab, name: "Grab", note: "" },
  { action: Duelist.Art, name: "Art", note: "" },
  { action: Duelist.Dash, name: "Dash", note: "" }
]
