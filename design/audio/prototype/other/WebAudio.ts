/** The device of a browser. It replaces `WebAudio` of `arcadekit/browser`. */
import type * as Layer from "effect/Layer"
import type { Asset } from "arcadekit/assets"
import type { AudioError, Device } from "./Audio.ts"

export interface Settings {
  /** Voices at once, 32 by default. */
  readonly maxVoices?: number
  readonly latencyHint?: AudioContextLatencyCategory | number
  /** Share a context. Its owner closes it. Otherwise this layer makes one and closes it. */
  readonly context?: AudioContext
  /** Whose gestures unlock the device. The document by default. */
  readonly gestures?: EventTarget
  /** Go on while the page is hidden. Otherwise the device stands still until the page is back. */
  readonly playsHidden?: boolean
}

/** It unlocks itself with the first gesture that the browser accepts, and stands still while the page is hidden. */
export const layer = (_: Settings = {}): Layer.Layer<Device, AudioError, Asset.Store> => { throw new Error("a sketch") }
