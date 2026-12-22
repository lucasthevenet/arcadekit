/** The positions of the standard gamepad layout, by name. Sony, Nintendo and Microsoft print different labels on them. */
export type PadButton = "South" | "East" | "West" | "North" | "LeftBumper" | "RightBumper" | "LeftTrigger" | "RightTrigger"
  | "Select" | "Start" | "LeftStick" | "RightStick" | "Up" | "Down" | "Left" | "Right" | "Home"
export type PadAxis = "LeftX" | "LeftY" | "RightX" | "RightY"
const buttonsByName: Record<PadButton, number> = {
  South: 0, East: 1, West: 2, North: 3, LeftBumper: 4, RightBumper: 5, LeftTrigger: 6, RightTrigger: 7,
  Select: 8, Start: 9, LeftStick: 10, RightStick: 11, Up: 12, Down: 13, Left: 14, Right: 15, Home: 16
}
const axesByName: Record<PadAxis, number> = { LeftX: 0, LeftY: 1, RightX: 2, RightY: 3 }

function index(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("Invalid gamepad index")
  return value
}

export const buttonIndex = (button: PadButton | number) =>
  index(typeof button === "number" ? button : buttonsByName[button])
export const axisIndex = (axis: PadAxis | number) => index(typeof axis === "number" ? axis : axesByName[axis])
