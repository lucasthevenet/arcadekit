import { impact, type Body, type Bout } from "./bout.ts"
import { Bit, held } from "./controls.ts"
import { bar, maxHealth, maxSeams, type Look } from "./model.ts"
import { mending } from "./moves.ts"

export const parrying = (f: Body) => f.action === "mend" && f.stun === 0 && f.frame < mending.parry
const broken = (f: Body) => f.fracture > 0 || f.wounds.some(wound => wound.mended < 0)

/** Fill the newest open wounds with gold. */
export function gild(f: Body, count: number, tick: number) {
  let left = count
  const wounds = f.wounds.slice()
  for (let i = wounds.length - 1; i >= 0 && left > 0; i--) {
    if (wounds[i]!.mended >= 0) continue
    wounds[i] = { ...wounds[i]!, mended: tick }
    left--
  }
  f.wounds = wounds
}

/**
 * Holding Mend after the parry pours a bar of gold into the cracks. The gold leaves and the health returns evenly, so
 * stopping halfway keeps what was mended. The seam is the prize for finishing.
 */
export function pour(b: Bout, seat: Look) {
  const f = b.f[seat]
  f.vx = 0
  if (f.stun > 0) return
  const since = f.frame - mending.parry
  if (since < 0) return
  if (!held(b.pads[seat], Bit.Mend) || since === 0 && (f.gold < bar || !broken(f))) {
    f.stun = mending.lower
    return
  }
  if (since === 0) return
  const left = mending.pour - since
  f.gold -= Math.floor(bar * since / mending.pour) - Math.floor(bar * (since - 1) / mending.pour)
  const back = left > 0 ? Math.floor(f.fracture / (left + 1)) : f.fracture
  f.health = Math.min(maxHealth, f.health + back)
  f.fracture -= back
  if (since % 3 === 0) gild(f, 1, b.tick)
  if (left > 0) return
  gild(f, f.wounds.length, b.tick)
  f.seams = Math.min(maxSeams, f.seams + 1)
  impact(b, { kind: "mend", x: f.x, y: 1.1, toward: f.facing, strength: f.seams, by: seat })
  f.stun = 8
}
