import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import * as V from "vgpu"
import { store } from "./resources.js"
import type { Settings } from "./Vgpu.js"

/** One device, with everything the canvases of a game share on it. */
export type Shared = Awaited<ReturnType<typeof open>>

async function withTimestamps(init: V.InitOptions = {}): Promise<V.InitOptions> {
  if (init.adapter) return init
  const { powerPreference, requiredFeatures = [] } = init
  // vgpu refuses to start with a feature that the adapter does not have, so ask the adapter first.
  const adapter = await navigator.gpu?.requestAdapter({ ...(powerPreference && { powerPreference }) })
  return adapter?.features.has("timestamp-query")
    ? { ...init, requiredFeatures: [...requiredFeatures, "timestamp-query"] }
    : init
}

async function open(settings: Settings, forget: () => void) {
  const gpu = await V.init(await withTimestamps(settings.init))
  if (settings.onError) gpu.onError(settings.onError)
  const resources = store(gpu)
  const surfaces = new Set<{ readonly destroy: () => void }>()
  // A test without a browser has no fonts.
  const { fonts } = globalThis.document ?? {}
  const typeface = { loaded: 0 }
  const loaded = () => { typeface.loaded++ }
  fonts?.addEventListener("loadingdone", loaded)
  function close() {
    forget()
    fonts?.removeEventListener("loadingdone", loaded)
    try {
      for (const surface of surfaces) surface.destroy()
      resources.sweep()
    } finally {
      gpu.dispose()
    }
  }
  /**
   * Done once a lost device is taken down. It fails with what a resource threw while it was released. A promise would
   * keep a callback of every closed canvas for as long as the device lives.
   */
  const lost = Deferred.makeUnsafe<void, unknown>()
  void gpu.lost.then(() => {
    Deferred.doneUnsafe(lost, Effect.runSyncExit(Effect.try({ try: close, catch: cause => cause })))
  })
  return {
    gpu, resources, surfaces, close, lost,
    /** How often fonts came in. A text that was written before that may need another one. */
    typeface
  }
}

/** One device per running game for all canvases of a builder. */
export function sharing(settings: Settings) {
  const devices = new WeakMap<Scope.Scope, Promise<Shared>>()
  /** Canvases that ask at the same time wait for the same device. The first to ask after a loss opens another. */
  return (host: Scope.Scope) => Effect.gen(function*() {
    let known: Promise<Shared> | undefined
    while ((known = devices.get(host))) {
      const shared = yield* opened(known)
      // It can be lost while this canvas waits for it, and stays known for a moment after that.
      if (alive(shared)) return shared
    }
    const forget = () => { devices.delete(host) }
    const device = open(settings, forget)
    device.catch(forget)
    devices.set(host, device)
    // A device that did not open has told its canvases, and it left nothing to close.
    yield* Scope.addFinalizer(host, Effect.promise(() => device.then(({ close }) => close(), () => {})))
    return yield* opened(device)
  })
}

/** Whether a device still takes work. vgpu only tells by throwing. */
function alive({ gpu }: Shared) {
  try { return !!gpu.device.limits } catch { return false }
}

const opened = (device: Promise<Shared>) => Effect.tryPromise({ try: () => device, catch: cause => cause })
