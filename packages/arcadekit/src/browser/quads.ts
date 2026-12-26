/** Squares that are each turned and tinted, on a canvas. */
import type { Quad } from "../particles/Particles.js"
import type { Quads } from "./Draw2D.js"

const cssOf = (tint: number) => `#${tint.toString(16).padStart(6, "0")}`

function sizeOf(image: CanvasImageSource): readonly [width: number, height: number] {
  if ("naturalWidth" in image) return [image.naturalWidth, image.naturalHeight]
  if ("videoWidth" in image) return [image.videoWidth, image.videoHeight]
  if ("displayWidth" in image) return [image.displayWidth, image.displayHeight]
  if (typeof image.width === "object") return [image.width.baseVal.value, (image as SVGImageElement).height.baseVal.value]
  return [image.width, (image as ImageBitmap).height]
}

/** A picture with its colours multiplied. A canvas cannot do that while it draws. */
function tinted(image: CanvasImageSource, tint: number): HTMLCanvasElement | undefined {
  const [width, height] = sizeOf(image)
  if (!(width > 0 && height > 0)) return undefined
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = width
  canvas.height = height
  ctx.drawImage(image, 0, 0, width, height)
  ctx.globalCompositeOperation = "multiply"
  ctx.fillStyle = cssOf(tint)
  ctx.fillRect(0, 0, width, height)
  // That filled what is clear as well.
  ctx.globalCompositeOperation = "destination-in"
  ctx.drawImage(image, 0, 0, width, height)
  return canvas
}

type Tints = Map<number, HTMLCanvasElement>
const known = new WeakMap<ImageBitmap, Tints>()
/** The tints of a picture that cannot change are kept. Others are made again for each frame. */
function tintsOf(image: CanvasImageSource): Tints {
  if (typeof ImageBitmap === "undefined" || !(image instanceof ImageBitmap)) return new Map()
  let tints = known.get(image)
  if (!tints) known.set(image, tints = new Map())
  return tints
}

const row: Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, tint: 0, alpha: 0 }

/** The state of `ctx` is the caller's to restore. */
export function quads(ctx: CanvasRenderingContext2D, { image, blend, count, write }: Quads) {
  if (count === 0) return
  const { a, b, c, d, e, f } = ctx.getTransform(), opacity = ctx.globalAlpha
  const tints = image && tintsOf(image)
  let fill: number | undefined
  if (blend === "add") ctx.globalCompositeOperation = "lighter"
  for (let i = 0; i < count; i++) {
    write(row, i)
    const { width, height, tint, alpha } = row
    if (!(alpha > 0 && width > 0 && height > 0)) continue
    const x = row.x + width / 2, y = row.y + height / 2, cos = Math.cos(row.rotation), sin = Math.sin(row.rotation)
    ctx.setTransform(
      a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, a * x + c * y + e, b * x + d * y + f
    )
    ctx.globalAlpha = opacity * alpha
    if (!image) {
      if (fill !== tint) ctx.fillStyle = cssOf(fill = tint)
      ctx.fillRect(-width / 2, -height / 2, width, height)
      continue
    }
    let picture: CanvasImageSource | undefined = image
    if (tint !== 0xffffff) {
      picture = tints!.get(tint) ?? tinted(image, tint)
      if (picture) tints!.set(tint, picture as HTMLCanvasElement)
    }
    if (picture) ctx.drawImage(picture, -width / 2, -height / 2, width, height)
  }
}
