import * as Duration from "effect/Duration"
import type { Tree } from "./tree.js"

/** A duration in ticks of this tree. Anything that takes time takes one tick or more. */
export function ticksIn({ dt }: Pick<Tree, "dt">, duration: Duration.Input): number {
  const ticks = Math.max(1, Math.round(Duration.toSeconds(Duration.fromInputUnsafe(duration)) / dt))
  if (!Number.isSafeInteger(ticks)) throw new RangeError("A timer needs an end")
  return ticks
}
