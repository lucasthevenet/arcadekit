import { Input } from "arcadekit"

/** What a duellist's hands can do. Seat 0 has the left of the keyboard, or all of it alone; seat 1 has the right. */
export const Duelist = Input.actions("Duelist", {
  Move: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.35 })], {
    steps: 1,
    seats: { 1: [Input.keys("ArrowLeft", "ArrowRight"), Input.padAxis("LeftX", { deadZone: 0.35 })] }
  }),
  Up: Input.button([Input.key("KeyW"), Input.pad("Up")], { seats: { 1: [Input.key("ArrowUp"), Input.pad("Up")] } }),
  Down: Input.button([Input.key("KeyS"), Input.pad("Down")], { seats: { 1: [Input.key("ArrowDown"), Input.pad("Down")] } }),
  Light: Input.button([Input.key("KeyJ"), Input.pad("West")], { seats: { 1: [Input.key("Numpad4"), Input.pad("West")] } }),
  Heavy: Input.button([Input.key("KeyK"), Input.pad("North")], { seats: { 1: [Input.key("Numpad5"), Input.pad("North")] } }),
  Special: Input.button([Input.key("KeyL"), Input.pad("East")], { seats: { 1: [Input.key("Numpad6"), Input.pad("East")] } }),
  Mend: Input.button([Input.key("KeyI"), Input.pad("South")], { seats: { 1: [Input.key("Numpad8"), Input.pad("South")] } }),
  Grab: Input.button([Input.key("KeyU"), Input.pad("LeftBumper")], { seats: { 1: [Input.key("Numpad7"), Input.pad("LeftBumper")] } }),
  Art: Input.button([Input.key("KeyO"), Input.pad("RightTrigger")], { seats: { 1: [Input.key("Numpad9"), Input.pad("RightTrigger")] } }),
  Dash: Input.button([Input.key("Space"), Input.pad("RightBumper")], { seats: { 1: [Input.key("Numpad0"), Input.pad("RightBumper")] } })
})

/**
 * One tick of a duellist's controls as an integer. The low bits say what is held; the same bits shifted by `pressed`
 * say what went down on this tick. The CPU produces the same number, so the rules cannot tell them apart.
 */
export const Bit = {
  Left: 1, Right: 2, Up: 4, Down: 8, Light: 16, Heavy: 32, Special: 64, Mend: 128, Grab: 256, Art: 512, Dash: 1024
} as const
export type Pad = number
export const held = (pad: Pad, bit: number) => (pad & bit) !== 0
export const pressedShift = 11
export const pressed = (pad: Pad, bit: number) => (pad & (bit << pressedShift)) !== 0
/** Combine what is held now with what was held on the tick before. */
export const edges = (now: number, before: number): Pad => {
  const down = now & 0x7ff
  return down | ((down & ~before) << pressedShift)
}
