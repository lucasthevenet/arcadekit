import { Schema } from "effect"
import { halfWidth, length } from "./course.ts"

export const craft = Schema.Struct({
  distance: Schema.Finite,
  x: Schema.Finite,
  speed: Schema.Finite,
  kick: Schema.Finite
})
export type Craft = typeof craft.Type

// IDs follow grid order. The player is always zero. The short-lived contact
// anchors the sparks to the first hull and debounces sound during a scrape.
export const contact = Schema.Struct({
  a: Schema.Int,
  b: Schema.Int,
  ticks: Schema.Int,
  offsetX: Schema.Finite,
  offsetD: Schema.Finite,
  strength: Schema.Finite
})
export type Contact = typeof contact.Type
export const impactTicks = 24

// A 4 m wide capsule with a 1.4 m spine fits the 5.4 m hull. Work in
// track coordinates so the hit shape follows the banking automatically.
const radius = 2
const diameter = 2 * radius
const spine = 1.4
export const limit = halfWidth - radius

export function gap(from: number, to: number) {
  const delta = to - from
  return delta - Math.round(delta / length) * length
}

function clamp(value: number, bound: number) {
  return Math.max(-bound, Math.min(bound, value))
}

// Signed clearance between the hulls, allowing for the two rounded ends.
function clearance(first: Craft, second: Craft) {
  const d = Math.abs(gap(first.distance, second.distance))
  return Math.hypot(second.x - first.x, Math.max(0, d - spine)) - diameter
}

type Motion = { -readonly [K in keyof Craft]: Craft[K] }

// Only the newly integrated poses can change. The previous committed state
// stays immutable, including when the session replays a checkpoint.
export function resolveContacts(
  previous: readonly Craft[],
  racers: Motion[],
  recent: readonly Contact[],
  dt: number
) {
  const sideways = racers.map((r, i) => (r.x - previous[i]!.x) / dt)
  // Keep a silent contact until the hulls have separated by 20 cm. A pair
  // held together by steering should not fire a new burst every few ticks.
  const contacts = recent
    .filter(c => c.ticks > 1 || clearance(racers[c.a]!, racers[c.b]!) < 0.2)
    .map(c => ({ ...c, ticks: Math.max(0, c.ticks - 1) }))

  function resolvePair(a: number, b: number) {
    const first = racers[a]!
    const second = racers[b]!
    const dx = second.x - first.x
    const d = gap(first.distance, second.distance)
    if (Math.abs(d) >= diameter + spine || Math.abs(dx) >= diameter) return false
    const dz = d - clamp(d, spine)
    const distance = Math.hypot(dx, dz)
    const overlap = diameter - distance
    if (overlap < 1e-8) return false

    // Separate along the contact normal. For coincident spines, grid order
    // decides the sides. Shift the midpoint inward at a rail so a trapped
    // racer passes its share of the correction to the other ship.
    const nx = distance ? dx / distance : 1
    const nz = distance ? dz / distance : 0
    const halfGap = nx * radius
    const center = clamp((first.x + second.x) / 2, limit - Math.abs(halfGap))
    first.x = center - halfGap
    second.x = center + halfGap

    // Never push either racer backwards over a timing line.
    const push = (nz * overlap) / 2
    const advance = Math.max(
      0,
      previous[a]!.distance - first.distance + push,
      previous[b]!.distance - second.distance - push
    )
    first.distance += advance - push
    second.distance += advance + push

    // A glancing blow only exchanges the component along the normal.
    const closing = (sideways[a]! - sideways[b]!) * nx + (first.speed - second.speed) * nz
    if (closing <= 0) return true
    const fresh = closing > 2 && !contacts.some(c => c.a === a && c.b === b)
    const impulse = closing * (fresh ? 0.63 : 0.5)
    first.speed = Math.max(0, first.speed - nz * impulse)
    second.speed = Math.max(0, second.speed + nz * impulse)
    const kick = clamp(nx * impulse, 15)
    sideways[a] = sideways[a]! - kick
    sideways[b] = sideways[b]! + kick
    first.kick = clamp(first.kick - kick, 15)
    second.kick = clamp(second.kick + kick, 15)
    if (fresh) {
      contacts.push({
        a,
        b,
        ticks: impactTicks,
        offsetX: halfGap,
        offsetD: d / 2 + push,
        strength: Math.min(1, 0.25 + closing / 42)
      })
    }
    return true
  }

  // Six racers give just 15 pairs. Revisit them in stable order to propagate
  // corrections through a pack, exiting as soon as the hulls are clear.
  for (let pass = 0; pass < 12; pass++) {
    let moved = false
    for (let a = 0; a < racers.length; a++) {
      for (let b = a + 1; b < racers.length; b++) {
        if (resolvePair(a, b)) moved = true
      }
    }
    if (!moved) break
  }
  return contacts
}
