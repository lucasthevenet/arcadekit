import type { Impact } from "../../fight/model.ts"
import type { V3 } from "../../rig/math.ts"
import type { Emitter } from "./emitter.ts"

/** What a strike throws into the air, once, at the moment it lands. */
export interface Blow {
  readonly kind: Impact["kind"]
  readonly at: V3
  readonly toward: 1 | -1
  /** 0 to 4. */
  readonly strength: number
  /** Whose glaze flies, and who threw it. */
  readonly victim: 0 | 1
  readonly author: 0 | 1
  /** 0 when the glaze held, otherwise the size of the new wound. */
  readonly wound: number
  /** Metres that the light at the point of the blow may spread, or 0 for none. */
  readonly flare: number
}

const shards = [6, 14, 34, 72, 120]

/** Water leaps up around a point of the lake. */
export function splash(out: Emitter, x: number, z: number, force: number, lean = 0) {
  const at: V3 = [x, 0.02, z]
  const up = 0.9 + force * 1.9
  out.add("droplet", 26 + force * 110, 0.007 + force * 0.004, 0.9, at, {
    spread: [0.05 + force * 0.16, 0.01, 0.05 + force * 0.12], velocity: [lean, up, 0],
    scatter: [0.7 + force * 1.3, up * 0.9, 0.6 + force]
  })
  // The crown: fewer drops that leave at the same speed, so they rise as a ring.
  out.add("droplet", 20 + force * 40, 0.010 + force * 0.006, 0.8, at, {
    spread: [0.10 + force * 0.2, 0.01, 0.08 + force * 0.16], velocity: [lean * 0.6, up * 1.35, 0],
    scatter: [0.5, 0.35, 0.5]
  })
  out.add("mist", 1 + force * 5, 0.16 + force * 0.3, 0.7 + force * 0.5, [x, 0.08, z], {
    spread: [0.1 + force * 0.25, 0.04, 0.1 + force * 0.15], velocity: [lean * 0.4, 0.35 + force * 0.4, 0],
    scatter: [0.5 + force * 0.6, 0.3, 0.4]
  })
  out.add("ring", 1, 0.12 + force * 0.22, 0.6 + force * 0.5, [x, 0.003, z])
}

/** Glaze and gold torn out along the direction of the force. */
function shatter(out: Emitter, blow: Blow, force: number) {
  const { at, toward, victim, wound } = blow
  out.add("spark", 46 + force * 130, 0.0032 + force * 0.0008, 0.55 + force * 0.22, at, {
    velocity: [toward * (3.4 + force * 1.5), 0.9 + force * 0.4, 0.5], scatter: [4 + force, 3.6 + force, 3]
  })
  // Some of it always comes back at the one who struck.
  out.add("spark", 14 + force * 34, 0.003, 0.4, at, { velocity: [toward * -2.2, 1.2, 0.8], scatter: [2.4, 2.6, 2.2] })
  out.add("molten", 4 + force * 13, 0.009 + force * 0.003, 1.3, at, {
    velocity: [toward * (1.5 + force * 0.5), 1.7 + force * 0.3, 0.4], scatter: [1.8, 1.8, 1.5]
  })
  out.add("shard", shards[Math.min(4, Math.max(wound, force - 1))]! * 0.6, 0.020 + force * 0.006, 1.7, at, {
    tone: victim, spread: [0.05, 0.08, 0.05], velocity: [toward * (1.9 + force * 0.8), 1.5 + force * 0.4, 0.5],
    scatter: [2.2, 2.2, 1.9]
  })
  if (force >= 2) {
    out.add("shard", force * 5, 0.036 + force * 0.011, 2, at, {
      tone: victim, spread: [0.07, 0.10, 0.06], velocity: [toward * 1.9, 2.2, 0.5], scatter: [1.6, 1.3, 1.3]
    })
    out.add("dust", force * 26, 0.0035, 1.1, at, {
      velocity: [toward * 1.2, 0.8, 0.3], scatter: [2.4, 2.4, 2], pull: [at[0] + toward * 1.6, at[1] + 1.4, -0.4]
    })
  }
}

export function strike(out: Emitter, blow: Blow) {
  const { kind, at, toward, strength, victim, author } = blow
  const [x, y] = at
  const flare = (size: number, tone: 0 | 1 | 2 = 0, life = 0.13) =>
    out.add("flare", Number(blow.flare > 0), Math.min(size, blow.flare), life, at, {
      spread: [0, 0, 0], tone, velocity: [toward * 0.02, 0.006, 0]
    })
  const halo = (size: number, tone: 0 | 1 | 2 = 0, life = 0.42) =>
    out.add("halo", 1, size, life, at, { spread: [0, 0, 0], tone })
  switch (kind) {
    case "hit":
    case "heavy": {
      const force = Math.max(kind === "heavy" ? 2 : 1, strength)
      flare(0.36 + force * 0.27)
      if (force >= 2) flare(0.7 + force * 0.38, 0, 0.09)
      shatter(out, blow, force)
      // A body that is slammed into the lake lands lower than any other heavy blow.
      const slam = force > 2 && y < 0.9
      splash(out, x + toward * 0.25, 0.05, slam ? 1.15 : force * 0.17, toward * 0.7)
      return
    }
    case "block": {
      flare(0.30 + strength * 0.08, 1, 0.1)
      out.add("ink", 16 + strength * 9, 0.015 + strength * 0.004, 0.42, at, {
        tone: 0, velocity: [toward * 1.2, 0.5, 0.4], scatter: [3.4, 3.2, 1.6]
      })
      out.add("ink", 5 + strength * 3, 0.012, 0.36, at, {
        tone: 1, velocity: [toward, 0.4, 0.5], scatter: [2.8, 2.8, 1.5]
      })
      out.add("spark", 18 + strength * 9, 0.0028, 0.3, at, {
        tone: 1, velocity: [toward * -1.4, 1, 0.5], scatter: [3.4, 3.2, 2.4]
      })
      out.add("mist", 2, 0.2, 0.35, at, { velocity: [toward * 0.4, 0.2, 0.2], scatter: [0.5, 0.5, 0.2] })
      return
    }
    case "parry": {
      halo(1.15)
      halo(0.62, 0, 0.3)
      flare(0.8, 0, 0.16)
      // A flat wheel of light, so the ring reads as one clean stroke.
      out.add("spark", 170, 0.0032, 0.55, at, { velocity: [0, 0.2, 0], scatter: [6.8, 6.8, 0.7] })
      out.add("dust", 60, 0.0035, 0.9, at, { scatter: [2.6, 2.6, 1.4], pull: [x - toward * 0.5, y, 0] })
      return
    }
    case "clash": {
      halo(0.8)
      flare(0.95)
      flare(0.6, 1)
      out.add("spark", 120, 0.0034, 0.5, at, { velocity: [0, 1, 0.4], scatter: [5.4, 4.6, 2.6] })
      out.add("spark", 70, 0.003, 0.4, at, { tone: 1, velocity: [0, 1, 0.4], scatter: [5, 5, 2.4] })
      return
    }
    case "throw": {
      flare(0.5)
      out.add("spark", 60, 0.003, 0.4, at, { velocity: [0, 0.6, 0.4], scatter: [3.6, 3.4, 2.2] })
      return
    }
    case "break": {
      flare(2.6, 0, 0.3)
      flare(1.7, 2, 0.42)
      halo(2.3, 0, 0.75)
      halo(1.5, 2, 0.55)
      const wide: V3 = [0.16, 0.42, 0.12]
      out.add("spark", 760, 0.0045, 1.15, at, {
        spread: wide, velocity: [toward * 3.2, 1.8, 0.4], scatter: [7.5, 6.4, 4.4]
      })
      out.add("molten", 150, 0.016, 2, at, {
        spread: wide, velocity: [toward * 1.6, 2.7, 0.4], scatter: [2.8, 2.5, 2.2]
      })
      out.add("shard", 260, 0.022, 2.6, at, {
        tone: victim, spread: wide, velocity: [toward * 1.9, 2.5, 0.6], scatter: [3.6, 3.1, 2.7]
      })
      out.add("shard", 60, 0.055, 2.9, at, {
        tone: victim, spread: wide, velocity: [toward * 1.4, 2.6, 0.5], scatter: [2.4, 1.9, 1.8]
      })
      out.add("ember", 260, 0.005, 4.2, at, {
        spread: [0.3, 0.6, 0.3], velocity: [toward * 0.4, 0.9, 0], scatter: [1.6, 1.3, 1.1]
      })
      out.add("dust", 340, 0.0045, 3, at, {
        spread: wide, velocity: [toward * 0.8, 1.2, 0.2], scatter: [3.2, 2.6, 2.2], pull: [x, 5.6, -1.4]
      })
      out.add("mist", 9, 0.6, 1.5, [x, 0.5, 0], {
        spread: [0.4, 0.4, 0.2], velocity: [toward * 0.5, 0.5, 0], scatter: [1.1, 0.6, 0.5]
      })
      splash(out, x + toward * 0.2, 0.05, 1.6, toward)
      return
    }
    case "mend": {
      halo(0.9, 0, 0.6)
      flare(0.55, 0, 0.25)
      out.add("ember", 60, 0.004, 1.9, at, {
        spread: [0.2, 0.4, 0.15], velocity: [0, 0.7, 0], scatter: [0.7, 0.6, 0.6]
      })
      return
    }
    case "art": {
      halo(1.9, 0, 0.55)
      halo(1.1, author ? 2 : 1, 0.4)
      flare(1.5, 0, 0.2)
      out.add("spark", 260, 0.004, 0.9, at, { tone: author ? 2 : 0, velocity: [0, 1.2, 0], scatter: [7, 6, 3.4] })
      out.add("ember", 140, 0.005, 2.4, at, { spread: [0.3, 0.6, 0.3], velocity: [0, 1, 0], scatter: [1.8, 1.2, 1.2] })
      splash(out, x, 0, 1.1)
      return
    }
    case "shot":
      // It leaves the hands: cold light and glaze from Sagi, the lake bursting open before Tetsu.
      if (author) {
        flare(0.5, 2)
        splash(out, x, 0, 0.8, toward)
      } else {
        flare(0.6, 1)
        halo(0.55, 1, 0.25)
        out.add("spark", 60, 0.003, 0.4, at, {
          tone: 1, spread: [0.04, 0.3, 0.04], velocity: [toward * 1.8, 0.4, 0.3], scatter: [2.4, 2.8, 1.8]
        })
      }
      return
    case "burst":
      if (author) {
        flare(0.7, 2)
        out.add("shard", 46, 0.034, 1.7, at, {
          tone: 1, spread: [0.12, 0.15, 0.2], velocity: [toward * 1.6, 2.5, 0.4], scatter: [2.2, 1.8, 1.8]
        })
        out.add("molten", 34, 0.013, 1.4, at, { velocity: [toward * 1.3, 2.2, 0.3], scatter: [2, 1.8, 1.7] })
        splash(out, x, 0, 1.1, toward)
      } else {
        flare(0.7, 1)
        out.add("shard", 42, 0.022, 1.4, at, {
          tone: 0, spread: [0.06, 0.25, 0.06], velocity: [toward * 1.8, 1.2, 0.4], scatter: [2.8, 2.4, 2]
        })
        out.add("spark", 90, 0.0032, 0.45, at, {
          tone: 1, spread: [0.04, 0.25, 0.04], velocity: [toward * 2.6, 0.9, 0.4], scatter: [4, 3.6, 2.8]
        })
      }
      return
    case "land":
      return splash(out, x, 0, 0.22 + strength * 0.24)
    case "dash":
      return splash(out, x, 0, 0.36, toward * -1.5)
    default: {
      const missing: never = kind
      return missing
    }
  }
}
