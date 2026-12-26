---
title: "Load assets"
topics: [assets]
---

Declare references once and reuse them everywhere. Declaring a reference, bundle or manifest does no I/O.

```ts
import { Effect, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

const Course = Schema.Struct({ start: Schema.Int, speed: Schema.Int })
const Art = Asset.bundle("sprint", {
  course: Asset.json("/course.json", Course),
  car: Asset.texture("/car.webp", { fallback: "/car.png" }),
  chime: Asset.sound("/finish.ogg")
})
const manifest = Manifest.version("1", Art)

class Sprint extends Node.Service<Sprint>()("Sprint", {
  props: Schema.Struct({ course: Course }),
  make: Effect.fnUntraced(function*({ course }) {
    const x = yield* Node.state(course.start)
    yield* Node.process(x.update(x => x + course.speed))
    return { x: x.get }
  })
}) {}
const SprintGame = Node.simulation(Sprint)
```

A tick cannot wait, so a game never loads anything itself. A node of the page does, with `Node.fork`, and starts the game when it has what it needs.

```ts
class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ course }: { readonly course: typeof Course.Type }) {
    return { match: yield* Session.add("Match", Session.local(SprintGame, { props: { course } })) }
  })
}) {}

class Garage extends Node.Service<Garage>()("Garage", {
  make: Effect.fnUntraced(function*() {
    const failed = yield* Node.state(false)
    const runs = yield* Node.group("Runs", Run)
    yield* Node.fork(Effect.matchEffect(Asset.acquire(Art.course), {
      onSuccess: course => runs.spawn({ course }),
      onFailure: () => failed.set(true)
    }))
    return { failed: failed.get }
  })
}) {}
```

The course arrives in the game as props. That keeps the simulation synchronous, and the player sees a loading error instead of a stuck game. The forked Effect has a scope of its own, so it gives the lease back when it is done. To hold assets for as long as the node lives, end it with `Effect.never`.

## Give each view its own assets

```ts
import { Browser, Canvas } from "arcadekit/browser"

const Track = Canvas.node(Sprint, { size: [480, 160], assets: { car: Art.car } }, h =>
  h.image("car", {
    image: h.assets.car, x: h.lerp(sprint => sprint.x), y: 68, width: 48, height: 32
  }))

const RunView = Browser.node(Run, (h, { match }) =>
  h.div(h.session(match, Track, { label: "Race track" })))

const GarageView = Browser.node(Garage, Effect.fnUntraced(function*(h, garage) {
  return h.main((yield* garage.failed) ? "Course unavailable" : h.nodes(RunView))
}))

const play = (element: HTMLElement) =>
  Browser.run(GarageView, element).pipe(Effect.provide(Asset.layer({ retries: 2 })))
```

A view with `assets` needs an `Asset.Store`, and so does every view that draws it, up to `Browser.run`. The game itself needs none. `h.assets` holds each loaded value under its own name.

**The canvas owns the lease, not the game.** A view with a `size` loads its assets before the first draw, so its first frame is never blank, and the lease ends when the canvas goes away. A view without a size is drawn on the canvas of another view. That canvas loads the assets the first time it draws the node. The node shows nothing until they are there, and everything else keeps drawing meanwhile. Once per tick of the page, the canvas gives back the leases of nodes it has not drawn since the last check. A node that blinks for one tick keeps its assets, and one that is freed gives them back. The store's idle cache usually answers the next acquisition at once.

If an asset of a view, such as the car texture, fails to load, `Browser.run` fails with `Asset.LoadError`. Provide the layer around the whole `Browser.run` so the store outlives its leases.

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

- Set `sha256` to the hex digest of the downloaded bytes to pin simulation data. Web Crypto verifies it before decode. Verified references need a hash on each alternative source too. A mismatch stops loading with `Asset.LoadError` at stage `integrity`.
- `Manifest.version` produces serializable source metadata. Set `variants: { mobile: "/small.png" }` on a reference and `variants: ["mobile"]` on the store to select a source. The first matching variant wins, or the default URL if none match. An explicit `fallback` handles a fetch, decode or upload failure.
- The store runs up to six transfers and decodes concurrently. Higher `priority` values go first among queued requests. Dependencies acquire leases before a dependent takes a slot. Retries default to zero. Network errors, 408, 429 and server errors can retry with exponential backoff starting at `retryDelayMs` (100 ms by default). Override `fetch` for testing or authenticated requests.
- `Asset.bytes` and `Asset.text` load binary data and UTF-8. `Asset.json` checks a synchronous Effect Schema and rejects excess fields. `Asset.texture` creates a browser `ImageBitmap` and closes it on release. `Asset.sound` supplies encoded bytes to the mixer. `Asset.gltf` exposes encoded `{ kind, url, bytes }` for a renderer. Treat shared buffers as read-only.
- For another format use `Asset.from(url, Asset.loader(kind, { decode, upload, size, release }))`. Only `decode` is required. Decode and upload return scoped Effects. Use `Effect.acquireRelease` for intermediate resources. `size(value, byteLength)` reports `{ cpuBytes, gpuBytes }` and defaults to the download length on CPU. The optional `release(value)` Effect can await pending device work before freeing the resource.
