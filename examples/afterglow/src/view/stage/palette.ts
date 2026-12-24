/**
 * The light of each course. Colours are sRGB, and a strength above 1 is brighter than the screen can show.
 * Every shader of the stage knows these fields by the same names.
 */
import { Color, Vector3 } from "three"
import type { CourseId } from "../../track/index.ts"

export interface Palette {
  /** Towards the sun, or the moon. */
  readonly sun: Vector3
  /** The light it casts, and the bloom it leaves in the air around it. */
  readonly sunlight: Color
  readonly sunGlow: Color
  /** The sky, from straight up down to the horizon. */
  readonly zenith: Color
  readonly middle: Color
  readonly horizon: Color
  /** The sea of clouds: the side the sun reaches, the side it does not, and what shines up through it. */
  readonly cloud: Color
  readonly shade: Color
  readonly under: Color
  /** The rails left and right, and the light on towers and gates. */
  readonly port: Color
  readonly starboard: Color
  readonly lamp: Color
  /** How bright the northern lights and the stars are, from 0 to 1. */
  readonly aurora: number
  readonly stars: number
  /** The share of light lost per metre of air. */
  readonly haze: number
  /** How fast the rain falls, in metres per second. Without any, the air holds dust. */
  readonly rain: number
}

const light = (hex: number, strength = 1) => new Color(hex).multiplyScalar(strength)

export const palettes: Readonly<Record<CourseId, Palette>> = {
  halcyon: {
    sun: new Vector3(0.34, 0.105, -1).normalize(),
    sunlight: light(0xffb27a, 3.4),
    sunGlow: light(0xff7a3c, 1.5),
    zenith: light(0x10164a, 0.8),
    middle: light(0x7a4a9c, 0.85),
    horizon: light(0xff9364, 1.25),
    cloud: light(0xffb48c, 1.35),
    shade: light(0x4a3f8a, 0.62),
    under: light(0x000000),
    port: light(0x19d9ff, 5),
    starboard: light(0xff2f7d, 5),
    lamp: light(0xffc27a, 3),
    aurora: 0,
    stars: 0.35,
    haze: 0.00019,
    rain: 0
  },
  umbra: {
    sun: new Vector3(-0.5, 0.34, -1).normalize(),
    sunlight: light(0x9fc4ff, 0.9),
    sunGlow: light(0x4d8fd6, 0.35),
    zenith: light(0x02040f, 1),
    middle: light(0x0b1c40, 0.9),
    horizon: light(0x1f6a86, 0.75),
    cloud: light(0x6f94c4, 0.32),
    shade: light(0x0d1730, 0.6),
    under: light(0xff3fa4, 0.9),
    port: light(0xb4ff3a, 4),
    starboard: light(0x8d4bff, 6),
    lamp: light(0x7fe6ff, 3),
    aurora: 1,
    stars: 1,
    haze: 0.00016,
    rain: 26
  }
}
