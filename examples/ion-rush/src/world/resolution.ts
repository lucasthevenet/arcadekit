// Budget the whole frame so portrait, landscape and ultrawide displays get
// the same detail on both axes. Keep native pixels through 1080p even at
// the lowest tier. Spend spare capacity on supersampling low-density screens.
export function drawingSize(width: number, height: number, dpr: number, quality: number): [number, number] {
  const budget = Math.max(1920 * 1080, 2560 * 1440 * quality)
  const density = Math.max(dpr, 1.2 * quality)
  const scale = Math.min(density, Math.sqrt(budget / (width * height)), 4096 / Math.max(width, height))
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
}
