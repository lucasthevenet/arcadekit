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
  make: Effect.fn(function*({ course }) {
    const x = yield* Node.state(course.start)
    yield* Node.process(Effect.flatMap(Node.delta, dt => x.update(x => x + course.speed * dt)))
    return { x: x.get }
  })
}) {}
const SprintGame = Node.simulation(Sprint)
```

A tick cannot wait, so a game never loads anything itself. A node of the page does, with `Node.fork`, and starts the game when it has what it needs.

```ts
class Run extends Node.Service<Run>()("Run", {
  make: Effect.fn(function*({ course }: { readonly course: typeof Course.Type }) {
    const match = yield* Session.add("Match", SprintGame, { props: { course } })
    yield* Node.follow(Sprint, Track, { in: match })
    const car = yield* Node.load(Art.car)
    return { ready: Effect.map(car, car => car !== undefined) }
  })
}) {}

class Garage extends Node.Service<Garage>()("Garage", {
  make: Effect.gen(function*() {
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

The course arrives in the game as props. That keeps the simulation synchronous, and the player sees a loading error instead of a stuck game. The forked Effect has a scope of its own, so it gives the lease back when it is done.

## Load what a node draws

`Node.load` holds an asset for as long as the node lives. It gives an Effect, which is `undefined` until the asset is there. A shape that is bound to it is not drawn before.

```ts
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

class Track extends Node.Service<Track>()("Track", {
  make: Effect.fn(function*({ x }: Node.Observed<typeof Sprint>) {
    const car = yield* Node.load(Art.car)
    yield* Draw2D.Image.add("Car", { image: car, x: Node.between(x), y: 68, width: 48, height: 32 })
  })
}) {}

const picture = Browser.surface(Run, { size: [480, 160], label: "Race track", until: run => run.ready })

const GarageView = Browser.node(Garage, Effect.fn(function*(h, garage) {
  return h.main((yield* garage.failed) ? "Course unavailable" : h.nodes(picture))
}))

const play = (element: HTMLElement) =>
  Browser.run(GarageView, element).pipe(Effect.provide([Asset.layer({ retries: 2 }), Canvas.layer]))
```

A page with a node that loads needs an `Asset.Store`. The game itself needs none. `Run` and `Track` ask for the same car, so they share it. `until` keeps the surface empty before `Run` is ready, so its first frame is never without the car. Leave it out, and everything else is drawn meanwhile.

**The node owns the lease, not the game.** A `Track` that ends gives it back. The store's idle cache usually answers the next acquisition at once. Provide the layer around the whole `Browser.run` so the store outlives its leases.

If an asset that a node draws fails to load, `Browser.run` logs the reason and fails with it. To go on without it, load it with `Asset.acquire` in `Node.fork`, as the garage does. End that Effect with `Effect.never` to hold the lease for as long as the node lives.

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
- `Asset.bytes` and `Asset.text` load binary data and UTF-8. `Asset.json` checks a synchronous Effect Schema and rejects excess fields. `Asset.texture` creates a browser `ImageBitmap` for `Draw2D` and closes it on release. For a shape of `Draw3D`, use [`Three.texture`](/guides/renderers/#put-a-picture-on-a-shape). `Asset.sound` supplies encoded bytes to the mixer. `Asset.gltf` exposes encoded `{ kind, url, bytes }` for a renderer. Treat shared buffers as read-only.
- For another format use `Asset.from(url, Asset.loader(kind, { decode, upload, size, release }))`. Only `decode` is required. Decode and upload return scoped Effects. Use `Effect.acquireRelease` for intermediate resources. `size(value, byteLength)` reports `{ cpuBytes, gpuBytes }` and defaults to the download length on CPU. The optional `release(value)` Effect can await pending device work before freeing the resource.
