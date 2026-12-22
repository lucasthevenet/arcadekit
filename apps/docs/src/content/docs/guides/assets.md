---
title: "Load assets"
topics: [assets]
---

Declare references once and reuse them across scenes. Declaring a reference, bundle or manifest does no I/O.

```ts
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

const Course = Schema.Struct({ start: Schema.Int, speed: Schema.Int })
const Art = Asset.bundle("sprint", {
  course: Asset.json("/course.json", Course),
  car: Asset.texture("/car.webp", { fallback: "/car.png" }),
  chime: Asset.sound("/finish.ogg")
})
const manifest = Manifest.version("1", Art)

const Sprint = Scene.simulation({
  name: "Sprint",
  props: Schema.Struct({ course: Course }),
  model: Schema.Struct({ x: Schema.Int })
})

const SprintLogic = Sprint.logic({
  init: $ => ({ x: $.props.course.start }),
  step: $ => $.evolve({ x: x => x + $.props.course.speed })
})

class Ready extends Message.make("Ready", { input: { course: Course } }) {}

const Garage = Scene.local({
  name: "Garage", messages: [Ready],
  model: Schema.Struct({ asked: Schema.Boolean, course: Schema.UndefinedOr(Course) })
})

const GarageLogic = Garage.logic({
  init: () => ({ asked: false, course: undefined }),
  update: { Ready: ($, { course }) => $.evolve({ course }) },
  step: $ =>
    $.model.asked ? $ : $.evolve({ asked: true }).run(
      Effect.map(Asset.acquire(Art.course), course => new Ready({ course }))
    ),
  children: ({ model }) => ({
    sprint: model.course !== undefined && Session.local(SprintLogic, { props: { course: model.course } })
  })
})
```

A commit is synchronous, so a simulation scene never waits for a loader. Data it needs before `init` reaches it as `props` from the local scene above it, which is the only tier that may run an Effect: `$.run` waits outside the tick and its result comes back as that scene's own message, so the session is selected on the first commit after the course is in hand. A local scene's effect may not fail, so turn a load failure into a message the view can show.

## Give each panel its own assets

```ts
import { Canvas, Browser } from "arcadekit/browser"

const track = Canvas.scene(SprintLogic).withAssets({ car: Art.car }).make({
  size: [480, 160],
  view: h => h.image("car", {
    image: h.assets.car, x: h.lerp(m => m.x), y: 68, width: 48, height: 32
  })
})

const sprint = Browser.scene(SprintLogic).make({ view: h => h.div(h.viewport(track, { label: "Coral Loop" })) })
const screen = Browser.scene(GarageLogic).make({ view: h => h.main(h.children.sprint(sprint)) })

const play = (element: HTMLElement) =>
  Browser.run(screen, element, { actions: [Pad] }).pipe(Effect.provide(Asset.layer({ retries: 2 })))
```

`withAssets` adds `Asset.Store` to the panel's requirements, not to the scene's, and it reaches `Browser.run` through every view that draws the panel. `h.assets` holds each loaded value under its own name.

**The surface owns the lease, not the scene.** A panel with a `size` of its own acquires its manifest in that surface's scope before the first draw, so its first frame is never blank, and the lease ends when the surface closes. A panel without a size is drawn inside another panel's surface: that surface acquires the manifest the first time it draws the panel, the panel draws nothing until the values are in hand, and its siblings keep drawing meanwhile. The surface checks its leases at the first draw of each commit and gives back the lease of every panel it did not draw during the previous commit, so a panel that blinks for one commit keeps its manifest and one that leaves the tree gives it back. The store's idle cache usually answers the next acquisition at once.

**The placement pass has no assets.** The commit asks a view which children it places before anything is loaded, so `h.assets` holds no values there and a view must not decide its children from them. Read the model, the props, the tick or an action instead.

An asset the store could not load is never swallowed: `Browser.run` fails with `Asset.LoadError`, whichever panel declared it. Provide the layer around the whole host so the store outlives its leases. Run the [Canvas example](../../../../../../examples/assets/assets-canvas.ts) on localhost or HTTPS with `Effect.runFork(play(element))` and press Space to send the car back to the start.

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
