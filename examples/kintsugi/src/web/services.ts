import { Effect } from "effect"
import { defaults, type Services } from "../game/game.ts"

export const services = Effect.sync((): Services => ({
  settings: defaults,
  wins: 0,
  save: () => Effect.void,
  mix: () => Effect.void,
  music: () => Effect.void,
  strike: () => Effect.void,
  call: () => Effect.void
}))
