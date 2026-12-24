import { type DuelState, maxHealth, roundsToWin } from "../fight/model.ts"

/** How hot the fight is: 0 waits, 1 fights, 2 is about to break. */
export type Heat = 0 | 1 | 2
export function heat({ fighters: [a, b], phase }: DuelState): Heat {
  if (phase !== "fight") return phase === "ready" ? 1 : 0
  const last = a.wins + 1 === roundsToWin && b.wins + 1 === roundsToWin
  return Math.min(a.health, b.health) / maxHealth < (last ? 0.55 : 0.32) ? 2 : 1
}

/** Loops, with their length in seconds. The layers of the duel are one piece and always start together. */
export const loops = {
  title: 72,
  "duel-calm": 75,
  "duel-fight": 75,
  "duel-danger": 75,
  wind: 16,
  night: 16,
  rain: 16
} as const
export type Loop = keyof typeof loops
export type Piece = "title" | "duel"
export const layers = { title: ["title"], duel: ["duel-calm", "duel-fight", "duel-danger"] } as const satisfies Record<
  Piece,
  readonly Loop[]
>
/** The gain of each layer of a piece. */
export function score(piece: Piece, heat: Heat, hush: boolean): readonly number[] {
  switch (piece) {
    case "title":
      return [hush ? 0.6 : 1.5]
    case "duel":
      return hush ? [0.45, 0, 0] : [heat === 0 ? 1 : 0.9, heat === 0 ? 0 : 1, heat === 2 ? 1 : 0]
    default:
      return piece satisfies never
  }
}

/** The weather of each round, and what it is made of. */
export type Place = "dusk" | "night" | "storm"
export const places: readonly Place[] = ["dusk", "night", "storm"]
export const placeOf = (round: number) => places[Math.max(1, Math.min(places.length, round)) - 1]!
export const beds = {
  dusk: { wind: 0.8, night: 0, rain: 0 },
  night: { wind: 0, night: 1, rain: 0 },
  storm: { wind: 0.7, night: 0, rain: 1 }
} as const satisfies Record<Place, Partial<Record<Loop, number>>>
