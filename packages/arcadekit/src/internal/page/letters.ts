/** How wide a text is, and where it breaks. Every renderer writes a text as a 2D canvas does, so that is asked. */
import { typefaces, type Typefaces } from "../../browser/pictures.js"

/** How far a font goes above and below the line it is written on. */
export interface Metrics {
  readonly above: number
  readonly below: number
}
interface Known extends Metrics {
  readonly widths: Map<string, number>
}

/** Texts that are remembered for one font. A clock or a score would otherwise add another one again and again. */
const most = 2048
const fonts = new Map<string, Known>()
let pen: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null | undefined
let faces: Typefaces | undefined, state = ""

function open() {
  if (typeof document !== "undefined") return document.createElement("canvas").getContext("2d")
  return typeof OffscreenCanvas === "undefined" ? null : new OffscreenCanvas(1, 1).getContext("2d")
}

/** Forget what was measured before a font of the page came in. */
export function refresh() {
  faces ??= typefaces()
  if (faces.state === state) return
  state = faces.state
  fonts.clear()
}

function known(font: string): Known {
  const found = fonts.get(font)
  if (found) return found
  if (pen === undefined) pen = open()
  let made: Known
  if (pen) {
    pen.font = font
    const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = pen.measureText("")
    made = { above, below, widths: new Map() }
  } else {
    const size = sizeOf(font)
    made = { above: size, below: size / 4, widths: new Map() }
  }
  fonts.set(font, made)
  return made
}
/** A test without a browser has no fonts. Each letter is half as wide as the font is high there, on every machine. */
const sizeOf = (font: string) => Number(/(\d*\.?\d+)px/.exec(font)?.[1] ?? 16)

export const metrics = (font: string): Metrics => known(font)

export function widthOf(font: string, text: string): number {
  const { widths } = known(font), found = widths.get(text)
  if (found !== undefined) return found
  if (pen) pen.font = font
  const width = pen ? pen.measureText(text).width : [...text].length * sizeOf(font) / 2
  if (widths.size >= most) widths.clear()
  widths.set(text, width)
  return width
}

/** Room that is a little too small because of how numbers are rounded is enough. */
const fits = (font: string, text: string, width: number) => widthOf(font, text) <= width + 0.01

/** The text, or as much of its start as there is room for, with an ellipsis after it. */
export function cut(font: string, text: string, width: number, more = false): string {
  if (!more && fits(font, text, width)) return text
  const letters = [...text]
  let low = 0, high = letters.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(font, `${letters.slice(0, middle).join("").trimEnd()}…`, width)) low = middle
    else high = middle - 1
  }
  return `${letters.slice(0, low).join("").trimEnd()}…`
}

/** What stays together on a line: a word, or one sign of a script that has no spaces, with the marks that end it. */
const parts = /\s+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}][、。，．！？」』）ー]*|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu

/** Break a text into lines, where it says so and, with a `width`, where there is no more room. */
export function linesOf(font: string, text: string, width?: number): readonly string[] {
  const paragraphs = text.split("\n")
  if (width === undefined) return paragraphs
  return paragraphs.flatMap(paragraph => {
    const lines: string[] = []
    let line = ""
    for (const part of paragraph.match(parts) ?? []) {
      if (fits(font, (line + part).trimEnd(), width)) line += part
      else {
        if (line.trim()) lines.push(line.trimEnd())
        line = ""
        // A word that is longer than a whole line goes on in the next one.
        for (const letter of part.trimStart()) {
          if (line && !fits(font, line + letter, width)) {
            lines.push(line)
            line = ""
          }
          line += letter
        }
      }
    }
    return [...lines, line.trimEnd()]
  })
}
