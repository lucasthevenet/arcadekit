import type { H } from "./ink.ts"

/** How a duel across the network is doing. The page measures it and the lab shows it. */
export interface LinkStats {
  /** There and back, in milliseconds, as the packets of the last moments felt it. */
  readonly ping: number
  /** Ticks this machine shows before the referee has confirmed them. */
  readonly ahead: number
  /** How often ticks were fought again, because a guess about the far end was wrong. */
  readonly rollbacks: number
  /** How many of all the ticks were guessed wrong. */
  readonly wrong: number
}

/** The state of the pretend network, under the clock. */
export function linkPanel(h: H, stats: LinkStats | undefined) {
  const row = (label: string, value: string) => h.div(h.dt(label), h.dd(value))
  if (!stats) return null
  return h.dl.class("link").children(
    row("Ping", `${Math.round(stats.ping)} ms`), row("Ahead", `${stats.ahead} ticks`),
    row("Rolled back", `${stats.rollbacks} times`), row("Guessed wrong", `${stats.wrong} ticks`)
  )
}
