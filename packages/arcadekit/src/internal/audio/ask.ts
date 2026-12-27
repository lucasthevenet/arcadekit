/** How everything that is heard asks a page, and what it refuses. */
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Bound } from "../../browser/Renderer.js"
import { confirmed } from "../../Node.js"
import { type Live, pathOf, type Run } from "../node/tree.js"
import { followedOf } from "../page/follow.js"
import type { Compressor, Look } from "./device.js"

/** The largest 32-bit float. A device keeps its values as such and refuses larger ones. */
const largest = 2 ** 128 - 2 ** 104

export function checked(name: string, value: number, min: number, max = largest) {
  if (!(value >= min && value <= max)) {
    throw new RangeError(`\`${name}\` is ${value}, and has to be ${max === largest ? `${min} or more` : `from ${min} to ${max}`}`)
  }
  return value
}
export const gainOf = (gain: number) => checked("gain", gain, 0)
export const cutoffOf = (lowpass: number) => checked("lowpass", lowpass, 10)
/** What a voice is told, once it is known that a device can do it. */
export function looking(rate: number, look: Look): Look {
  checked("rate", rate, 1e-6)
  checked("pan", look.pan, -1, 1)
  if (look.lowpass !== undefined) cutoffOf(look.lowpass)
  return look
}
/** Why a node cannot be heard. */
export const guessed = (node: Live, how = "is there") => new TypeError(`${pathOf(node)} ${how} because of something that was only predicted, ` +
  "so it could be heard for a tick that never was. Go by `.confirmed` or `Node.confirmed`")
export const secondsOf = (name: string, input: Duration.Input, max?: number) => checked(name, Duration.toSeconds(Duration.fromInputUnsafe(input)), 0, max)
/** What a device is told of a compressor, with the times in seconds. */
export const compressing = ({ threshold = -24, knee = 30, ratio = 12, attack = "3 millis", release = "250 millis" }: Compressor) => ({
  threshold: checked("threshold", threshold, -100, 0), knee: checked("knee", knee, 0, 40), ratio: checked("ratio", ratio, 1, 20),
  attack: secondsOf("attack", attack, 1), release: secondsOf("release", release, 1)
})

/**
 * The answer of the tick that every machine agrees on. While it has none, because the game node is not in that tick, the
 * last one holds.
 */
export function surely<A>(value: Bound<A>, first: A): Run<A> {
  if (!Effect.isEffect(value)) return Effect.succeed(value as A)
  let last = first
  return Effect.map(confirmed(value) as Run<A | undefined>, now => last = now === undefined ? last : now)
}

/** Which node it is, as seen from the one that follows a game node. */
export const pathIn = (node: Live): string => followedOf(node) ? "" : `${pathIn(node.parent!)}/${node.name}`
