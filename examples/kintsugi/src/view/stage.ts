import { moves, moveTicks } from "../fight/moves.ts"
import { maxHealth, phaseTicks, type DuelState } from "../fight/model.ts"
import { clamp, euler, mix, mix3, normalize, scale, smooth, type V3 } from "../rig/math.ts"
import { box, type Box } from "../rig/parts.ts"
import type { Light, Mood, Prop } from "../render/shot.ts"

/** The box each kind of prop in `props.wgsl` is baked in. At most 12 kinds. */
export const propBoxes: readonly Box[] = [
  box(0, 0.02, 0, 0.95, 0.34, 0.62),
  box(0, 0.38, 0, 0.56, 0.72, 0.46),
  box(0, 0.62, 0, 0.38, 0.75, 0.38),
  box(0, 0.18, 0, 1.46, 0.32, 0.44)
]
const kinds = { slab: 0, crag: 1, lantern: 2, boat: 3 } as const

export interface Setting {
  readonly mood: Mood
  readonly props: readonly Prop[]
  readonly lights: readonly Light[]
}

/**
 * The first lights of every setting model the fighters like lamps in a studio. Mist and water ignore them. At night
 * the next ones are the flames of paper lanterns, which `stage.wgsl` builds around them. It repeats both numbers.
 */
export const fills = 2
export const lanterns = 5
/** Seconds between two flashes of lightning. `air.wgsl` repeats it to know which bolt to draw. */
export const strike = 6.5

interface Place {
  readonly mood: Mood
  readonly fills: readonly [Light, Light]
  readonly props: readonly Prop[]
}
const put = (kind: keyof typeof kinds, x: number, y: number, z: number, turn: number): Prop => ({
  kind: kinds[kind], frame: euler(0, turn, 0, [x, y, z])
})

const dusk: Place = {
  mood: {
    stage: 0, sun: [0.80, 0.42, -0.52], sunSoftness: 0.05, sunColor: [15, 5.6, 1.9], sunDisc: 0.158, ambient: [1, 1, 1],
    fog: [0.40, 0.135, 0.090], fogDensity: 0.007, rain: 0, wind: 0.22, lightning: 0, mist: 0.5
  },
  fills: [
    { at: [-3.6, 3.0, 2.6], radius: 12, color: [9, 8.2, 9.6] },
    { at: [2.8, 0.5, 3.2], radius: 9, color: [2.2, 0.9, 0.8] }
  ],
  props: [
    put("crag", -5.0, -0.05, -4.9, 0.4), put("slab", -4.1, -0.02, -4.1, 0.2),
    put("lantern", -3.7, 0, -5.1, 0.35), put("boat", 4.4, 0, -6.4, 0.35)
  ]
}
const night: Place = {
  mood: {
    stage: 1, sun: [0.80, 0.55, -0.48], sunSoftness: 0.035, sunColor: [3.6, 4.7, 7.4], sunDisc: 0.150,
    ambient: [1, 1, 1],
    fog: [0.015, 0.026, 0.066], fogDensity: 0.008, rain: 0, wind: 0.16, lightning: 0, mist: 0.9
  },
  fills: [
    { at: [-3.4, 3.0, 2.8], radius: 12, color: [3.4, 4.6, 7.6] },
    { at: [2.6, 0.5, 3.0], radius: 8, color: [3.4, 1.4, 0.45] }
  ],
  props: [
    put("lantern", -4.1, -0.02, -3.9, 0.3), put("slab", -4.9, -0.02, -4.6, 0.2),
    put("lantern", 4.7, -0.02, -5.0, -0.2), put("crag", 5.7, -0.05, -5.8, 1.9)
  ]
}
const storm: Place = {
  mood: {
    stage: 2, sun: [-0.82, 0.36, -0.50], sunSoftness: 0.06, sunColor: [10, 5.2, 1.5], sunDisc: 0.12, ambient: [1, 1, 1],
    fog: [0.070, 0.070, 0.102], fogDensity: 0.016, rain: 1, wind: 1, lightning: 0, mist: 1
  },
  fills: [
    { at: [3.4, 3.2, 2.8], radius: 12, color: [5.0, 5.8, 8.0] },
    { at: [-2.8, 0.5, 3.2], radius: 8, color: [2.2, 1.2, 0.45] }
  ],
  props: [
    put("crag", -4.4, -0.05, -4.6, 1.2), put("crag", 5.3, -0.12, -5.2, 2.6),
    put("lantern", 4.2, -0.02, -4.2, 0.2), put("boat", -5.8, 0, -7.4, -0.6)
  ]
}
const places = [dusk, night, storm] as const

/** Where the paper lanterns float, around the arena but never between a fighter and the camera. */
const moorings: readonly V3[] = [
  [-2.55, 0.2, -2.5], [2.35, 0.2, -3.1], [-5.9, 0.2, -0.9], [5.8, 0.2, -1.2], [-0.6, 0.2, -8.2]
]

const hash = (n: number) => {
  let x = (n * 0.1031) % 1
  x *= x + 33.33
  return (2 * x * x) % 1
}
/** The angle around the horizon at which `air.wgsl` draws the bolt. */
export function boltAngle(seconds: number) {
  const h = hash(Math.floor(seconds / strike) + 0.5)
  return h > 0.5 ? 0.18 - h * 0.6 : 0.12 + h * 0.52
}
/** 0..1. A stroke, two return strokes along the same path, and a shiver that dies away. */
export function flash(since: number) {
  if (since < 0 || since > 1.2) return 0
  const stroke = (at: number, power: number, decay: number) => (since < at ? 0 : power * Math.exp((at - since) * decay))
  const sum = stroke(0, 0.8, 26) + stroke(0.085, 0.55, 20) + stroke(0.19, 1, 6.5)
  return clamp(sum * (0.86 + 0.14 * Math.sin(since * 95)))
}
export function lightningAt(seconds: number) {
  const slot = Math.floor(seconds / strike)
  return flash(seconds - slot * strike - 0.4 - hash(slot + 11) * (strike - 1.8)) * (0.6 + 0.4 * hash(slot + 23))
}

/** How dark and tense the light is, 0..1: a fighter is about to break, or an Art is being performed. */
export function tension(duel: DuelState) {
  if (duel.phase !== "fight") return 0
  const weakest = Math.min(duel.fighters[0].health, duel.fighters[1].health) / maxHealth
  let art = 0
  for (const { action, frame, look } of duel.fighters) {
    if (action !== "art") continue
    const total = moveTicks(moves[look].art)
    art = Math.max(art, smooth(0, 14, frame) * (1 - smooth(total - 24, total, frame)))
  }
  return Math.max(0.55 * (1 - smooth(0.08, 0.34, weakest)), art)
}
/** Light on the stage, 0..1. It sinks at the end of a knockout and rises again, so the sky can change in the dark. */
export function daylight({ phase, phaseTick }: DuelState) {
  switch (phase) {
    case "broken":
      return 1 - smooth(phaseTicks.broken - 70, phaseTicks.broken - 4, phaseTick)
    case "whole":
      return smooth(0, 90, phaseTick)
    case "over":
      return smooth(0, 60, phaseTick)
    case "enter":
      return 0.25 + 0.75 * smooth(0, 120, phaseTick)
    case "ready":
    case "fight":
      return 1
    default:
      return phase satisfies never
  }
}

/** The weather, the light and the scenery of a round. */
export function setting(duel: DuelState, seconds: number): Setting {
  const place = places[clamp(duel.round, 1, places.length) - 1]!
  const { mood } = place
  const strain = tension(duel)
  const day = 0.10 + 0.90 * daylight(duel)
  // The blow that breaks a fighter whitens the light for a moment, then everything holds its breath.
  const struck = duel.phase === "broken" ? Math.exp(-duel.phaseTick / 16) : 0
  const hush = duel.phase === "broken" ? smooth(10, 80, duel.phaseTick) : 0

  const gust = 0.5 + 0.5 * Math.sin(seconds * 0.37 + 1.3 * Math.sin(seconds * 0.23)) * Math.cos(seconds * 0.11)
  const drift = Math.sin(seconds * 0.05)
  const lightning = mood.stage === 2 ? Math.max(lightningAt(seconds), struck) : 0
  const angle = boltAngle(seconds)
  const bolt: V3 = [Math.sin(angle) * 0.9, 0.42, -Math.cos(angle)]

  const [r, g, b] = mood.sunColor
  const calm = mix3(mood.sunColor, [r * 0.8, g, b * 1.25], 0.5 + 0.5 * drift)
  const key = scale(calm, day * (1 + 0.35 * strain - 0.35 * hush + 0.8 * struck))
  const around = day * (1 - 0.42 * strain - 0.30 * hush + 0.5 * struck)
  const warm: V3 = [1 + 0.10 * strain, 1 - 0.06 * strain, 1 - 0.12 * strain]
  const ambient: V3 = [
    around * warm[0] * (1 + 0.35 * lightning),
    around * warm[1] * (1 + 0.45 * lightning),
    around * warm[2] * (1 + 0.85 * lightning)
  ]
  const lamps: Light[] = place.fills.map((light, i) => ({
    ...light, color: scale(light.color, day * (1 - (i === 0 ? 0.30 : 0.1) * strain - 0.25 * hush))
  }))
  if (mood.stage === 1) {
    moorings.forEach(([x, y, z], i) => {
      const beat = 0.92 + 0.08 * Math.sin(seconds * 7.3 + i * 4) * Math.sin(seconds * 3.1 + i)
      lamps.push({
        at: [
          x + 0.10 * Math.sin(seconds * 0.23 + i * 2.1),
          y + 0.014 * Math.sin(seconds * 1.1 + i * 1.7) + 0.006 * Math.sin(seconds * 2.3 + i),
          z + 0.08 * Math.sin(seconds * 0.19 + i)
        ],
        radius: 5.5, color: scale([9.5, 3.7, 0.95], beat)
      })
    })
  }
  // `air.wgsl` keeps lights with a radius above 15 out of the mist, so this one is felt but never seen.
  if (lightning > 0.002) {
    lamps.push({ at: [Math.sin(angle) * 5, 4.4, 1.6], radius: 18, color: scale([52, 60, 84], lightning) })
  }

  return {
    mood: {
      ...mood,
      sun: normalize(mix3(normalize(mood.sun), normalize(bolt), clamp(lightning * 1.6))),
      sunColor: mix3(key, [26, 30, 44], clamp(lightning * 1.3)),
      ambient,
      fogDensity: mood.fogDensity * (1 + 0.35 * strain + 0.4 * hush),
      wind: clamp(mood.wind * mix(0.72, 1.12, gust) + 0.18 * strain, 0, 1.2),
      lightning,
      mist: clamp(mood.mist * mix(0.8, 1.1, 1 - gust) + 0.25 * hush, 0, 1.3)
    },
    props: place.props,
    lights: lamps
  }
}
