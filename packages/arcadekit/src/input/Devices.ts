import * as Context from "effect/Context"

export interface GamepadState {
  readonly connected?: boolean
  readonly axes: readonly number[]
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[]
}

/**
 * What a pointer does on the picture, a surface that a view draws. Where it is counts in fractions of the picture from the top
 * left, and beyond them for a drag that has left it. Movement and wheel distances are CSS pixels.
 */
export interface Pointer {
  readonly type: "down" | "move" | "up" | "cancel"
  readonly device: "mouse" | "pen" | "touch"
  readonly id: number
  readonly x: number
  readonly y: number
  readonly buttons: number
  readonly dx?: number
  readonly dy?: number
}

/** A mounted reader accepts ordered hardware observations without depending on the DOM. */
export interface Receiver {
  readonly key: (code: string, down: boolean) => void
  readonly pointer: (event: Pointer) => void
  readonly wheel: (x: number, y: number) => void
  readonly poll: (pads: readonly (GamepadState | null)[]) => void
  readonly clear: () => void
}

/** Device observations shared by the surfaces of one host. */
export class Devices extends Context.Service<Devices, {
  readonly listen: (receiver: Receiver, options?: { readonly gamepad: boolean }) => () => void
  readonly gamepads: () => readonly (GamepadState | null)[]
}>()("arcadekit/Input/Devices") {}
