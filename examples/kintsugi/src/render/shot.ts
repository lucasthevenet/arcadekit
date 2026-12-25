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
  readonly sparks?: Sparks
  readonly ribbons?: readonly Ribbon[]
  readonly bolts?: readonly Bolt[]
  /** Where fireflies gather. */
  readonly lamps?: readonly V3[]
}
export interface Camera {
  readonly eye: V3
  readonly target: V3
  readonly roll: number
  /** Vertical field of view in radians. */
  readonly fov: number
  /** Metres to what is sharp. The default is the distance to `target`. */
  readonly focus?: number
  /** Width of the lens opening in metres. 0 keeps everything sharp. A close-up blurs more with the same opening. */
  readonly aperture?: number
  /** 0..1, black bars above and below. The effects choose when this is left out. */
  readonly bars?: number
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
  /** Which bolt is drawn while there is lightning. */
  readonly bolt: number
  readonly mist: number
}
export interface Finish {
  readonly exposure: number
  readonly bloom: number
  readonly vignette: number
  readonly grain: number
  readonly shift: number
  readonly fade: number
  /** Light over the whole picture, for a blow that blinds. */
  readonly flash?: V3
  /** 0..1, how far the world behind the fighters sinks into the dark. */
  readonly veil?: number
  readonly print?: Print
  /** At most 4. */
  readonly shocks?: readonly Shock[]
}
/** For a few ticks the picture is a woodblock print, with lines that run to the point where the blow landed. */
export interface Print {
  /** `ink` is black on paper, `blood` is paper on black and vermilion. */
  readonly style: "ink" | "blood"
  readonly at: V3
  readonly amount: number
}
/** A ring that bends the picture as it grows. */
export interface Shock {
  readonly at: V3
  readonly radius: number
  /** How far the picture moves, in metres at the ring. */
  readonly push: number
}

/**
 * - spark: gold, thin and fast. It bounces on the lake
 * - molten: a drop of the heart. It hisses out in the water
 * - shard: glaze that tumbles and glints
 * - droplet, mist, ring: the lake, thrown up, hanging in the air and closing again
 * - ember: light that rises
 * - ink: what a block throws off
 * - dust: gold that streams to `pull`
 * - flare, halo: light with no body, at the moment of a blow
 */
export type SparkKind =
  "spark" | "molten" | "shard" | "droplet" | "ember" | "ink" | "dust" | "mist" | "ring" | "flare" | "halo"

/** Particles that were born together. */
export interface Burst {
  readonly kind: SparkKind
  readonly count: number
  /** When it went off, on the clock of `Shot.seconds`. */
  readonly seconds: number
  readonly at: V3
  /** Half the size of the box they start in. */
  readonly spread: V3
  readonly velocity: V3
  /** The largest random speed on each axis. */
  readonly scatter: V3
  /** Metres and seconds of the largest and the longest. */
  readonly size: number
  readonly life: number
  /** 0 is gold, white glaze or clear water. 1 is cold light, black glaze or cobalt. 2 is hot red. */
  readonly tone: 0 | 1 | 2
  readonly pull?: V3
}
/**
 * One film keeps one of these, and only ever adds to the end. The renderer remembers how far it has read, so what went
 * off between two drawn frames is neither lost nor shown twice.
 */
export interface Sparks {
  readonly bursts: readonly Burst[]
  /** How many bursts were dropped from the front of the list since the film began. */
  readonly gone: number
}

/** A stroke of the brush that follows a limb. */
export interface Ribbon {
  readonly gold: boolean
  readonly seed: number
  readonly width: number
  /** From the oldest to the newest. */
  readonly points: readonly { readonly at: V3; readonly age: number }[]
}

/** A crescent of glaze from Sagi, or a wave of broken stone from Tetsu. */
export interface Bolt {
  readonly look: 0 | 1
  readonly at: V3
  readonly toward: 1 | -1
  readonly seconds: number
  readonly strength: number
  readonly seed: number
}
