import type { DuelState } from "../fight/model.ts"
import { box, type Box } from "../rig/parts.ts"
import type { Light, Mood, Prop } from "../render/shot.ts"

/** The box each kind of prop in `props.wgsl` is baked in. At most 12 kinds. */
export const propBoxes: readonly Box[] = [box(0, 0, 0, 0.75, 0.45, 0.6)]

export interface Setting {
  readonly mood: Mood
  readonly props: readonly Prop[]
  readonly lights: readonly Light[]
}

/** The weather, the light and the scenery of a round. */
export function setting(_duel: DuelState, _seconds: number): Setting {
  return {
    mood: {
      stage: 0, sun: [0.22, 0.17, -0.95], sunSoftness: 0.05, sunColor: [7.5, 3.4, 1.5], sunDisc: 0.12, ambient: [1, 1, 1],
      fog: [0.60, 0.22, 0.15], fogDensity: 0.018, rain: 0, wind: 0.5, lightning: 0, mist: 0.5
    },
    props: [{ kind: 0, frame: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], at: [-2.6, -0.05, -2.2] } }],
    lights: [{ at: [0, 2.4, 3.2], radius: 9, color: [5, 5.4, 6.4] }]
  }
}
