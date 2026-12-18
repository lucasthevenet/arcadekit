---
title: "Load assets"
topics: [assets]
---

Declare references once and reuse them across scenes. Declaring a reference, bundle or manifest does no I/O.

```ts
import { Effect, Schema } from "effect"
import { Scene, Tick } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

const Course = Schema.Struct({ start: Schema.Int, speed: Schema.Int })
const Art = Asset.bundle("sprint", {
  course: Asset.json("/course.json", Course),
  car: Asset.texture("/car.webp", { fallback: "/car.png" }),
  chime: Asset.sound("/finish.ogg")
})
const manifest = Manifest.version("1", Art)

const Sprint = Scene.define({
  name: "Sprint", clock: Tick.fixed(60),
  prepared: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
}).logic({
  init: $ => ({ x: $.prepared.course.start }),
  step: $ => $.evolve({ x: x => x + $.prepared.course.speed })
})

const loadCourse = Scene.prepare(Sprint, Effect.gen(function*() {
  const course = yield* Asset.acquire(Art.course)
  return { course }
}))

const Circuit = Sprint.pipe(Scene.withPreparation(loadCourse))
```

A scene with `prepared` needs one data preparation. Its callback can read validated `props`. The engine checks the result against the type side of the schema, freezes it and passes it to `init`, ticks and views. Checkpoints encode that data so restore works offline. Keep it small and JSON-compatible. Restoring a checkpoint skips the data loader and reacquires any `Scene.resources` hooks. For fixture data, pass `Sprint.pipe(Scene.withPrepared({ course: { start: 0, speed: 2 } }))` to a host. For low-level tests, use `Sprint.initial({}, { prepared: data })` or `Story.start(Sprint, {}, { prepared: data })`.

## Give each view its own assets

```ts
import { BrowserHost, Canvas } from "arcadekit/browser"

const screen = Canvas.scene(Circuit).withAssets({ car: Art.car }).make({
  size: [480, 160],
  view: h => h.image("car", {
    image: h.assets.car, x: h.lerp(m => m.x), y: 68, width: 48, height: 32
  })
})

const play = (canvas: HTMLCanvasElement) =>
  BrowserHost.run(screen, {}, canvas).pipe(Effect.provide(Asset.layer({ retries: 2 })))
```

Provide the layer around the entire game or host so the store outlives its leases. The browser waits for the incoming view's assets before switching. A paused or sleeping scene keeps its leases. If a child fails to load, the runtime releases the resources acquired for the new children and keeps the previous children installed. The headless game loads only the course. Run the [Canvas example](../../../../../../examples/assets/assets-canvas.ts) on localhost or HTTPS with `Effect.runFork(play(canvas))` and press Space to restart.

Define child views once, outside `view`. Selecting a different view of the same instance keeps the old presentation and controls until the new assets are ready. Selecting another view cancels the pending load. If a presentation-only swap fails, the host logs a warning and keeps the old view. Select a different view and switch back to retry. Omission releases that view's assets while the simulation continues.

## Loading and lifetime

| API | Behavior |
| --- | --- |
| `Asset.acquire(ref)` | Return a typed value and hold a lease until the current scope closes. |
| `Asset.load(Art)` | Load a bundle or record and return its named values. A failed batch releases successful siblings. |
| `Asset.preload([Art.car, Art.chime], { concurrency: 2 })` | Hold leases for a list of references. `Asset.prefetch` warms the cache and immediately drops the leases. |
| `Asset.progress` | Stream queue, transfer, retry, fallback, completion, cancellation and eviction events. A slow subscriber retains the latest 256 events. Batch `onProgress` reports completed items and total. |
| `Asset.stats` | Read loading, resident, idle and lease counts with estimated CPU and GPU bytes. |
| `Asset.invalidate(ref)` | Let the next acquisition reload. Existing leases keep their original value until released. |
| `Asset.clear` | Release idle entries. Closing the store releases all remaining resources. |

The cache key is the reference object. Concurrent callers sharing a reference share the work, including dependency loads. Interrupting the last waiter cancels the fetch. Reusing a URL with a different schema or loader creates a separate entry. `yield* Asset.Store` returns the service, including a synchronous `peek(ref)` that returns an `Option` without taking a lease. `yield* Asset.make(settings)` creates an independent scoped store.

The in-memory cache defaults to 256 entries, 64 MiB of CPU data and 128 MiB of GPU data. Set `maxEntries`, `cpuBytes` and `gpuBytes` to change the limits. Eviction selects the least recently used idle entry. Leased values can exceed the budgets. Use `maxEntries: 0` for immediate release after the last lease.

## Sources and loaders

- Set `sha256` to the hex digest of the downloaded bytes to pin simulation data. Web Crypto verifies it before decode. Verified references need a hash on each alternative source too. A mismatch stops loading with `Asset.LoadError` at stage `integrity`. The [course definition](../../../../../../examples/assets/assets.ts) includes a working digest.
- `Manifest.version` produces serializable source metadata. Set `variants: { mobile: "/small.png" }` on a reference and `variants: ["mobile"]` on the store to select a source. The first matching variant wins, or the default URL if none match. An explicit `fallback` handles a fetch, decode or upload failure.
- The store runs up to six transfers and decodes concurrently. Higher `priority` values go first among queued requests. Dependencies acquire leases before a dependent takes a slot. Retries default to zero. Network errors, 408, 429 and server errors can retry with exponential backoff starting at `retryDelayMs` (100 ms by default). Override `fetch` for testing or authenticated requests.
- `Asset.bytes` and `Asset.text` load binary data and UTF-8. `Asset.json` checks a synchronous Effect Schema and rejects excess fields. `Asset.texture` creates a browser `ImageBitmap` and closes it on release. `Asset.sound` supplies encoded bytes to the mixer. `Asset.gltf` exposes encoded `{ kind, url, bytes }` for a renderer. Treat shared buffers as read-only.
- For another format use `Asset.from(url, Asset.loader(kind, { decode, upload, size, release }))`. Only `decode` is required. Decode and upload return scoped Effects. Use `Effect.acquireRelease` for intermediate resources. `size(value, byteLength)` reports `{ cpuBytes, gpuBytes }` and defaults to the download length on CPU. The optional `release(value)` Effect can await pending device work before freeing the resource.
