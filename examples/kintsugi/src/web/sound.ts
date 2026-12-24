import { arena, type Impact, type Look } from "../fight/model.ts"
import { moves } from "../fight/moves.ts"
import type { Services } from "../game/game.ts"

/** How many takes there are of each sound. `scripts/audio` renders them to `public/audio/<sound>-<take>.mp3`. */
export const takes = {
  "porcelain-light": 5,
  "porcelain-heavy": 4,
  "raku-light": 5,
  "raku-heavy": 4,
  blow: 4,
  block: 5,
  parry: 4,
  clash: 3,
  throw: 3,
  launch: 3,
  burst: 3,
  break: 3,
  gather: 2,
  mend: 4,
  inhale: 3,
  "thunder-near": 3,
  "thunder-far": 3,
  "swoosh-light": 5,
  "swoosh-heavy": 4,
  dash: 4,
  land: 4,
  step: 6,
  "splash-small": 4,
  "splash-large": 4,
  select: 4,
  confirm: 3,
  back: 3,
  brush: 3,
  round: 3,
  fight: 3,
  ko: 3,
  victory: 3
} as const
export type Sound = keyof typeof takes
/** Blows are heard over steps, and steps never take a voice from a blow. */
export type Bus = "strikes" | "foley" | "calls" | "ambience"

export interface Cue {
  readonly sound: Sound
  /** From 1. */
  readonly take: number
  readonly bus: Bus
  readonly gain: number
  readonly rate: number
  readonly pan: number
  readonly priority: number
  /** Milliseconds to wait before it starts. */
  readonly after: number
}
/** Pulls the music and the weather down to `to` for `hold` milliseconds, then lets them come back. */
export interface Duck {
  readonly to: number
  readonly hold: number
}
export interface Reaction {
  readonly cues: readonly Cue[]
  readonly duck?: Duck
}

/** Limits for the mixer. When a bus is full, the oldest voice of the lowest priority makes room. */
export const mixer = {
  maxVoices: 48,
  maxPending: 48,
  buses: {
    strikes: { maxVoices: 18 },
    foley: { maxVoices: 10 },
    calls: { maxVoices: 6 },
    ambience: { maxVoices: 6 },
    music: { maxVoices: 8 }
  }
} as const

/** An even spread of 0..1 from an id, so that the same hit sounds the same on every machine and in every replay. */
export function chance(id: number, salt: number) {
  let h = Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export type Options = Partial<Omit<Cue, "sound" | "take">> & {
  /** How far the pitch may stray from `rate`. */
  readonly stray?: number
}
const order = Object.keys(takes)
export function cue(sound: Sound, id: number, x: number, options: Options = {}): Cue {
  const { bus = "strikes", gain = 1, rate = 1, priority = 1, after = 0, stray = 0.05 } = options
  const salt = order.indexOf(sound) * 3
  return {
    sound,
    bus,
    priority,
    after,
    take: 1 + Math.floor(chance(id, salt) * takes[sound]),
    gain: gain * (0.92 + 0.16 * chance(id, salt + 1)),
    rate: rate * (1 - stray + 2 * stray * chance(id, salt + 2)),
    pan: options.pan ?? Math.max(-1, Math.min(1, x / arena.half)) * 0.6
  }
}

export const ms = (ticks: number) => (ticks * 1000) / 60
/** Ticks the fight stands still for the flash of an Art, and for the last blow of a round. */
export const pauses = { art: 24, broken: 32 } as const
/** Porcelain rings a little higher under quick hands and lower under fists of iron. */
const hand = (by: Look) => (by === 0 ? 1.03 : 0.94)

/** Everything a strike of the fight sets off, from the clay that was struck to the water below it. */
export function react(impact: Impact, looks: readonly [Look, Look]): Reaction {
  const { by, id, kind, note, strength, x, y } = impact
  const attacker = looks[by]
  const victim = looks[by === 0 ? 1 : 0]
  const play = (sound: Sound, options?: Options) => cue(sound, id, x, options)
  const clay = (size: "light" | "heavy", options?: Options) =>
    play(victim === 0 ? `porcelain-${size}` : `raku-${size}`, {
      ...options,
      rate: (options?.rate ?? 1) * hand(attacker)
    })
  const wet = y < 0.45 ? [play("splash-small", { gain: 0.6 })] : []

  switch (kind) {
    case "hit":
      return {
        cues: [
          clay("light", { gain: 0.95, priority: 3 }),
          ...(note === "counter" || note === "punish" ? [play("clash", { gain: 0.45, rate: 1.12 })] : []),
          ...(note === "armour" ? [play("block", { gain: 0.9, rate: 0.8 })] : []),
          ...wet
        ]
      }
    case "heavy": {
      const cues = [
        clay("heavy", { gain: strength > 2 ? 1 : 0.85, rate: strength > 2 ? 0.95 : 1.04, priority: 5 }),
        ...(strength > 2 || note
          ? [play("blow", { gain: strength > 3 ? 1.1 : strength > 2 ? 0.95 : 0.6, priority: 4 })]
          : []),
        ...(note === "counter" ? [play("clash", { gain: 0.6, rate: 1.06 })] : []),
        ...(note === "armour" ? [play("block", { gain: 1, rate: 0.75 })] : []),
        ...(strength > 3 ? [clay("light", { gain: 0.6, after: 28 }), play("burst", { gain: 0.5, after: 12 })] : []),
        ...wet
      ]
      return strength > 2 ? { cues, duck: { to: strength > 3 ? 0.3 : 0.5, hold: strength > 3 ? 480 : 260 } } : { cues }
    }
    case "block": {
      const rate = victim === 0 ? 1.08 : 0.86
      return {
        cues: [
          play("block", { gain: 0.75 + 0.12 * strength, rate, priority: 2 }),
          ...(strength > 1 ? [play("blow", { gain: 0.22 * strength - 0.12, rate: 1.15 })] : []),
          ...wet
        ]
      }
    }
    case "parry":
      return { cues: [play("parry", { gain: 1, stray: 0, priority: 6 })], duck: { to: 0.45, hold: 520 } }
    case "throw":
      return { cues: [play("throw", { rate: hand(attacker), priority: 4 })] }
    case "clash":
      return note === "tech"
        ? {
            cues: [
              play("block", { rate: 1.1 }),
              play("clash", { gain: 0.6, priority: 3 }),
              play("dash", { gain: 0.6, after: 60 })
            ]
          }
        : {
            cues: [play("clash", { priority: 5 }), play("splash-small", { gain: 0.7, after: 30 })],
            duck: { to: 0.6, hold: 220 }
          }
    case "break":
      // The blow is heard at once. The body only falls apart when the picture moves again.
      return {
        cues: [
          play("blow", { gain: 1.1, priority: 8 }),
          clay("heavy", { gain: 1, rate: 0.84, priority: 8 }),
          play("break", { gain: 1, rate: victim === 0 ? 1.04 : 0.8, after: ms(pauses.broken), priority: 9 })
        ],
        duck: { to: 0.1, hold: 2600 }
      }
    case "mend":
      // Every seam rings a step higher.
      return {
        cues: [play("mend", { gain: 0.95, rate: [1, 1, 1.0595, 1.1225][strength] ?? 1, stray: 0, priority: 5 })],
        duck: { to: 0.6, hold: 700 }
      }
    case "art": {
      const after = ms(pauses.art + moves[attacker].art.startup)
      return {
        cues: [
          play("inhale", { gain: 1, stray: 0, priority: 8, pan: 0 }),
          play("thunder-near", { gain: 0.95, rate: attacker === 0 ? 1.05 : 0.88, after, priority: 9, pan: 0 })
        ],
        duck: { to: 0.12, hold: after + 700 }
      }
    }
    case "land":
      return strength === 0
        ? { cues: [play("step", { bus: "foley", gain: 1.75 }), play("splash-small", { bus: "foley", gain: 0.45 })] }
        : {
            cues: [
              play("land", { gain: strength > 1 ? 1 : 0.75, priority: 3 }),
              ...(strength > 1 ? [play("splash-large", { gain: 0.8, priority: 3 }), play("blow", { gain: 0.35 })] : [])
            ]
          }
    case "dash":
      return { cues: [play("dash", { bus: "foley", gain: 0.9, rate: attacker === 0 ? 1.06 : 0.9 })] }
    case "shot":
      // Sagi throws a crescent of glaze, Tetsu a wave of broken stone.
      return attacker === 0
        ? { cues: [play("launch", { priority: 3 })] }
        : {
            cues: [
              play("raku-heavy", { gain: 0.8, rate: 0.85, priority: 3 }),
              play("launch", { gain: 0.4, rate: 0.6 }),
              play("splash-large", { gain: 0.55 })
            ]
          }
    case "burst":
      return { cues: [play("burst", { gain: 0.55, rate: attacker === 0 ? 1.08 : 0.8 }), ...wet] }
    default:
      return kind satisfies never
  }
}

type Call = Parameters<Services["call"]>[0]
/** The calls that the music makes room for. */
export const solo: Partial<Record<Call, Duck>> = {
  round: { to: 0.55, hold: 1300 },
  fight: { to: 0.5, hold: 700 },
  victory: { to: 0.3, hold: 3600 }
}
/** The voice of the interface. `turn` counts the calls, so that the takes go round. */
export function answer(call: Call, turn: number): readonly Cue[] {
  const play = (sound: Sound, options: Options = {}): Cue => ({
    ...cue(sound, turn, 0, { bus: "calls", priority: 5, pan: 0, stray: 0, ...options }),
    take: 1 + (turn % takes[sound])
  })
  switch (call) {
    case "select":
      return [play("select", { priority: 1, stray: 0.02 })]
    case "confirm":
    case "back":
    case "fight":
      return [play(call)]
    // These are written across the sky with a brush.
    case "round":
    case "victory":
      return [play(call), play("brush", { gain: 1.4, after: 120, priority: 2 })]
    case "broken":
      return [play("ko", { priority: 9, after: ms(pauses.broken) * 0.5 })]
    default:
      return call satisfies never
  }
}
