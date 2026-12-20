import * as Context from "effect/Context"
import type { GamepadState, Pointer } from "./controller.js"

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
