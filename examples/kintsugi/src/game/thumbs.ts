import { Input } from "arcadekit"
import { Duelist } from "../fight/controls.ts"

/** A part of the screen, in fractions from the top left. */
interface Zone {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
const cell = (column: number, row: number): Zone =>
  ({ x: 0.655 + column * 0.082, y: 0.52 + row * 0.23, width: 0.082, height: 0.23 })

/** Where the thumbs go on a phone. The left one walks by sliding, jumps from the top and crouches from the bottom. */
export const stick: Zone = { x: 0.02, y: 0.44, width: 0.25, height: 0.54 }
export const thumbs = [
  { action: Duelist.Grab, name: "Grab", zone: cell(0.5, 0) },
  { action: Duelist.Dash, name: "Dash", zone: cell(1.5, 0) },
  { action: Duelist.Art, name: "Art", zone: cell(2.5, 0) },
  { action: Duelist.Light, name: "Light", zone: cell(0, 1) },
  { action: Duelist.Heavy, name: "Heavy", zone: cell(1, 1) },
  { action: Duelist.Special, name: "Special", zone: cell(2, 1) },
  { action: Duelist.Mend, name: "Mend", zone: cell(3, 1) }
] as const

const touch = (zone: Zone) => Input.press({ device: "touch", zone })
const third = stick.height / 3
/**
 * Bindings for a first seat that plays with its thumbs. They are made at the first touch, because a zoned pointer axis
 * also follows a mouse at rest, and that would walk a fighter on every other machine.
 */
export const thumbBindings = [
  Input.bind(Duelist.Move, ...Duelist.Move.control.sources, Input.pointer("x", { zone: stick })),
  Input.bind(Duelist.Up, ...Duelist.Up.control.sources, touch({ ...stick, height: third })),
  Input.bind(Duelist.Down, ...Duelist.Down.control.sources, touch({ ...stick, y: stick.y + 2 * third, height: third })),
  ...thumbs.map(({ action, zone }) => Input.bind(action, ...action.control.sources, touch(zone)))
]
