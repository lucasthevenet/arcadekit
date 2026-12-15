import type { Sample } from "../internal/trace.js"

/** The inspector can request work. Only the host consumes requests and drives the clock. */
export const Host = Symbol("arcadekit/BrowserHost")

export interface Controlled {
  readonly [Host]: {
    readonly canvas: HTMLCanvasElement
    readonly size: readonly [number, number]
    readonly afterDraw: (observer: () => void) => () => void
    readonly paused: boolean
    readonly closed: boolean
    readonly hold: (sample?: Sample) => void
    readonly step: () => void
    readonly resume: () => void
  }
}
