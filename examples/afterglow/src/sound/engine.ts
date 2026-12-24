/** The sounds that never stop. They start with the first key or touch, and the race only turns them up and down. */
import { Context, Effect, Layer } from "effect"
import { type Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { afterburner, gears, rival } from "./score.ts"

/** How the engine should sound now. All but `pan` run from 0 to 1, or a little past it. */
export interface Hum {
  readonly volume: number
  readonly speed: number
  readonly burn: number
  /** The nearest rival: how close it is, and on which side from -1 to 1. */
  readonly near: number
  readonly pan: number
}

export class Engine extends Context.Service<Engine, {
  readonly hum: (now: Hum) => Effect.Effect<void>
}>()("afterglow/Engine") {}

const start = (clip: Audio.Clip) => Audio.play(clip, { bus: "engine", gain: 0, loop: true, priority: 10 })
const slide = 110

/** Open the engine once `unlocked` completes, because no browser plays a sound before the player has touched the page. */
export const layer = (
  unlocked: Effect.Effect<void>
): Layer.Layer<Engine, never, Audio.Mixer | Asset.Store> => Layer.effect(Engine, Effect.gen(function*() {
  let hum: (now: Hum) => Effect.Effect<void> = () => Effect.void
  const open = Effect.gen(function*() {
    const turning = yield* Effect.forEach(gears, start)
    const [burning, passing] = yield* Effect.all([start(afterburner), start(rival)])
    hum = ({ volume, speed, burn, near, pan }) => {
      const gear = Math.min(speed, 1.45) / 1.45 * (gears.length - 1)
      return Effect.all([
        ...turning.map((voice, i) => voice.fade(Math.sqrt(Math.max(0, 1 - Math.abs(gear - i))) * volume * 0.5, slide)),
        burning.fade(burn * volume * 0.6, slide),
        passing.fade(near * volume * 0.5, slide),
        passing.pan(pan)
      ], { discard: true })
    }
  })
  yield* Effect.forkScoped(Effect.catch(Effect.andThen(unlocked, open), Effect.logWarning))
  return Engine.of({ hum: now => hum(now) })
}))
