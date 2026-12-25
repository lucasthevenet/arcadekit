import type { Input } from "arcadekit"

const cell = (column: number, row: number): Input.Zone =>
  ({ x: 0.655 + column * 0.082, y: 0.52 + row * 0.23, width: 0.082, height: 0.23 })

/** Where the thumbs go on a phone. The left one walks by sliding, jumps from the top and crouches from the bottom. */
export const stick: Input.Zone = { x: 0.02, y: 0.44, width: 0.25, height: 0.54 }
const third = stick.height / 3
export const [top, bottom] = [{ ...stick, height: third }, { ...stick, y: stick.y + 2 * third, height: third }]

/** The buttons for the right thumb, each named after its action. */
export const thumbs = {
  Grab: cell(0.5, 0), Dash: cell(1.5, 0), Art: cell(2.5, 0),
  Light: cell(0, 1), Heavy: cell(1, 1), Special: cell(2, 1), Mend: cell(3, 1)
} as const
