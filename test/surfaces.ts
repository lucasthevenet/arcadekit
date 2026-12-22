/** Mount a tree on a page and run its clock by hand, for a test that looks at the native surface underneath. */
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import type { Browser } from "arcadekit/browser"

/** What a page would keep between runs, in memory. */
export const services = Layer.mergeAll(
  Layer.provide(Input.layerBindings({ key: "surfaces" }), KeyValueStore.layerMemory),
  Asset.layer({ maxEntries: 0 })
)

/** An element of the page for as long as the scope lives. */
export const stage = Effect.acquireRelease(
  Effect.sync(() => document.body.appendChild(document.createElement("div"))),
  element => Effect.sync(() => element.remove())
)

const still = { alpha: 1, dropped: 0, backlog: 0 }

/** Draw one frame of every surface. A surface that failed throws its cause here. */
export function present<E, PR>(handle: Browser.Handle<E, PR>, time = 0) {
  const failed = handle.draw(still, time)
  if (failed) throw failed
}

/** Keep drawing until something is true. A device opens on its own time, and paints with the first frame after that. */
export const presentUntil = <E, PR>(handle: Browser.Handle<E, PR>, done: () => boolean) =>
  Effect.gen(function*() {
    for (let tries = 0; tries < 400; tries++) {
      present(handle)
      if (done()) return
      yield* Effect.sleep("10 millis")
    }
    throw new Error("The surface never got there")
  })
