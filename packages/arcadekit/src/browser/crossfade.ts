/** Capture the last presented bitmap. A fade neither retains the outgoing node nor asks it what it draws. */
export function crossfade(canvas: HTMLCanvasElement, duration: number) {
  let from: HTMLCanvasElement | undefined
  let started = 0
  return {
    capture(now: number) {
      if (duration === 0) return
      const image = from ?? canvas.ownerDocument.createElement("canvas")
      image.width = canvas.width
      image.height = canvas.height
      const source = image.getContext("2d")
      if (!source) return
      source.drawImage(canvas, 0, 0)
      from = image
      started = now
    },
    blend(ctx: CanvasRenderingContext2D, now: number) {
      if (!from) return
      const remaining = 1 - (now - started) / duration
      if (remaining <= 0) {
        from = undefined
        return
      }
      // Weight both premultiplied colors, including the alpha of a transparent picture.
      ctx.save()
      try {
        ctx.globalAlpha = remaining
        ctx.globalCompositeOperation = "destination-out"
        ctx.fillStyle = "black"
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.globalCompositeOperation = "lighter"
        // The canvas may have changed its size since, so the outgoing picture covers what it is now.
        ctx.drawImage(from, 0, 0, canvas.width, canvas.height)
      } finally {
        ctx.restore()
      }
    }
  }
}
