import type { Region } from "../animation/Animation.js"
import type { Grid } from "../level/Level.js"
import type { Bounds2 } from "../math/Bounds2.js"
import type { Vec2 } from "../math/Vec2.js"

export interface Sprite extends Vec2 {
  readonly image: CanvasImageSource
  readonly region: Region
  readonly width: number
  readonly height: number
}
export interface Slice extends Sprite {
  /** Source pixels in CSS order. Borders retain their size unless the panel is too small. */
  readonly insets: readonly [top: number, right: number, bottom: number, left: number]
}
export interface Tilemap {
  readonly grid: Grid
  readonly image: CanvasImageSource
  /** Receives a nonzero ID. Return undefined to skip a tile or select a different tileset. */
  readonly region: (id: number) => Region | undefined
  readonly visible?: Bounds2
  readonly tiled?: boolean
}
export interface BitmapText extends Vec2 {
  readonly image: CanvasImageSource
  readonly glyphs: Readonly<Record<string, Region>>
  readonly value: string
  readonly lineHeight: number
  readonly tracking?: number
  readonly scale?: number
  readonly fallback?: Region
}
export interface Backdrop extends Vec2 {
  readonly image: CanvasImageSource
  readonly width: number
  readonly height: number
  /** World-space camera displacement and per-axis scroll ratio. */
  readonly scroll: Vec2
  readonly factor: Vec2
}

/** The nine parts of a picture whose borders retain their size, or fewer when some of them have no room. */
export function pieces(node: Slice): readonly Sprite[] {
  const { image, x, y, width, height, region: [sx, sy, sw, sh], insets: [t, r, b, l] } = node
  if (![width, height, t, r, b, l].every(n => n >= 0 && Number.isFinite(n)) || t + b >= sh || l + r >= sw) {
    throw new RangeError("Invalid nine-slice dimensions")
  }
  const k = Math.min(1, width / (l + r || 1), height / (t + b || 1))
  const u = [sx, sx + l, sx + sw - r, sx + sw]
  const v = [sy, sy + t, sy + sh - b, sy + sh]
  const dx = [x, x + l * k, x + width - r * k, x + width]
  const dy = [y, y + t * k, y + height - b * k, y + height], made: Sprite[] = []
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    const w = dx[i + 1]! - dx[i]!, h = dy[j + 1]! - dy[j]!
    if (w > 0 && h > 0) {
      made.push({ image, region: [u[i]!, v[j]!, u[i + 1]! - u[i]!, v[j + 1]! - v[j]!], x: dx[i]!, y: dy[j]!, width: w, height: h })
    }
  }
  return made
}

export function slice(ctx: CanvasRenderingContext2D, node: Slice) {
  for (const { image, region, x, y, width, height } of pieces(node)) ctx.drawImage(image, ...region, x, y, width, height)
}

export function tiles(ctx: CanvasRenderingContext2D, node: Tilemap) {
  const { grid: g, image, visible: box } = node
  const { origin, cellWidth: w, cellHeight: h } = g
  const left = box ? Math.max(0, Math.floor((box.min.x - origin.x) / w)) : 0
  const top = box ? Math.max(0, Math.floor((box.min.y - origin.y) / h)) : 0
  const right = box ? Math.min(g.width, Math.ceil((box.max.x - origin.x) / w)) : g.width
  const bottom = box ? Math.min(g.height, Math.ceil((box.max.y - origin.y) / h)) : g.height
  for (let row = top; row < bottom; row++) for (let col = left; col < right; col++) {
    const value = g.data[row * g.width + col]!
    const id = node.tiled ? value & 0x0fff_ffff : value
    if (!id) continue
    const region = node.region(id)
    if (!region) continue
    const x = origin.x + col * w, y = origin.y + row * h
    if (!node.tiled || !(value & 0xe000_0000)) {
      ctx.drawImage(image, ...region, x, y, w, h)
      continue
    }
    ctx.save()
    try {
      ctx.translate(x + w / 2, y + h / 2)
      ctx.scale(value & 0x8000_0000 ? -w : w, value & 0x4000_0000 ? -h : h)
      if (value & 0x2000_0000) ctx.transform(0, 1, 1, 0, 0, 0)
      ctx.drawImage(image, ...region, -.5, -.5, 1, 1)
    } finally { ctx.restore() }
  }
}

export function bitmap(ctx: CanvasRenderingContext2D, node: BitmapText) {
  const { image, scale = 1, tracking = 0, glyphs, lineHeight, fallback } = node
  if (!(scale > 0 && lineHeight > 0 && [scale, tracking, lineHeight].every(Number.isFinite))) {
    throw new RangeError("Invalid bitmap text metrics")
  }
  let x = node.x, y = node.y
  for (const ch of node.value) {
    if (ch === "\n") { x = node.x; y += lineHeight * scale; continue }
    const r = glyphs[ch] ?? fallback
    if (!r) continue
    ctx.drawImage(image, ...r, x, y, r[2] * scale, r[3] * scale)
    x += (r[2] + tracking) * scale
  }
}

export function backdrop(ctx: CanvasRenderingContext2D, node: Backdrop) {
  const pattern = ctx.createPattern(node.image, "repeat")
  if (!pattern) return
  const x = node.scroll.x * node.factor.x, y = node.scroll.y * node.factor.y
  ctx.save()
  try {
    ctx.translate(node.x - x, node.y - y)
    ctx.fillStyle = pattern
    ctx.fillRect(x, y, node.width, node.height)
  } finally { ctx.restore() }
}
