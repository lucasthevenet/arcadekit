import { Three } from "@arcadekit/three"
import { Quality } from "arcadekit/quality"
import { Layer } from "effect"
import { Art } from "../world/art.ts"

export const quality = Quality.adaptive({ scales: [0.5, 0.7, 1], window: 18, budgetMs: 24 })

// What draws the world. The canvas has as many pixels as one of 1440 × 810 that
// is scaled for the display, whatever the shape of the window.
export const graphics = Layer.merge(
  Art.layer,
  Three.configure({
    antialias: false,
    background: 0x0888a6,
    pixelRatio: 1,
    resolution() {
      const { innerWidth: width, innerHeight: height, devicePixelRatio } = window
      const scale = Math.max(0.65, Math.min(1.35, (width * devicePixelRatio) / 1200))
      return quality.resolution() * scale * Math.sqrt((1440 * 810) / Math.max(1, width * height))
    }
  }).layer
)
