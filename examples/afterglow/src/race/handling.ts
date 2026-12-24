/** The numbers that decide how a craft feels, in metres and seconds. Energy is a share of a full reactor. */
export const handling = {
  /** Speed a craft settles at with nothing to help it. */
  cruise: 148,
  /** How fast speed closes on what the engine asks for, and how fast it falls back, per second. */
  thrust: 0.62,
  drag: 1.5,

  /** Sideways speed at full steer, and how fast a craft takes it up, per second. */
  strafe: 34,
  grip: 4.6,
  /** Sideways speed a corner adds towards its outside: this times the bend times the speed squared. */
  drift: 0.1,

  airbrake: { slow: 0.42, turn: 1.55 },
  burn: { speed: 0.3, cost: 0.24, warmup: 7 },
  /** A pad's kick, and the seconds it takes to wear off. */
  kick: { speed: 0.26, lasts: 1.4 },
  /** The wake of a craft ahead pulls along and charges, less with every metre up to `reach`. */
  wake: { reach: 90, width: 5.5, speed: 0.1, charge: 0.3 },
  charger: 0.55,
  /** An empty reactor goes out. It flies slower and cannot burn until it has recovered this much. */
  spent: { speed: 0.84, until: 0.25 },
  trickle: 0.018,

  hull: { length: 8.5, width: 4.6 },
  /** Two craft that touch push each other aside this fast, and the one behind keeps this much of its speed. */
  bump: { apart: 3, keep: 0.99 },
  /** What a rail returns and takes, per metre a second into it. No single hit takes more than `most` of the speed. */
  rail: { bounce: 0.4, slow: 0.006, most: 0.3, cost: 0.006 }
} as const

/** Metres across a boost pad and a charging lane, for the rules and the picture alike. */
export const strips = { pad: 9, charger: 8 } as const

export const ticksPerSecond = 60
/** Ticks on the grid before the lights go out. */
export const lights = 4 * ticksPerSecond
