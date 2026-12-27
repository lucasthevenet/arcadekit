/** What a frame of a sampler holds for one action. A game never sees a frame, so the library has no word for this. */
import type { Input } from "arcadekit"

export function read(frame: Input.Frame, action: Input.Action<string, Input.Axis>): number
export function read(frame: Input.Frame, action: Input.Action<string, Input.Button>): boolean
export function read(frame: Input.Frame, action: Input.Action): number | boolean {
  const value = frame.actions[action.id]
  // A tap shorter than a tick is down for a part of it.
  if (action.control._tag === "Button") return typeof value === "object" && "held" in value && (value.held || value.pressed)
  return typeof value === "number" ? value : 0
}

export const pressed = (frame: Input.Frame, action: Input.Action<string, Input.Button>): boolean => {
  const value = frame.actions[action.id]
  return typeof value === "object" && "pressed" in value && value.pressed
}
