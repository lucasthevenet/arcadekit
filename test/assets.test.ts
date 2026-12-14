import { strict as assert } from "node:assert"
import { createHash } from "node:crypto"
import { test } from "node:test"
import { Effect, Exit, Fiber, Option, Schema, Scope, Stream } from "effect"
import { Asset, Manifest } from "arcadekit/assets"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("4 seconds")))

const digest = (text: string) => createHash("sha256").update(text).digest("hex")

function gate() {
  let resolve: (response: Response) => void
  const signals: AbortSignal[] = []
  const fetch: Asset.Settings["fetch"] = (_, { signal }) => new Promise((done, reject) => {
    signals.push(signal)
    resolve = done
    signal.addEventListener("abort", () => reject(signal.reason), { once: true })
  })
  return { fetch, signals, send: (value: string) => resolve(new Response(value)) }
}

function until(check: () => boolean) {
  return Effect.gen(function*() {
    while (!check()) yield* Effect.yieldNow
  })
}

test("two waiters share a download and the first can leave without aborting the other", () =>
  run(Effect.gen(function*() {
    const slow = gate()
    const store = yield* Asset.make({ fetch: slow.fetch })
    const ref = Asset.text("/level")
    const first = yield* Effect.forkChild(store.acquire(ref), { startImmediately: true })
    const next = yield* Effect.forkChild(store.acquire(ref), { startImmediately: true })
    yield* until(() => slow.signals.length > 0)
    assert.equal((yield* store.stats).leases, 2)
    yield* Fiber.interrupt(first)
    assert.equal(slow.signals[0]!.aborted, false)
    assert.equal((yield* store.stats).leases, 1)
    assert.ok(Option.isNone(store.peek(ref)))
    slow.send("shared")
    assert.equal(yield* Fiber.join(next), "shared")
    assert.equal(yield* store.acquire(ref), "shared")
    assert.equal(slow.signals.length, 1)
    assert.equal(Option.getOrThrow(store.peek(ref)), "shared")
    assert.deepEqual(yield* store.stats, { resident: 1, idle: 0, leases: 2, cpuBytes: 6, gpuBytes: 0, loading: 0 })
  })))

test("closing a consumer scope wakes its waiter even while the shared worker is blocked", () =>
  run(Effect.gen(function*() {
    const slow = gate()
    const store = yield* Asset.make({ fetch: slow.fetch })
    const ref = Asset.text("/tiles")
    const consumer = yield* Scope.make()
    const acquire = store.acquire(ref).pipe(Scope.provide(consumer))
    const first = yield* Effect.forkChild(Effect.flip(acquire), { startImmediately: true })
    const second = yield* Effect.forkChild(store.acquire(ref), { startImmediately: true })
    yield* Scope.close(consumer, Exit.void)
    assert.equal((yield* Fiber.join(first)).stage, "closed")
    assert.equal((yield* store.stats).leases, 1)
    assert.equal(slow.signals[0]!.aborted, false)
    slow.send("tiles")
    assert.equal(yield* Fiber.join(second), "tiles")
  })))

test("the last waiter aborts the transfer and a later acquisition starts cleanly", () =>
  run(Effect.gen(function*() {
    const slow = gate()
    const ref = Asset.text("/level")
    const store = yield* Asset.make({ fetch: slow.fetch, retries: 2, concurrency: 1 })
    const first = yield* Effect.forkChild(store.acquire(ref))
    yield* until(() => slow.signals.length > 0)
    yield* Fiber.interrupt(first)
    assert.equal(slow.signals[0]!.aborted, true)
    assert.equal((yield* store.stats).loading, 0)
    const second = yield* Effect.forkChild(store.acquire(ref))
    yield* until(() => slow.signals.length > 1)
    slow.send("retry")
    assert.equal(yield* Fiber.join(second), "retry")
  })))

test("bounded scheduling promotes a queued ref, keeps FIFO ties and removes cancelled work", () =>
  run(Effect.gen(function*() {
    const slow = gate()
    const urls: string[] = []
    const store = yield* Asset.make({
      concurrency: 1, fetch: async (url, init) => {
        urls.push(url)
        return url === "first" ? slow.fetch(url, init) : new Response(url)
      }
    })
    const start = (ref: Asset.Any, priority: number) =>
      Effect.forkChild(store.acquire(ref, { priority }), { startImmediately: true })
    const first = yield* start(Asset.text("first"), 0)
    yield* until(() => urls.length > 0)
    const queued = Asset.text("promoted")
    const low = yield* start(Asset.text("low"), 0)
    const cancelled = yield* start(Asset.text("cancelled"), 20)
    const shared = yield* start(queued, -1)
    const tie = yield* start(Asset.text("tie"), 0)
    const fast = yield* start(queued, 1)
    yield* Effect.yieldNow
    yield* Fiber.interrupt(cancelled)
    assert.deepEqual(urls, ["first"])
    slow.send("ok")
    for (const fiber of [first, low, shared, tie, fast]) yield* Fiber.join(fiber)
    assert.deepEqual(urls, ["first", "promoted", "low", "tie"])
    assert.equal((yield* store.stats).loading, 0)
  })))

test("manifest versions describe sources without embedding loaders or leases", () => {
  const grid = Asset.bytes("grid")
  const refs = Asset.bundle("map", {
    tile: Asset.texture("tile", { priority: 3, dependencies: [grid], variants: { mobile: "small" }, fallback: "safe" }),
    track: Asset.json("course", Schema.Int, { sha256: digest("1").toUpperCase() })
  })
  assert.deepEqual(JSON.parse(JSON.stringify(Manifest.version("v1", refs))), {
    name: "map", version: "v1", entries: {
      tile: { kind: "texture", priority: 3, source: { url: "tile" }, variants: { mobile: { url: "small" } },
        fallback: { url: "safe" }, dependencies: [{ url: "grid" }] },
      track: { kind: "json", priority: 0, source: { url: "course", sha256: digest("1") }, variants: {}, dependencies: [] }
    }
  })
  assert.ok(Object.isFrozen(refs.tile.variants))
  assert.throws(() => Asset.text("foo", { sha256: "invalid" }), /SHA-256/)
  assert.throws(() => Asset.text("foo", { sha256: digest(""), fallback: "oops" }), /hash/)
  assert.throws(() => Asset.make({ concurrency: 0 }), /concurrency/)
  assert.throws(() => Asset.preload([], { concurrency: -1 }), /concurrency/)
})

test("schema decoding is strict and failures are retryable without poisoning the cache", () =>
  run(Effect.gen(function*() {
    const ref = Asset.json("course", Schema.Struct({ levels: Schema.Array(Schema.NumberFromString) }))
    const replies = ["{", '{"levels":[1]}', '{"levels":[],"extra":1}', '{"levels":["42"]}']
    const store = yield* Asset.make({ fetch: async () => new Response(replies.shift()) })
    for (let i = 0; i < 3; i++) {
      const error = yield* Effect.flip(store.acquire(ref))
      assert.ok(error instanceof Asset.LoadError)
      assert.equal(error.stage, "decode")
      assert.equal(error.url, "course")
      assert.equal((yield* store.stats).leases, 0)
    }
    const value = yield* store.acquire(ref)
    assert.deepEqual(value, { levels: [42] })
    assert.ok(Object.isFrozen(value.levels))
    assert.equal(value, yield* store.acquire(ref))
  })))

test("variants, retries, streamed bytes and decode fallback report progress in order", () =>
  run(Effect.gen(function*() {
    const ref = Asset.json("normal", Schema.Int, { variants: { small: "mobile" }, fallback: "fallback" })
    const urls: string[] = []
    const store = yield* Asset.make({
      variants: ["missing", "small"], retries: 1, retryDelayMs: 0, fetch: async url => {
        urls.push(url)
        if (urls.length === 1) return new Response(null, { status: 503 })
        if (url === "mobile") return new Response("x")
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(Uint8Array.of(52))
            controller.enqueue(Uint8Array.of(50))
            controller.close()
          }
        }), { headers: { "content-length": "2" } })
      }
    })
    const log: Asset.Progress[] = []
    const reader = yield* Effect.forkChild(
      Stream.runForEach(store.progress, event => Effect.sync(() => { log.push(event) })), { startImmediately: true }
    )
    assert.equal(yield* store.acquire(ref), 42)
    yield* until(() => log.at(-1)?._tag === "Ready")
    yield* Fiber.interrupt(reader)
    assert.deepEqual(urls, ["mobile", "mobile", "fallback"])
    assert.deepEqual(log.map(e => e._tag), [
      "Queued", "Fetching", "Retry", "Fetching", "Progress", "Fallback", "Fetching", "Progress", "Progress", "Ready"
    ])
    assert.deepEqual(log.flatMap(e => e._tag === "Progress" ? [[e.loaded, e.total]] : []), [[1, undefined], [1, 2], [2, 2]])
  })))

test("integrity failures block decode, retry and fallback, and ordinary 404s are not retried", () =>
  run(Effect.gen(function*() {
    const ref = Asset.text("track", { sha256: digest("ok"), fallback: { url: "backup", sha256: digest("ok") } })
    const urls: string[] = []
    const store = yield* Asset.make({ retries: 2, fetch: async url => {
      urls.push(url)
      if (url === "missing") return new Response(null, { status: 404 })
      return new Response(urls.length === 1 ? "bad" : "ok")
    } })
    assert.equal((yield* Effect.flip(store.acquire(ref))).stage, "integrity")
    assert.deepEqual(urls, ["track"])
    assert.equal(yield* store.acquire(ref), "ok")
    assert.equal((yield* Effect.flip(store.acquire(Asset.bytes("missing")))).status, 404)
    assert.deepEqual(urls, ["track", "track", "missing"])
  })))

test("batch failure rolls back sibling leases, prefetch warms the cache and load returns named values", () =>
  run(Effect.gen(function*() {
    const refs = Asset.bundle("race", {
      theme: Asset.text("theme"), course: Asset.json("course", Schema.Int), chime: Asset.sound("chime"), ship: Asset.gltf("ship")
    })
    const urls: string[] = []
    const fetch = async (url: string) => {
      urls.push(url)
      return new Response(url === "course" ? "1" : url)
    }
    yield* Effect.gen(function*() {
      const failed = yield* Effect.flip(Asset.preload([refs.theme, Asset.json("bad", Schema.Int)], { concurrency: 1 }))
      assert.equal(failed.stage, "decode")
      assert.equal((yield* Asset.stats).leases, 0)
      yield* Asset.prefetch([refs.course, refs.theme])
      assert.equal((yield* Asset.stats).idle, 2)
      const progress: number[] = []
      const assets = yield* Asset.load(refs, { onProgress: p => progress.push(p.completed / p.total) })
      assert.deepEqual(progress, [0.25, 0.5, 0.75, 1])
      assert.equal(assets.theme, "theme")
      assert.equal(assets.course, 1)
      assert.equal(assets.chime.kind, "sound")
      assert.equal(new TextDecoder().decode(assets.ship.bytes), "ship")
      assert.equal(urls.length, 5)
      yield* Asset.clear
      assert.equal((yield* Asset.stats).leases, 4)
    }).pipe(Effect.provide(Asset.layer({ fetch })))
  })))

test("separate CPU and GPU budgets evict the least recently used idle entries and protect live leases", () =>
  run(Effect.gen(function*() {
    for (const budget of [{ cpuBytes: 2 }, { gpuBytes: 8 }, { maxEntries: 2 }]) {
      const closed: string[] = []
      const loader = Asset.loader("sprite", {
        decode: bytes => Effect.succeed(new TextDecoder().decode(bytes)),
        upload: name => Effect.succeed({ name }),
        size: () => ({ cpuBytes: 1, gpuBytes: 4 }),
        release: value => Effect.sync(() => { closed.push(value.name) })
      })
      const store = yield* Asset.make({ ...budget, fetch: async url => new Response(url) })
      const a = Asset.from("a", loader)
      const b = Asset.from("b", loader)
      const c = Asset.from("c", loader)
      for (const ref of [a, b, a]) yield* Effect.scoped(store.acquire(ref))
      const held = yield* store.acquire(c)
      assert.deepEqual(closed, ["b"])
      assert.deepEqual(yield* store.stats, { loading: 0, resident: 2, leases: 1, idle: 1, cpuBytes: 2, gpuBytes: 8 })
      yield* store.clear
      assert.deepEqual(closed, ["b", "a"])
      assert.equal(Option.getOrThrow(store.peek(c)), held)
    }
  })))

test("dependencies stay pinned until parent release, even at concurrency one", () =>
  run(Effect.gen(function*() {
    const log: string[] = []
    const loader = Asset.loader("resource", {
      decode: (_, { url }) => Effect.succeed(url),
      release: value => Effect.sync(() => { log.push("release " + value) })
    })
    const dep = Asset.from("base", loader)
    const parent = Asset.from("parent", loader, { dependencies: [dep] })
    const store = yield* Asset.make({ concurrency: 1, fetch: async url => {
      log.push(url)
      return new Response("")
    } })
    yield* Effect.scoped(store.acquire(parent))
    assert.deepEqual(log, ["base", "parent"])
    assert.equal((yield* store.stats).leases, 1)
    yield* store.clear
    assert.deepEqual(log, ["base", "parent", "release parent", "release base"])
    assert.equal((yield* store.stats).resident, 0)
  })))

test("invalidation reloads on demand and retires the old value only after its last lease", () =>
  run(Effect.gen(function*() {
    const closed: number[] = []
    let version = 0
    const ref = Asset.from("atlas", Asset.loader("atlas", {
      decode: () => Effect.succeed(++version),
      release: value => Effect.sync(() => { closed.push(value) })
    }))
    const owner = yield* Scope.make()
    const store = yield* Asset.make({ fetch: async () => new Response("") }).pipe(Scope.provide(owner))
    const old = yield* Scope.make()
    assert.equal(yield* store.acquire(ref).pipe(Scope.provide(old)), 1)
    yield* store.invalidate(ref)
    assert.ok(Option.isNone(store.peek(ref)))
    assert.equal(yield* Effect.scoped(store.acquire(ref)), 2)
    assert.deepEqual(closed, [])
    yield* Scope.close(old, Exit.void)
    assert.deepEqual(closed, [1])
    assert.equal(Option.getOrThrow(store.peek(ref)), 2)
    yield* Scope.close(owner, Exit.void)
    assert.deepEqual(closed, [1, 2])
    assert.equal((yield* Effect.flip(store.acquire(ref))).stage, "closed")
  })))

test("same-turn interruption clears pending entries and releases queue slots", () =>
  run(Effect.gen(function*() {
    const slow = gate()
    const store = yield* Asset.make({ concurrency: 1, fetch: slow.fetch })
    const ref = Asset.text("level")
    for (let i = 0; i < 10; i++) {
      const fiber = yield* Effect.forkChild(store.acquire(ref), { startImmediately: true })
      yield* Fiber.interrupt(fiber)
    }
    assert.equal((yield* store.stats).loading, 0)
    assert.equal(slow.signals.every(signal => signal.aborted), true)
    const retry = yield* Effect.forkChild(store.acquire(ref), { startImmediately: true })
    slow.send("ok")
    assert.equal(yield* Fiber.join(retry), "ok")
  })))

test("a failed upload releases decoded resources before fallback and shutdown joins release", () =>
  run(Effect.gen(function*() {
    const events: string[] = []
    const record = (event: string) => Effect.sync(() => { events.push(event) })
    const loader = Asset.loader("sprite", {
      decode: (_, { url }) => Effect.acquireRelease(
        Effect.as(record("decode " + url), url),
        name => record("discard " + name)
      ),
      upload: name => name === "large" ? Effect.fail("unsupported") : Effect.succeed(name),
      release: name => record("release " + name)
    })
    const ref = Asset.from("large", loader, { fallback: "small" })
    yield* Effect.scoped(Effect.gen(function*() {
      const store = yield* Asset.make({ fetch: async () => new Response("") })
      assert.equal(yield* store.acquire(ref), "small")
      assert.deepEqual(events, ["decode large", "discard large", "decode small"])
    }))
    assert.deepEqual(events, ["decode large", "discard large", "decode small", "release small", "discard small"])
  })))
