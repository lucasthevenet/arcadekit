import { Input } from "arcadekit"
import { bottom, stick, thumbs, top } from "./thumbs.ts"

type PadButton = Parameters<typeof Input.pad>[0]
/**
 * A button for both seats: the key of seat 0 and its place on a touchscreen, then the keys of seat 1. Everybody's pad
 * has the same layout.
 */
const button = (pad: PadButton, key: string, zone: Input.Zone, ...rival: readonly string[]) =>
  Input.button([Input.key(key), Input.pad(pad), Input.press({ device: "touch", zone })], {
    seats: { 1: [...rival.map(Input.key), Input.pad(pad)] }
  })
/** One step makes a stick count from halfway out. A worn one stays at rest, and a corner is both directions. */
const lean = Input.padAxis("LeftX")

/**
 * What a duellist's hands can do. Seat 0 has the left of the keyboard and seat 1 the right, with a second set of keys
 * for a keyboard without a number pad. Against the CPU both sets belong to the one who plays. On a touchscreen seat 0
 * plays with its thumbs.
 */
export const Duelist = Input.actions("Duelist", {
  Move: Input.axis([Input.keys("KeyA", "KeyD"), lean, Input.pointer("x", { zone: stick, hover: false })], {
    steps: 1, seats: { 1: [Input.keys("ArrowLeft", "ArrowRight"), lean] }
  }),
  Up: button("Up", "KeyW", top, "ArrowUp"),
  Down: button("Down", "KeyS", bottom, "ArrowDown"),
  /** The rest of the D-pad, and the rest of the stick. A thumb does everything with one or the other. */
  Left: Input.button([Input.pad("Left")]),
  Right: Input.button([Input.pad("Right")]),
  Lean: Input.axis([Input.padAxis("LeftY")], { steps: 1 }),
  Light: button("West", "KeyJ", thumbs.Light, "Numpad4", "Comma"),
  Heavy: button("North", "KeyK", thumbs.Heavy, "Numpad5", "Period"),
  Special: button("East", "KeyL", thumbs.Special, "Numpad6", "Slash"),
  Mend: button("South", "KeyI", thumbs.Mend, "Numpad8", "Quote"),
  Grab: button("LeftBumper", "KeyU", thumbs.Grab, "Numpad7", "Semicolon"),
  Art: button("RightTrigger", "KeyO", thumbs.Art, "Numpad9", "BracketLeft"),
  Dash: button("RightBumper", "Space", thumbs.Dash, "Numpad0", "BracketRight")
})

/**
 * One tick of a duellist's controls as an integer. The low bits say what is held; the same bits shifted by
 * `pressedShift` say what went down on this tick. The CPU produces the same number, so the rules cannot tell them
 * apart.
 */
export const Bit = {
  Left: 1, Right: 2, Up: 4, Down: 8, Light: 16, Heavy: 32, Special: 64, Mend: 128, Grab: 256, Art: 512, Dash: 1024
} as const
export type Pad = number
const pressedShift = 11
export const held = (pad: Pad, bit: number) => (pad & bit) !== 0
export const pressed = (pad: Pad, bit: number) => (pad & (bit << pressedShift)) !== 0
/** Combine what is held now with what was held on the tick before. */
export const edges = (now: number, before: number): Pad => now | (now & ~before) << pressedShift

const sideways = Bit.Left | Bit.Right
/** What two pairs of hands hold together. Left and right at once undo each other, or they would guard both sides. */
export const together = (one: number, two: number) => {
  const all = one | two
  return (all & sideways) === sideways ? all & ~sideways : all
}
