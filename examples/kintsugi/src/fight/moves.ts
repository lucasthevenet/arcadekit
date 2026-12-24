/** Every attack, in the order the animations and the move list use. */
export const moveIds = [
  "jab", "cross", "kick", "low", "palm", "overhead", "launcher", "airLight", "airHeavy", "wave", "rush", "rise", "dive",
  "grab", "art"
] as const
export type MoveId = (typeof moveIds)[number]
export type Limb = "handL" | "handR" | "footL" | "footR" | "head" | "both"

/** A rectangle in front of the fighter: x and y are its centre, measured from the feet. */
export interface HitBox {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}
export interface Move {
  /** Ticks before it can hit, while it can hit, and after. */
  readonly startup: number
  readonly active: number
  readonly recovery: number
  readonly box: HitBox
  /** More hits after the first one, each this many ticks later. */
  readonly repeat?: { readonly every: number; readonly times: number }
  readonly damage: number
  /** How it can be blocked. An overhead beats a crouching guard, a low beats a standing one. */
  readonly guard: "any" | "stand" | "crouch" | "none"
  readonly hitstun: number
  readonly blockstun: number
  /** Metres per tick given to the opponent. */
  readonly push: number
  /** Hitstop in ticks. */
  readonly freeze: number
  /** Throws the opponent into the air. The air attacks only do this to somebody who has already left the ground. */
  readonly launch?: { readonly vx: number; readonly vy: number }
  /** Leaves the opponent on the ground. */
  readonly fells?: boolean
  /** Distance covered, spread between two ticks. */
  readonly step?: { readonly from: number; readonly to: number; readonly distance: number }
  /** Leaves the ground on this tick. A dive stays in its last active frame until it lands, and recovers there. */
  readonly leap?: { readonly at: number; readonly vx: number; readonly vy: number }
  /** Nothing can hit the fighter between these ticks. */
  readonly safe?: { readonly from: number; readonly to: number }
  /** Takes one hit without flinching between these ticks. */
  readonly armour?: { readonly from: number; readonly to: number }
  /** Throws a projectile on the first active tick. There is no second one until the first is gone. */
  readonly shot?: { readonly speed: number; readonly y: number; readonly life: number; readonly strength: number }
  /** Moves this one may turn into once it has touched the opponent. */
  readonly cancel: readonly MoveId[]
  /** Holding Up after a hit follows the opponent into the air. */
  readonly jumps?: boolean
  /** Gold earned by hitting. A blocked hit earns a third. */
  readonly gold: number
  /** Gold needed to perform it. */
  readonly cost: number
  /** 1 light, 2 heavy, 3 crushing. Sets the size of the crack, the sparks and the shake. */
  readonly strength: 1 | 2 | 3
  /** The part of the body that leads, for trails and splashes. */
  readonly limb: Limb
}

const specials = ["wave", "rush", "rise", "art"] as const
const heavies = ["palm", "overhead", "launcher"] as const

/** SAGI: quick hands, long legs, light damage. */
const sagi: Readonly<Record<MoveId, Move>> = {
  jab: { startup: 4, active: 3, recovery: 8, box: { x: 0.62, y: 1.36, w: 0.6, h: 0.22 }, damage: 33, guard: "any", hitstun: 15, blockstun: 11, push: 0.02, freeze: 6, cancel: ["cross", "low", ...heavies, ...specials, "grab"], gold: 6, cost: 0, strength: 1, limb: "handL" },
  cross: { startup: 5, active: 3, recovery: 11, box: { x: 0.68, y: 1.32, w: 0.7, h: 0.24 }, damage: 37, guard: "any", hitstun: 17, blockstun: 12, push: 0.026, freeze: 7, step: { from: 0, to: 5, distance: 0.12 }, cancel: ["kick", ...heavies, ...specials], gold: 7, cost: 0, strength: 1, limb: "handR" },
  kick: { startup: 7, active: 4, recovery: 16, box: { x: 0.78, y: 1.4, w: 0.86, h: 0.34 }, damage: 54, guard: "any", hitstun: 21, blockstun: 14, push: 0.05, freeze: 9, step: { from: 0, to: 7, distance: 0.2 }, cancel: [...specials], gold: 10, cost: 0, strength: 2, limb: "footR" },
  low: { startup: 5, active: 3, recovery: 10, box: { x: 0.66, y: 0.24, w: 0.72, h: 0.26 }, damage: 30, guard: "crouch", hitstun: 15, blockstun: 11, push: 0.02, freeze: 6, cancel: ["low", "cross", ...heavies, ...specials], gold: 5, cost: 0, strength: 1, limb: "footL" },
  palm: { startup: 10, active: 4, recovery: 17, box: { x: 0.8, y: 1.2, w: 0.86, h: 0.36 }, damage: 98, guard: "any", hitstun: 23, blockstun: 16, push: 0.062, freeze: 11, step: { from: 4, to: 11, distance: 0.34 }, cancel: [...specials], gold: 13, cost: 0, strength: 2, limb: "handR" },
  overhead: { startup: 20, active: 4, recovery: 16, box: { x: 0.74, y: 1.2, w: 0.7, h: 0.9 }, damage: 98, guard: "stand", hitstun: 25, blockstun: 16, push: 0.036, freeze: 12, step: { from: 6, to: 20, distance: 0.5 }, fells: false, cancel: ["art"], gold: 14, cost: 0, strength: 2, limb: "footR" },
  launcher: { startup: 9, active: 5, recovery: 23, box: { x: 0.56, y: 1.35, w: 0.62, h: 1.1 }, damage: 56, guard: "any", hitstun: 40, blockstun: 15, push: 0.03, freeze: 13, launch: { vx: 0.016, vy: 0.155 }, cancel: ["rise", "art"], jumps: true, gold: 14, cost: 0, strength: 2, limb: "handR" },
  airLight: { startup: 5, active: 6, recovery: 9, box: { x: 0.52, y: 0.8, w: 0.7, h: 0.5 }, damage: 30, guard: "stand", hitstun: 18, blockstun: 12, push: 0.024, freeze: 6, launch: { vx: 0.018, vy: 0.075 }, cancel: ["airHeavy", "dive"], gold: 7, cost: 0, strength: 1, limb: "footR" },
  airHeavy: { startup: 8, active: 5, recovery: 14, box: { x: 0.56, y: 0.7, w: 0.76, h: 0.7 }, damage: 52, guard: "stand", hitstun: 24, blockstun: 15, push: 0.05, freeze: 11, launch: { vx: 0.05, vy: 0.03 }, cancel: ["dive"], gold: 12, cost: 0, strength: 2, limb: "footL" },
  wave: { startup: 14, active: 2, recovery: 27, box: { x: 0.6, y: 1.15, w: 0.4, h: 0.5 }, damage: 70, guard: "any", hitstun: 22, blockstun: 16, push: 0.045, freeze: 8, shot: { speed: 0.074, y: 1.0, life: 100, strength: 1 }, cancel: ["art"], gold: 9, cost: 0, strength: 1, limb: "both" },
  rush: { startup: 12, active: 12, recovery: 18, box: { x: 0.66, y: 1.05, w: 0.7, h: 0.6 }, repeat: { every: 4, times: 2 }, damage: 22, guard: "any", hitstun: 24, blockstun: 14, push: 0.045, freeze: 6, step: { from: 8, to: 24, distance: 1.9 }, cancel: ["art"], gold: 6, cost: 0, strength: 2, limb: "footR" },
  rise: { startup: 5, active: 12, recovery: 30, box: { x: 0.45, y: 1.6, w: 0.66, h: 1.3 }, damage: 80, guard: "any", hitstun: 44, blockstun: 18, push: 0.03, freeze: 12, leap: { at: 5, vx: 0.012, vy: 0.135 }, launch: { vx: 0.02, vy: 0.14 }, safe: { from: 0, to: 9 }, cancel: ["art"], gold: 14, cost: 0, strength: 2, limb: "footR" },
  dive: { startup: 9, active: 16, recovery: 14, box: { x: 0.42, y: 0.4, w: 0.7, h: 0.7 }, damage: 58, guard: "stand", hitstun: 24, blockstun: 14, push: 0.04, freeze: 10, leap: { at: 9, vx: 0.075, vy: -0.09 }, cancel: ["art"], gold: 10, cost: 0, strength: 2, limb: "footL" },
  grab: { startup: 6, active: 3, recovery: 26, box: { x: 0.48, y: 1.2, w: 0.44, h: 0.8 }, damage: 112, guard: "none", hitstun: 60, blockstun: 0, push: 0, freeze: 8, fells: true, cancel: [], gold: 16, cost: 0, strength: 3, limb: "both" },
  art: { startup: 16, active: 60, recovery: 40, box: { x: 1.0, y: 1.2, w: 1.7, h: 1.4 }, repeat: { every: 8, times: 6 }, damage: 40, guard: "any", hitstun: 50, blockstun: 22, push: 0.02, freeze: 5, fells: true, safe: { from: 0, to: 18 }, step: { from: 14, to: 30, distance: 1.5 }, cancel: [], gold: 0, cost: 300, strength: 3, limb: "both" }
}

/** TETSU: slow, heavy, armoured. Every number costs more, and gives more. */
const tetsu: Readonly<Record<MoveId, Move>> = {
  jab: { ...sagi.jab, startup: 6, active: 3, recovery: 10, box: { x: 0.68, y: 1.42, w: 0.7, h: 0.26 }, damage: 31, hitstun: 17, push: 0.026, freeze: 7 },
  cross: { ...sagi.cross, startup: 7, active: 4, recovery: 13, box: { x: 0.74, y: 1.34, w: 0.8, h: 0.3 }, damage: 40, hitstun: 19, push: 0.034, freeze: 8, step: { from: 0, to: 7, distance: 0.14 } },
  kick: { ...sagi.kick, startup: 11, active: 4, recovery: 20, box: { x: 0.78, y: 0.95, w: 0.9, h: 0.44 }, damage: 55, hitstun: 23, push: 0.075, freeze: 11, limb: "footR" },
  low: { ...sagi.low, startup: 6, recovery: 13, damage: 30, box: { x: 0.7, y: 0.22, w: 0.8, h: 0.28 } },
  palm: { ...sagi.palm, startup: 15, active: 4, recovery: 21, box: { x: 0.88, y: 1.25, w: 0.96, h: 0.46 }, damage: 88, hitstun: 27, blockstun: 19, push: 0.09, freeze: 14, step: { from: 6, to: 16, distance: 0.42 }, armour: { from: 5, to: 16 }, gold: 16, strength: 3 },
  overhead: { ...sagi.overhead, startup: 24, active: 5, recovery: 21, box: { x: 0.82, y: 1.1, w: 0.84, h: 1.3 }, damage: 92, hitstun: 30, push: 0.03, freeze: 15, step: { from: 10, to: 24, distance: 0.4 }, fells: true, strength: 3, limb: "both" },
  launcher: { ...sagi.launcher, startup: 12, recovery: 27, box: { x: 0.62, y: 1.35, w: 0.76, h: 1.2 }, damage: 92, launch: { vx: 0.018, vy: 0.15 }, freeze: 14, strength: 3 },
  airLight: { ...sagi.airLight, startup: 6, damage: 44, box: { x: 0.54, y: 0.8, w: 0.76, h: 0.6 }, limb: "handR" },
  airHeavy: { ...sagi.airHeavy, startup: 11, recovery: 17, damage: 90, box: { x: 0.5, y: 0.55, w: 0.86, h: 0.9 }, freeze: 13, fells: true, strength: 3, limb: "both" },
  wave: { ...sagi.wave, startup: 20, recovery: 27, damage: 58, guard: "crouch", shot: { speed: 0.058, y: 0.2, life: 84, strength: 2 }, strength: 2, limb: "handR" },
  rush: { ...sagi.rush, startup: 16, active: 10, recovery: 24, box: { x: 0.62, y: 1.2, w: 0.8, h: 0.8 }, repeat: { every: 1, times: 0 }, damage: 82, hitstun: 34, push: 0.1, freeze: 14, step: { from: 10, to: 27, distance: 1.7 }, armour: { from: 6, to: 22 }, gold: 15, strength: 3, limb: "head" },
  rise: { ...sagi.rise, startup: 7, active: 10, recovery: 34, damage: 114, leap: { at: 7, vx: 0.01, vy: 0.115 }, safe: { from: 0, to: 7 }, strength: 3, limb: "handR" },
  dive: { ...sagi.dive, startup: 12, active: 20, recovery: 20, damage: 90, leap: { at: 12, vx: 0.03, vy: -0.13 }, box: { x: 0.2, y: 0.3, w: 1.1, h: 0.7 }, fells: true, strength: 3, limb: "both" },
  grab: { ...sagi.grab, startup: 6, recovery: 30, damage: 140, box: { x: 0.56, y: 1.2, w: 0.6, h: 0.9 } },
  art: { ...sagi.art, startup: 18, active: 40, recovery: 48, box: { x: 1.0, y: 1.2, w: 2.0, h: 1.8 }, repeat: { every: 12, times: 2 }, damage: 104, freeze: 12, step: { from: 14, to: 24, distance: 0.8 }, safe: { from: 0, to: 20 } }
}
export const moves = [sagi, tetsu] as const

export const isMove = (action: string): action is MoveId => (moveIds as readonly string[]).includes(action)
export const moveTicks = (move: Move) => move.startup + move.active + move.recovery
/** How a fighter walks, dashes and jumps. */
export const gaits = [
  { walk: 0.034, back: 0.027, dash: 0.115, dashTicks: 17, backdash: 0.1, backdashTicks: 21, jump: 0.142, leap: 0.044, height: 1.82 },
  { walk: 0.025, back: 0.021, dash: 0.098, dashTicks: 20, backdash: 0.082, backdashTicks: 24, jump: 0.128, leap: 0.036, height: 2.02 }
] as const
/** Ticks a throw holds the opponent before the slam, counted by the frame of `held`, and how long it can be teched. */
export const throwing = { hold: 16, tech: 10 } as const
/** Ticks it takes to get up, during which nothing can touch the fighter. */
export const wakeTicks = 20
/** Ticks both feet stay down at the start of a jump. */
export const prejump = 3
/** Mending: ticks that parry, then ticks to spend one bar, then ticks to lower the hands. */
export const mending = { parry: 8, pour: 45, lower: 14 } as const
