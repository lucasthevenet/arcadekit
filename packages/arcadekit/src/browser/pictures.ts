/** What a browser makes of CSS colors, fonts and images, for a renderer that has to upload them to a graphics card. */
import type { Texture } from "../assets/Asset.js"
import { still } from "../internal/still.js"

/** A CSS color, or a number such as `0xff8800`. */
export type Color = number | string
/** What a graphics card can take. */
export type Image = Texture | Exclude<CanvasImageSource, SVGImageElement>
/** A line of text, written from `x` on a line at `y`. */
export interface Text {
  readonly x: number
  readonly y: number
  readonly value: string
  /** A CSS font. */
  readonly font: string
  readonly fill: Color
  readonly alpha?: number
}

interface Elements {
  readonly HTMLCanvasElement: HTMLCanvasElement
  readonly HTMLImageElement: HTMLImageElement
  readonly HTMLVideoElement: HTMLVideoElement
  readonly OffscreenCanvas: OffscreenCanvas
  readonly SVGImageElement: SVGImageElement
  readonly VideoFrame: VideoFrame
}
/** A test without a browser has none of them. */
function is<K extends keyof Elements>(kind: K, image: unknown): image is Elements[K] {
  const type = (globalThis as unknown as Partial<Record<K, new() => Elements[K]>>)[kind]
  return type !== undefined && image instanceof type
}
/** Whether it may show something else than in the last frame while it stays the same object, so that it is uploaded again. */
export const changes = (image: Image) => !still.has(image) &&
  (is("HTMLCanvasElement", image) || is("HTMLVideoElement", image) || is("OffscreenCanvas", image))

/** Whether it has loaded. A canvas draws nothing before that either. */
export function here(image: CanvasImageSource): image is Exclude<CanvasImageSource, SVGImageElement> {
  if (is("SVGImageElement", image)) throw new TypeError("A graphics card cannot draw an SVG <image>. Use an <img> or an ImageBitmap")
  if (is("HTMLImageElement", image)) return image.complete
  return !is("HTMLVideoElement", image) || image.readyState >= image.HAVE_CURRENT_DATA
}

/** Its own size in pixels, whatever size the page gives it. */
export function sizeOf(image: Image): readonly [width: number, height: number] {
  if (is("HTMLImageElement", image)) return [image.naturalWidth, image.naturalHeight]
  if (is("HTMLVideoElement", image)) return [image.videoWidth, image.videoHeight]
  if (is("VideoFrame", image)) return [image.displayWidth, image.displayHeight]
  return [image.width, image.height]
}

/** Tells when a text that was written before may look different now, because a font has come in. */
export interface Typefaces {
  readonly state: string
  readonly close: () => void
}
/** One for everything that shares pictures of texts. */
export function typefaces(): Typefaces {
  // A test without a browser has no fonts.
  const { fonts } = globalThis.document ?? {}
  let loads = 0
  const loaded = () => { loads++ }
  fonts?.addEventListener("loadingdone", loaded)
  return {
    // A face that had loaded before the page got it does not load again.
    get state() { return `${loads}/${fonts?.size}` },
    close: () => fonts?.removeEventListener("loadingdone", loaded)
  }
}

export interface Ink {
  /** Red, green and blue as one number, in the color space that is drawn in. */
  readonly rgb: number
  readonly alpha: number
}

/** How large a text is made, and where its picture is from where it is written. All in the units of the text. */
export interface Raster {
  readonly canvas: HTMLCanvasElement
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The most pixels one side of a text is made for, however far a camera zooms in. */
const widest = 2048
/** Colors that are remembered. One that fades would otherwise add another on every frame. */
const known = 1024

/** What a 2D canvas makes of CSS colors and fonts, so both are what a canvas would draw. */
export function painter(colorSpace: PredefinedColorSpace) {
  const inks = new Map<string, Ink>()
  let colors: CanvasRenderingContext2D | undefined
  let page: CanvasRenderingContext2D | undefined
  const open = (willReadFrequently: boolean) =>
    document.createElement("canvas").getContext("2d", { colorSpace, willReadFrequently })!

  return {
    ink(css: string): Ink {
      let ink = inks.get(css)
      if (!ink) {
        const ctx = colors ??= open(true)
        const read = (before: string) => {
          ctx.fillStyle = before
          ctx.fillStyle = css
          return ctx.fillStyle
        }
        // A canvas keeps the color it had when it cannot read the next one.
        if (read("#000") !== read("#fff")) throw new TypeError(`Unable to read the color ${JSON.stringify(css)}`)
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
        ink = { rgb: r! << 16 | g! << 8 | b!, alpha: a! / 255 }
        if (inks.size >= known) inks.clear()
        inks.set(css, ink)
      }
      return ink
    },
    /**
     * Write a text with `ratio` pixels to a unit where it is not scaled, and `step` times that where it is.
     * It gives nothing for one without any ink. The next text uses the same canvas.
     */
    write({ value, font, fill }: Pick<Text, "value" | "font"> & { readonly fill: string }, step: number, ratio: number,
      limit: number): Raster | undefined {
      const ctx = page ??= open(false), { canvas } = ctx
      const style = () => { ctx.font = "10px sans-serif"; ctx.font = font }
      ctx.resetTransform()
      style()
      const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: up,
        actualBoundingBoxDescent: down } = ctx.measureText(value)
      const side = Math.max(left + right, up + down)
      if (!(left + right > 0 && up + down > 0)) return undefined
      // One pixel around it is left for its soft edge.
      const scale = Math.min(ratio * Math.min(step, Math.max(1, widest / (side * ratio))), (limit - 4) / side)
      const x = Math.ceil(left * scale) + 1, y = Math.ceil(up * scale) + 1
      canvas.width = x + Math.ceil(right * scale) + 1
      canvas.height = y + Math.ceil(down * scale) + 1
      ctx.setTransform(scale, 0, 0, scale, x, y)
      style()
      ctx.fillStyle = fill
      ctx.fillText(value, 0, 0)
      return { canvas, x: -x / scale, y: -y / scale, width: canvas.width / scale, height: canvas.height / scale }
    }
  }
}

/** The next power of two, so a text is only made again each time a zoom doubles or halves it. */
export const stepOf = (scale: number) => scale > 0 && Number.isFinite(scale) ? 2 ** Math.ceil(Math.log2(scale)) : 1
