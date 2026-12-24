import { impact, type Bout } from "./bout.ts"
import { arena, type Look, type Shot } from "./model.ts"
import type { Move } from "./moves.ts"

/** Send a projectile off from the hands. */
export function loose(b: Bout, seat: Look, { speed, y, strength }: NonNullable<Move["shot"]>) {
  const f = b.f[seat]
  const x = f.x + f.facing * 0.7
  b.shots = [...b.shots, { id: b.serial++, owner: seat, x, y, vx: f.facing * speed, age: 0, strength }]
  impact(b, { kind: "shot", x, y, toward: f.facing, strength, by: seat })
}

/** Two projectiles that meet wear each other down, whatever their height. */
export function fly(b: Bout, life: (owner: Look) => number) {
  if (b.shots.length === 0) return
  let shots: readonly Shot[] = b.shots.map(shot => ({ ...shot, x: shot.x + shot.vx, age: shot.age + 1 }))
  const one = shots.find(shot => shot.owner === 0)
  const two = shots.find(shot => shot.owner === 1)
  if (one && two && (two.x - one.x) * one.vx <= 0 && one.vx * two.vx < 0 && Math.abs(two.x - one.x) < 1) {
    const worn = Math.min(one.strength, two.strength)
    impact(b, { kind: "clash", x: (one.x + two.x) / 2, y: (one.y + two.y) / 2, toward: 1, strength: 2, by: one.owner })
    shots = shots
      .map(shot => shot === one || shot === two ? { ...shot, strength: shot.strength - worn } : shot)
      .filter(shot => shot.strength > 0)
  }
  b.shots = shots.filter(shot => {
    if (shot.age < life(shot.owner) && Math.abs(shot.x) < arena.half + 0.6) return true
    impact(b, { kind: "burst", x: shot.x, y: shot.y, toward: shot.vx > 0 ? 1 : -1, strength: 1, by: shot.owner })
    return false
  })
}
export const spend = (b: Bout, shot: Shot) => {
  b.shots = b.shots.filter(kept => kept.id !== shot.id)
}
