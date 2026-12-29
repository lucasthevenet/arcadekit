/** What an event of a device did through a view or a control, on its way into the frame of its player. */
import { type Act, type Frame, raise } from "../../input/frame.js"
import { freeze } from "../data.js"
import { down, isPress } from "../input.js"
import { acting, said } from "../said.js"

/** Add it to a frame, this many ticks before the end of the tick. Of two presses of one button the first one counts. */
export function raiseAt(frame: Frame, act: Act, ago: number): Frame {
  const one = acting(act)
  if (said in one) return raise(frame, act)
  const now = frame.actions[one.id], held = isPress(now) && now.held, press = down(held, ago)
  const first = isPress(now) && now.pressed && (now.ago ?? 0) >= (press.ago ?? 0) ? now : press
  return freeze({ ...frame, actions: { ...frame.actions, [one.id]: first } })
}
