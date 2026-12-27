import { Effect, Layer } from "effect"
import { Platform } from "../game/platform.ts"

const key = "ion-rush:solstice:v1"
function readBest() {
  try {
    const ticks = Number(localStorage.getItem(key))
    if (ticks > 0 && Number.isSafeInteger(ticks)) return ticks
  } catch {
    /* Storage may be unavailable in a private window. */
  }
  return null
}

export const platform = Layer.sync(Platform)(() =>
  Platform.of({
    best: readBest(),
    save: ticks =>
      Effect.sync(() => {
        try {
          localStorage.setItem(key, String(ticks))
        } catch {
          /* Keep the in-memory record. */
        }
      })
  })
)
