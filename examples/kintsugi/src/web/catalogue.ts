import { gaits, type MoveId } from "../fight/moves.ts"
import type { Level, Look } from "../fight/model.ts"
import type { Mode } from "../game/menu.ts"

/** What the printed page says about each fighter. */
export interface Entry {
  readonly name: string
  readonly kanji: string
  readonly epithet: string
  readonly body: string
  readonly nature: string
  /** 1 to 5: speed, strength and reach. */
  readonly traits: readonly [speed: number, strength: number, reach: number]
  /** Upright, in centimetres. */
  readonly height: number
  readonly moves: Readonly<Record<MoveId, string>>
}

export const entries: readonly [Entry, Entry] = [
  {
    name: "Sagi", kanji: "鷺", epithet: "The heron",
    body: "White porcelain, cobalt brushwork, red silk cords.",
    nature: "Quick hands and long legs. Wins with a hundred small cracks.",
    traits: [5, 2, 4], height: Math.round(gaits[0].height * 100),
    moves: {
      jab: "Three feathers", cross: "Second feather", kick: "Third feather", low: "Reed cutter", palm: "Open palm",
      overhead: "Falling heel", launcher: "Wingbeat", airLight: "Glide", airHeavy: "Split wing", wave: "Crescent glaze",
      rush: "Running water", rise: "Heron rising", dive: "Fishing dive", grab: "Cord throw", art: "Winter flock"
    }
  },
  {
    name: "Tetsu", kanji: "鉄", epithet: "The iron kettle",
    body: "Black raku, red lacquer, gold. Horns of the oni.",
    nature: "Slow to move and hard to stop. Wins with three good blows.",
    traits: [2, 5, 3], height: Math.round(gaits[1].height * 100),
    moves: {
      jab: "Hammer count", cross: "Second hammer", kick: "Third hammer", low: "Low stamp", palm: "Anvil palm",
      overhead: "Falling gate", launcher: "Lifting the lid", airLight: "Elbow drop", airHeavy: "Dropped anvil",
      wave: "Breaking floor", rush: "Horn charge", rise: "Steam column", dive: "Fallen bell", grab: "Furnace door",
      art: "Three strokes of the bell"
    }
  }
]

/** Who stands on which side. */
export const seats: Readonly<Record<Mode, readonly [string, string]>> = {
  cpu: ["You", "The machine"],
  versus: ["Player one", "Player two"],
  training: ["You", "Your partner"],
  link: ["You", "The far end"]
}
/** A fighter with whose it is, such as "Your Sagi" or "The machine’s Tetsu". */
export function ownedName(mode: Mode, seat: Look, look: Look) {
  const who = seats[mode][seat]
  return `${who === "You" ? "Your" : `${who}’s`} ${entries[look].name}`
}
/** What a fighter is called. The name alone cannot tell two of the same apart. */
export const nameOf = (mode: Mode, looks: readonly [Look, Look], seat: Look) =>
  looks[0] === looks[1] ? ownedName(mode, seat, looks[seat]) : entries[looks[seat]].name

export const numerals = ["一", "二", "三"] as const
export const ordinals = ["one", "two", "three"] as const

export const modes: Readonly<Record<Mode, { readonly title: string; readonly line: string }>> = {
  cpu: { title: "Versus CPU", line: "Fight the machine, as gently or as badly as you like." },
  versus: { title: "Two players", line: "Share a keyboard or bring two gamepads." },
  training: { title: "Training", line: "A patient rival, with hit boxes and frame data." },
  link: {
    title: "Rollback lab", line: "Play a rival across a slow, pretend network and watch the duel correct itself."
  }
}
export const levels: Readonly<Record<Level, string>> = { 0: "Apprentice", 1: "Artisan", 2: "Master" }

/** How a move is asked for. Arrows are drawn as if the rival stood on the right. */
export const commands: readonly { readonly id: MoveId; readonly input: string; readonly note?: string }[] = [
  { id: "jab", input: "Light, Light, Light" },
  { id: "low", input: "↓ Light", note: "Guard low" },
  { id: "palm", input: "Heavy" },
  { id: "overhead", input: "→ Heavy", note: "Guard high" },
  { id: "launcher", input: "↓ Heavy", note: "Lifts" },
  { id: "airLight", input: "Light in the air", note: "Guard high" },
  { id: "airHeavy", input: "Heavy in the air", note: "Guard high" },
  { id: "wave", input: "Special" },
  { id: "rush", input: "→ Special" },
  { id: "rise", input: "↓ Special" },
  { id: "dive", input: "Special in the air", note: "Guard high" },
  { id: "grab", input: "Grab", note: "Cannot be guarded" },
  { id: "art", input: "Art", note: "Takes all three bars" }
]
