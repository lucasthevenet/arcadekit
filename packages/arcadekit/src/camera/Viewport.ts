import * as Vec2 from "../math/Vec2.js"

export interface Viewport extends Vec2.Vec2 {
  readonly width: number
  readonly height: number
}

export function make(width: number, height: number, x = 0, y = 0): Viewport {
  if (![x, y, width, height, x + width, y + height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new RangeError("Expected a finite viewport of positive size")
  }
  return Object.freeze({ x, y, width, height })
}

export const center = (v: Viewport) => Vec2.make(v.x + v.width / 2, v.y + v.height / 2)
export const contains = (v: Viewport, p: Vec2.Vec2) =>
  p.x >= v.x && p.x < v.x + v.width && p.y >= v.y && p.y < v.y + v.height

/** Letterbox a logical size into the available area. */
export function fit(v: Viewport, width: number, height: number) {
  make(width, height)
  const scale = Math.min(v.width / width, v.height / height)
  const w = width * scale, h = height * scale
  return make(w, h, v.x + (v.width - w) / 2, v.y + (v.height - h) / 2)
}

export function split(v: Viewport, columns: number, rows = 1, gap = 0) {
  if (![columns, rows].every(n => Number.isSafeInteger(n) && n >= 1) || !Number.isFinite(gap) || gap < 0) {
    throw new RangeError("Invalid viewport grid")
  }
  const w = (v.width - (columns - 1) * gap) / columns
  const h = (v.height - (rows - 1) * gap) / rows
  make(w, h)
  return Object.freeze(Array.from({ length: columns * rows }, (_, i) =>
    make(w, h, v.x + i % columns * (w + gap), v.y + Math.floor(i / columns) * (h + gap))))
}

/** Convert a pointer from a CSS rectangle into surface coordinates, accounting for CSS scaling. */
export function pointer(surface: Viewport, rect: Viewport, point: Vec2.Vec2) {
  return Vec2.make(surface.x + (point.x - rect.x) * surface.width / rect.width,
    surface.y + (point.y - rect.y) * surface.height / rect.height)
}
