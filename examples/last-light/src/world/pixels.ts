export interface PixelOptions {
  /** Shares of the full width and height to choose from, smallest first. */
  readonly scales: readonly number[]
  /** Above this many milliseconds between pictures, fewer pixels are drawn at once. */
  readonly slow: number
  /** Up to this many milliseconds, pictures come as smoothly as anybody could ask for. */
  readonly smooth: number
}

/** Pictures that are judged together. */
const size = 24
/** Pictures after a change that say nothing, because new textures are made in them. */
const settling = 6
/** How many smooth windows in a row it takes to try more pixels: at first, and after many that failed. */
const patience = { least: 12, most: 96 }
/** A trial that lasts this many windows has worked. */
const trial = 5

/**
 * How many pixels to draw, judged by the time between pictures.
 *
 * A screen shows a picture every 16.7 ms however little work it was, so that time never tells how much room is left.
 * The only way to find out is to try: after a long smooth stretch, take one step up, and step back at once if pictures
 * come late. Every trial that fails doubles the wait for the next one.
 */
export function pixels({ scales, slow, smooth }: PixelOptions) {
  let index = scales.length - 1
  let [sum, count, skip] = [0, 0, 0]
  let calm = 0
  let wait = patience.least
  let trying = 0

  function step(by: 1 | -1) {
    index += by
    calm = 0
    skip = settling
    trying = by > 0 ? trial : 0
  }

  /** Hand in the time since the last picture. Says whether the share has changed. */
  function sample(ms: number) {
    if (skip > 0) {
      skip--
      return false
    }
    // One long stall, such as a tab that comes back, must not decide for a whole window.
    sum += Math.min(ms, slow * 3)
    if (++count < size) return false
    const average = sum / count
    sum = count = 0
    if (index > 0 && average > (trying ? smooth : slow)) {
      if (trying) wait = Math.min(patience.most, wait * 2)
      step(-1)
      return true
    }
    if (trying && --trying === 0) wait = Math.max(patience.least, wait / 2)
    calm = average <= smooth ? calm + 1 : 0
    if (index === scales.length - 1 || calm < wait) return false
    step(1)
    return true
  }
  return { sample, resolution: () => scales[index]! }
}
