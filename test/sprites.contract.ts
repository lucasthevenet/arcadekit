import { Canvas } from "arcadekit/browser"
import { sheet } from "../examples/sprites/sprites.ts"
declare const image: HTMLImageElement
const h = Canvas.draw
const props = { image, x: 0, y: 0, width: 16, height: 16, region: sheet.frame(2) }
h.sprite("star", props)
// @ts-expect-error a frame index is not a pixel region
h.sprite("star", { ...props, region: 3 })
// @ts-expect-error all four borders required
h.nineSlice("box", { ...props, insets: [4, 4] })
// @ts-expect-error a mask must be a path
h.group("mask", { mask: image })
