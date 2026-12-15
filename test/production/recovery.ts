import { Effect, Option, Schema } from "effect"
import { Asset } from "arcadekit/assets"
import { WebGL } from "arcadekit/browser"
import { IndexedDB, Save } from "arcadekit/save"

function check(value: boolean, message: string) {
  if (!value) throw new Error(message)
}

/** Exercise the real loader with controlled responses. Never fetch a third-party URL. */
export const recoverAssets = Effect.scoped(Effect.gen(function*() {
  let requests = 0
  const store = yield* Asset.make({
    retries: 1, retryDelayMs: 1,
    fetch: async () => {
      requests++
      if (requests === 1) return new Response(null, { status: 503 })
      if (requests === 2) return new Response("wrong bytes")
      return new Response("hello")
    }
  })
  const sha256 = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
  const ref = Asset.text("/fixture", { sha256, fallback: { url: "/unused", sha256 } })
  const failure = yield* Effect.scoped(Effect.flip(store.acquire(ref)))
  check(requests === 2 && failure.stage === "integrity", "Integrity failure was not isolated after the retry")
  const value = yield* Effect.scoped(store.acquire(ref))
  check(requests === 3 && value === "hello", "A failed asset poisoned its cache entry")
  yield* store.clear
  const stats = yield* store.stats
  check(stats.leases === 0 && stats.resident === 0 && stats.loading === 0, "Asset cache leaked a resource")
  return { requests, rejected: failure.stage, leases: stats.leases }
}))

const resume = Save.define("flight-check", { version: 1, schema: Schema.String })

function remove(database: string) {
  return Effect.promise(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(database)
    request.onblocked = () => reject(new Error("A save connection remained open"))
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  }))
}

/** Use a unique temporary database and close it before deleting it, including on interruption. */
export function recoverSave(checkpoint: string) {
  return Effect.scoped(Effect.gen(function*() {
    const database = "arcadekit-validation-" + crypto.randomUUID()
    const slot = "run"
    yield* Effect.addFinalizer(() => remove(database))
    yield* Effect.gen(function*() {
      yield* resume.write({ slot, value: checkpoint, expectedRevision: 0 })
      yield* resume.write({ slot, value: "broken checkpoint", expectedRevision: 1 })
      const stale = yield* Effect.flip(resume.write({ slot, value: "stale", expectedRevision: 1 }))
      check(stale._tag === "Conflict", "Stale writer was accepted")
    }).pipe(Effect.provide(IndexedDB.layer(database)))
    return yield* Effect.gen(function*() {
      const latest = Option.getOrThrow(yield* resume.read(slot))
      const prior = Option.getOrThrow(yield* resume.readPrevious(slot))
      check(latest.revision === 2 && prior.revision === 1 && prior.value === checkpoint, "Save history was lost")
      return { latest, prior }
    }).pipe(Effect.provide(IndexedDB.layer(database)))
  }))
}

function contextEvent(canvas: HTMLCanvasElement, name: string, trigger: () => void) {
  return Effect.callback<void>(resume => {
    const event = () => resume(Effect.void)
    canvas.addEventListener(name, event, { once: true })
    trigger()
    return Effect.sync(() => canvas.removeEventListener(name, event))
  }).pipe(Effect.timeout("8 seconds"))
}

/** Force a loss through Arcadekit's WebGL lifecycle if the browser exposes the extension. */
export const recoverGraphics = Effect.scoped(Effect.gen(function*() {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 8
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true })
  if (!gl) return "WebGL 2 unavailable"
  const extension = gl.getExtension("WEBGL_lose_context")
  if (!extension) return "Loss extension unavailable"
  let resets = 0, draws = 0
  const device = yield* WebGL.open("validation", canvas, [8, 8], 0, {}, async () => ({
    reset() { resets++ },
    resize([width, height]) { canvas.width = width; canvas.height = height },
    present() {
      gl.clearColor(0, 1, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      draws++
    },
    destroy() { extension.loseContext() }
  }))
  device.present([], 0, 0)
  yield* contextEvent(canvas, "webglcontextlost", () => extension.loseContext())
  device.resize([16, 12])
  device.present([], 0, 1)
  check(resets === 1 && draws === 1, "Renderer continued presenting while lost")
  yield* Effect.sleep(40)
  yield* contextEvent(canvas, "webglcontextrestored", () => extension.restoreContext())
  device.present([], 0, 2)
  const pixel = new Uint8Array(4)
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  check(draws === 2 && gl.drawingBufferWidth === 16 && pixel[1] === 255, "WebGL failed to redraw after restoration")
  return "Restored"
}))
