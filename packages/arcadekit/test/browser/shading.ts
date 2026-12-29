/** What a page does for the sprites with a shader, as its browser sees it. */
import { vi } from "@effect/vitest"

/**
 * From now on, how many pictures shaders make, which context makes them, and the canvases that show them. Mocks are taken
 * back after each test by `guard`.
 */
export function watched() {
  const seen = { made: 0, by: undefined as WebGL2RenderingContext | undefined, shown: [] as HTMLCanvasElement[] }
  const { drawArrays } = WebGL2RenderingContext.prototype, { transferFromImageBitmap } = ImageBitmapRenderingContext.prototype
  vi.spyOn(WebGL2RenderingContext.prototype, "drawArrays").mockImplementation(function(this: WebGL2RenderingContext, ...given) {
    // A renderer draws on a canvas of the page.
    if (this.canvas instanceof OffscreenCanvas) {
      seen.made++
      seen.by = this
    }
    return drawArrays.apply(this, given)
  })
  vi.spyOn(ImageBitmapRenderingContext.prototype, "transferFromImageBitmap").mockImplementation(function(this: ImageBitmapRenderingContext, picture) {
    if (picture) seen.shown.push(this.canvas as HTMLCanvasElement)
    return transferFromImageBitmap.call(this, picture)
  })
  return seen
}
