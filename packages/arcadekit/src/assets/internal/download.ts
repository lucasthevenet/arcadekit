import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import { LoadError, type Any, type Loaded, type Source } from "../reference.js"

export interface Transport {
  readonly fetch?: (url: string, init: { readonly signal: AbortSignal }) => Promise<Response>
  /** Most preferred first. The default source is used when no variant is available. */
  readonly variants?: readonly string[]
  readonly retries?: number
  readonly retryDelayMs?: number
}

export type Progress = { readonly ref: Any } & (
  | { readonly _tag: "Queued" | "Cancelled" | "Evicted" }
  | { readonly _tag: "Fetching" | "Retry"; readonly url: string; readonly attempt: number }
  | { readonly _tag: "Progress"; readonly url: string; readonly loaded: number; readonly total: number | undefined }
  | { readonly _tag: "Fallback"; readonly url: string; readonly error: LoadError }
  | { readonly _tag: "Ready"; readonly url: string }
  | { readonly _tag: "Failed"; readonly error: LoadError }
)

type Notify = (event: Progress) => void

function request(ref: Any, url: string, transport: Transport, notify: Notify) {
  return Effect.tryPromise({
    try: async signal => {
      const response = await (transport.fetch ?? fetch)(url, { signal })
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new LoadError({ stage: "fetch", url, status: response.status, cause: response.statusText })
      }
      const header = response.headers.get("content-length")
      const total = header && /^\d+$/.test(header) ? Number(header) : undefined
      const reader = response.body?.getReader()
      if (!reader) return new Uint8Array(await response.arrayBuffer())
      const chunks: Uint8Array[] = []
      let loaded = 0
      const cancel = () => { void reader.cancel().catch(() => {}) }
      signal.addEventListener("abort", cancel, { once: true })
      try {
        while (true) {
          signal.throwIfAborted()
          const chunk = await reader.read()
          if (chunk.done) break
          chunks.push(chunk.value)
          loaded += chunk.value.length
          notify({ _tag: "Progress", ref, url, loaded, total })
        }
      } finally {
        signal.removeEventListener("abort", cancel)
        reader.releaseLock()
      }
      if (chunks.length === 1) return chunks[0]!
      const bytes = new Uint8Array(loaded)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
      }
      return bytes
    },
    catch: cause => cause instanceof LoadError ? cause : new LoadError({ stage: "fetch", url, cause })
  })
}

function verify(source: Source, bytes: Uint8Array) {
  return Effect.tryPromise({
    try: async () => {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", Uint8Array.from(bytes))
      const actual = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("")
      if (actual !== source.sha256) throw new Error(`Expected SHA-256 ${source.sha256}, got ${actual}`)
    },
    catch: cause => new LoadError({ stage: "integrity", url: source.url, cause })
  })
}

export function download(ref: Any, settings: Transport, notify: Notify) {
  const variant = settings.variants?.find(name => Object.hasOwn(ref.variants, name))
  const primary = variant === undefined ? ref.source : ref.variants[variant]!
  function attempt(source: Source): Effect.Effect<Loaded<unknown> & { url: string }, LoadError, Scope.Scope> {
    const url = source.url
    const transfer = (index: number): Effect.Effect<Uint8Array, LoadError> => Effect.suspend(() => {
      notify({ _tag: "Fetching", ref, url, attempt: index + 1 })
      return Effect.catch(request(ref, url, settings, notify), error => {
        const retry = !error.status || error.status === 408 || error.status === 429 || error.status >= 500
        if (!retry || index >= (settings.retries ?? 0)) return Effect.fail(error)
        notify({ _tag: "Retry", ref, url, attempt: index + 2 })
        const delay = Math.min(30_000, (settings.retryDelayMs ?? 100) * 2 ** index)
        return Effect.andThen(Effect.sleep(delay), transfer(index + 1))
      })
    })
    return Effect.gen(function*() {
      const bytes = yield* transfer(0)
      if (source.sha256) yield* verify(source, bytes)
      // A failed decode or upload must release its partial work before fallback starts.
      const scope = yield* Scope.fork(yield* Effect.scope)
      const result = yield* ref.loader.load(bytes, source).pipe(
        Scope.provide(scope), Effect.onError(cause => Scope.close(scope, Exit.failCause(cause)))
      )
      return { ...result, url }
    })
  }
  return Effect.catch(attempt(primary), error => {
    if (!ref.fallback || error.stage === "integrity") return Effect.fail(error)
    notify({ _tag: "Fallback", ref, url: ref.fallback.url, error })
    return attempt(ref.fallback)
  })
}
