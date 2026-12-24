import type { Frame, V3 } from "../rig/math.ts"

/** What one frame should show. The view builds it from the fight; the renderer only reads it. */
export interface Shot {
  readonly seconds: number
  /** Seconds since the previous frame that was drawn. */
  readonly step: number
  /** True on a cut, so nothing is blended with the frame before. */
  readonly cut: boolean
  readonly camera: Camera
  readonly mood: Mood
  readonly bodies: readonly Body[]
  readonly props: readonly Prop[]
  readonly lights: readonly Light[]
  readonly drops: readonly Drop[]
  readonly finish: Finish
}
export interface Camera {
  readonly eye: V3
  readonly target: V3
  readonly roll: number
  /** Vertical field of view in radians. */
  readonly fov: number
}
export interface Body {
  /** Which sculptures to use: 0 is Sagi, 1 is Tetsu. */
  readonly look: 0 | 1
  /** One frame per entry of `parts`, from the piece to the world. */
  readonly frames: readonly Frame[]
  /** Show an open palm instead of a fist. */
  readonly palms: { readonly L: boolean; readonly R: boolean }
  /** 0..1, the gold inside shining through. */
  readonly heat: number
  readonly wounds: readonly Wound[]
  readonly cords: readonly Cord[]
}
export interface Wound {
  /** Index into `parts`. */
  readonly part: number
  /** In the piece. */
  readonly at: V3
  readonly radius: number
  /** 0 is an open crack, 1 is mended with gold. */
  readonly gold: number
  readonly heat: number
  /** Radius of the hole in the wall, or 0. A change here bakes the piece again. */
  readonly hole: number
}
export interface Cord {
  readonly a: V3
  readonly b: V3
  readonly radius: number
}
export interface Prop {
  readonly kind: number
  readonly frame: Frame
}
export interface Light {
  readonly at: V3
  readonly radius: number
  readonly color: V3
}
/** A push on the water. Negative pushes down. */
export interface Drop {
  readonly x: number
  readonly z: number
  readonly radius: number
  readonly push: number
}
export interface Mood {
  readonly stage: number
  readonly sun: V3
  readonly sunSoftness: number
  readonly sunColor: V3
  readonly sunDisc: number
  readonly ambient: V3
  readonly fog: V3
  readonly fogDensity: number
  readonly rain: number
  readonly wind: number
  readonly lightning: number
  readonly mist: number
}
export interface Finish {
  readonly exposure: number
  readonly bloom: number
  readonly vignette: number
  readonly grain: number
  readonly shift: number
  readonly fade: number
}
