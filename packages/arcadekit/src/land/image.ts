/** Land from a grey PNG of 16 bits, as programs for landscapes write it. A browser has no way to read those bits itself. */
import * as Effect from "effect/Effect"
import * as Asset from "../assets/reference.js"
import { fine, hole, size } from "./tile.js"
import { checkCell, checkMiddle, fill, fits, type Flat, gridAround, type Land, partsOf } from "./value.js"

export interface Drawn {
  /** The heights of black and of white. */
  readonly heights: readonly [black: number, white: number]
  /** The middle of the land. The origin without it. */
  readonly at?: Flat
  /** From one pixel to the next, 1 by default. */
  readonly cell?: number
  /** Hex SHA-256 of the file. */
  readonly sha256?: string
}

/** How each PNG begins, up to its size: a signature, and the length and the name of the first chunk. */
const start = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]
/** The kinds of color of a PNG that have one grey value for a pixel, and how many bytes a pixel takes with 16 bits. */
const grey: Readonly<Record<number, number>> = { 0: 2, 4: 4 }

interface Picture {
  readonly width: number
  readonly height: number
  /** Bytes from one pixel to the next: grey, and how clear it is if there are four. */
  readonly step: number
  /** The grey that counts as clear. */
  readonly clear: number | undefined
  /** The packed pixels. */
  readonly parts: readonly Uint8Array<ArrayBuffer>[]
}

function parse(bytes: Uint8Array, step8: string): Picture {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 33 || start.some((byte, i) => bytes[i] !== byte)) throw new TypeError("expected a PNG")
  const width = view.getUint32(16), height = view.getUint32(20), depth = bytes[24]!, kind = bytes[25]!, step = grey[kind]
  if (step === undefined) throw new TypeError("expected grey with 16 bits a pixel, found colors")
  if (depth !== 16) throw new TypeError(`expected grey with 16 bits a pixel, found ${depth}. ${step8}`)
  if (bytes[28] !== 0) throw new TypeError("expected a PNG without interlacing")
  const parts: Uint8Array<ArrayBuffer>[] = []
  let clear: number | undefined
  for (let at = 33; ;) {
    if (at + 12 > bytes.length) throw new TypeError("the file ends early")
    const length = view.getUint32(at), name = String.fromCharCode(...bytes.subarray(at + 4, at + 8)), next = at + 12 + length
    if (next > bytes.length) throw new TypeError("the file ends early")
    if (name === "IEND") break
    if (name === "IDAT") parts.push(bytes.slice(at + 8, at + 8 + length))
    if (name === "tRNS" && kind === 0 && length >= 2) clear = view.getUint16(at + 8)
    at = next
  }
  return { width, height, step, clear, parts }
}

/** Inflate into just as many bytes as a picture of this size has. */
async function inflate(parts: readonly Uint8Array<ArrayBuffer>[], length: number) {
  const reader = new Blob([...parts]).stream().pipeThrough(new DecompressionStream("deflate")).getReader(), out = new Uint8Array(length)
  let at = 0
  while (true) {
    const { done, value } = await reader.read().catch(cause => { throw new TypeError("the pixels are damaged", { cause }) })
    if (done) break
    if (at + value.length > length) {
      void reader.cancel()
      throw new TypeError("the file has more pixels than its size says")
    }
    out.set(value, at)
    at += value.length
  }
  if (at < length) throw new TypeError("the file has fewer pixels than its size says")
  return out
}

/** Undo what a PNG does to each row to make it pack better. Each row has a byte in front that says what that was. */
function unfilter(rows: Uint8Array, line: number, step: number) {
  for (let start = 0; start < rows.length; start += line) {
    const kind = rows[start]!
    if (kind > 4) throw new TypeError("the pixels are damaged")
    for (let i = 1; i < line; i++) {
      const at = start + i, left = i > step ? rows[at - step]! : 0, up = start > 0 ? rows[at - line]! : 0
      if (kind === 1) rows[at]! += left
      else if (kind === 2) rows[at]! += up
      else if (kind === 3) rows[at]! += left + up >> 1
      else if (kind === 4) {
        const corner = i > step && start > 0 ? rows[at - line - step]! : 0, all = left + up - corner
        const a = Math.abs(all - left), b = Math.abs(all - up), c = Math.abs(all - corner)
        rows[at]! += a <= b && a <= c ? left : b <= c ? up : corner
      }
    }
  }
}

async function read(bytes: Uint8Array, black: number, white: number, middle: Flat, cell: number): Promise<Land> {
  const { width, height, step, clear, parts } = parse(bytes,
    `With 8 bits, land has steps of ${Number(((white - black) / 255).toPrecision(2))} between ${black} and ${white}`)
  // This refuses a size before there is room for its pixels.
  const grid = gridAround(middle, cell, width - 1, height - 1), line = 1 + width * step
  const rows = await inflate(parts, line * height)
  unfilter(rows, line, step)
  const view = new DataView(rows.buffer)
  return fill(grid, (i, j) => {
    const pixel = j * line + 1 + i * step, value = view.getUint16(pixel)
    if (value === clear || step === 4 && view.getUint16(pixel + 2) === 0) return hole
    return Math.round((black + value / 65535 * (white - black)) / cell * fine)
  })
}

/**
 * Load a land from a grey PNG with 16 bits a pixel, which programs for landscapes write. A pixel is a corner of cells, so
 * 513 by 513 pixels are 512 by 512 cells. The top of the image is where z is lowest. A pixel that is wholly clear is a hole.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Asset } from "arcadekit/assets"
 * import { Land } from "arcadekit/land"
 *
 * const valley = Land.image("/valley.png", { heights: [-20, 140], cell: 2 })
 * const load = Asset.acquire(valley).pipe(Effect.provide(Asset.layer()))
 * ```
 *
 * @since 1.0.0-alpha.3
 */
export function image(url: string, options: Drawn): Asset.Ref<Land> {
  // The file comes later, so take what is checked here and not what the options hold by then.
  const { heights: [black, white], at: { x, z } = { x: 0, z: 0 }, cell = 1, sha256 } = options, middle = { x, z }
  checkCell(cell)
  checkMiddle(middle)
  if (!(black < white)) throw new RangeError(`Expected \`heights\` to go from low to high, found ${black} to ${white}`)
  if (![black, white].every(height => fits(Math.round(height / cell * fine)))) throw new RangeError(`Expected \`heights\` within ${hole / fine * cell} of 0, found ${black} to ${white}`)
  return Asset.from(url, Asset.loader("land", {
    decode: bytes => Effect.tryPromise({
      try: () => read(bytes, black, white, middle, cell),
      catch: cause => new TypeError(`${url}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    }),
    size: land => ({ cpuBytes: partsOf(land).tiles.length * size * size * 4, gpuBytes: 0 })
  }), sha256 === undefined ? {} : { sha256 })
}
