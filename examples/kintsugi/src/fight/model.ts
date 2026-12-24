import { Schema } from "effect"
import { moveIds } from "./moves.ts"

/** Lengths are metres, times are ticks of 1/60 s. x grows to the right, y grows up from the water. */
export const arena = { half: 4.6, apart: 5.0, gravity: 0.0072, body: 0.34 } as const
export const maxHealth = 1000
export const bar = 100
export const maxGold = 3 * bar
export const maxSeams = 3
export const roundTicks = 90 * 60
export const roundsToWin = 2
/** Ticks each phase lasts, except the fight itself. */
export const phaseTicks = { enter: 210, ready: 80, broken: 260, whole: 200, over: Infinity } as const

export const stances = [
  "enter", "idle", "walk", "crouch", "jump", "land", "dash", "backdash", "block", "crouchBlock", "mend", "parry",
  "hurtHigh", "hurtLow", "stagger", "launched", "down", "rise", "held", "broken", "whole", "victory"
] as const
export type Stance = (typeof stances)[number]
/** What a fighter is doing: a stance, or the move being performed. */
export const Action = Schema.Literals([...stances, ...moveIds])
export type Action = typeof Action.Type

/** Where a strike landed on the body, from the feet up. */
export const Zone = Schema.Literals(["legs", "body", "head"])
export type Zone = typeof Zone.Type
export const Look = Schema.Literals([0, 1])
export type Look = typeof Look.Type

export const Wound = Schema.Struct({
  /** Never reused in a match, so the view can place each crack once. */
  id: Schema.Int,
  zone: Zone,
  /** 1 is a hairline, 2 a crack, 3 breaks a hole in the wall. */
  size: Schema.Literals([1, 2, 3]),
  /** Tick it was struck, then tick it was mended with gold or -1. */
  at: Schema.Int,
  mended: Schema.Int
})
export type Wound = typeof Wound.Type
export const maxWounds = 16

export const Fighter = Schema.Struct({
  look: Look,
  x: Schema.Finite,
  y: Schema.Finite,
  vx: Schema.Finite,
  vy: Schema.Finite,
  /** 1 looks right, -1 looks left. */
  facing: Schema.Literals([1, -1]),
  action: Action,
  /** Ticks spent in `action`. It stands still during hitstop. */
  frame: Schema.Int,
  /** Counts every change of action, including a move restarting itself. The view uses it to spot them. */
  turn: Schema.Int,
  /** Ticks left of hitstun, blockstun or a knockdown. */
  stun: Schema.Int,
  health: Schema.Int,
  /** The part of the lost health that mending can still bring back. */
  fracture: Schema.Int,
  gold: Schema.Int,
  seams: Schema.Int,
  /** The current move has touched the opponent, so it may be cancelled. */
  contact: Schema.Literals(["none", "hit", "blocked"]),
  /** Hits taken in a row, and the damage they did together. */
  combo: Schema.Int,
  comboDamage: Schema.Int,
  /** The last button pressed and how long it is remembered. */
  buffer: Schema.Struct({ bit: Schema.Int, ticks: Schema.Int }),
  /** Air moves left before landing. */
  air: Schema.Int,
  wounds: Schema.Array(Wound),
  wins: Schema.Int
})
export type Fighter = typeof Fighter.Type

/** A crescent of glaze from Sagi, or a wave of broken stone from Tetsu. */
export const Shot = Schema.Struct({
  id: Schema.Int,
  owner: Look,
  x: Schema.Finite,
  y: Schema.Finite,
  vx: Schema.Finite,
  age: Schema.Int,
  strength: Schema.Int
})
export type Shot = typeof Shot.Type

export const impactKinds = [
  "hit", "heavy", "block", "parry", "throw", "clash", "break", "mend", "art", "land", "dash", "shot", "burst"
] as const
/**
 * Something that happened at a place and a tick. The last few stay in the model, so sparks, sounds and camera shake
 * are read from state. A rollback that takes a hit back takes its sparks back with it.
 */
export const Impact = Schema.Struct({
  id: Schema.Int,
  tick: Schema.Int,
  kind: Schema.Literals(impactKinds),
  x: Schema.Finite,
  y: Schema.Finite,
  /** Direction of the force along x. */
  toward: Schema.Literals([1, -1]),
  /** 0 to 4. */
  strength: Schema.Int,
  /** The seat that caused it. */
  by: Look
})
export type Impact = typeof Impact.Type
export const maxImpacts = 12

export const Phase = Schema.Literals(["enter", "ready", "fight", "broken", "whole", "over"])
export type Phase = typeof Phase.Type
export const Level = Schema.Literals([0, 1, 2])
export type Level = typeof Level.Type

/** What the CPU is up to. It lives in the model because it is part of the deterministic fight. */
export const Mind = Schema.Struct({
  plan: Schema.String,
  ticks: Schema.Int,
  hold: Schema.Int,
  seen: Schema.Int
})
export type Mind = typeof Mind.Type

export const DuelState = Schema.Struct({
  tick: Schema.Int,
  phase: Phase,
  phaseTick: Schema.Int,
  round: Schema.Int,
  /** Ticks left on the round clock. */
  clock: Schema.Int,
  /** Hitstop: ticks for which both fighters stand still. */
  freeze: Schema.Int,
  fighters: Schema.Tuple([Fighter, Fighter]),
  shots: Schema.Array(Shot),
  impacts: Schema.Array(Impact),
  /** The next id for a wound, a shot or an impact. */
  serial: Schema.Int,
  /** Seat that won the last round, or -1 for a double knockout or before the first one. */
  winner: Schema.Literals([-1, 0, 1]),
  minds: Schema.Tuple([Mind, Mind]),
  /** Held controls on the last tick, to find what was just pressed. */
  held: Schema.Tuple([Schema.Int, Schema.Int])
})
export type DuelState = typeof DuelState.Type

/** How a match is set up. A seat with a CPU level ignores its player's controls. */
export const DuelProps = Schema.Struct({
  looks: Schema.Tuple([Look, Look]),
  cpu: Schema.Tuple([Schema.NullOr(Level), Schema.NullOr(Level)]),
  /** Health and gold refill, the clock stands still and nobody falls. */
  training: Schema.Boolean,
  /** Skip the entrance. */
  quick: Schema.Boolean
})
export type DuelProps = typeof DuelProps.Type
