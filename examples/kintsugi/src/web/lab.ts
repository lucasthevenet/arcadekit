import type { H } from "./ink.ts"

/** How a duel across the network is doing. The page measures it and the lab shows it. */
export interface LinkStats {
  /** There and back, in milliseconds. */
  readonly ping: number
  /** Ticks this machine shows before the far end has confirmed them. */
  readonly ahead: number
  /** How often the duel was corrected, and how many ticks it took back the last time. */
  readonly rollbacks: number
  readonly depth: number
}

/** The state of the pretend network, under the clock. */
export function linkPanel(h: H, stats: LinkStats | undefined, delay: number) {
  const row = (label: string, value: string) => h.div(h.dt(label), h.dd(value))
  return h.dl.class("link").children(
    row("Each way", `${Math.round(delay * 1000 / 60)} ms`),
    ...stats ? [
      row("Ping", `${Math.round(stats.ping)} ms`), row("Ahead", `${stats.ahead} ticks`),
      row("Rollbacks", `${stats.rollbacks}`), row("Last one", `${stats.depth} ticks`)
    ] : []
  )
}
