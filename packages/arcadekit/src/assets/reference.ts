import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { freeze } from "../internal/data.js"

export type Stage = "fetch" | "integrity" | "decode" | "upload" | "closed"
export class LoadError extends Data.TaggedError("AssetLoadError")<{
  readonly url: string
  readonly stage: Stage
  readonly cause: unknown
  readonly status?: number
}> {
  override get message() { return `Asset ${this.stage} failed for ${this.url}` }
}

export interface Source {
  readonly url: string
  /** Lowercase or uppercase hex SHA-256 of the downloaded bytes. */
  readonly sha256?: string
}

export interface Options {
  readonly sha256?: string
  readonly fallback?: string | Source
  readonly variants?: Readonly<Record<string, string | Source>>
  readonly dependencies?: readonly Any[]
  readonly priority?: number
}

export interface Size {
  readonly cpuBytes: number
  readonly gpuBytes: number
}

export interface Loaded<A> extends Size {
  readonly value: A
}

export interface Loader<A> {
  readonly kind: string
  readonly load: (bytes: Uint8Array, source: Source) => Effect.Effect<Loaded<A>, LoadError, Scope.Scope>
}

export interface Ref<A> {
  readonly loader: Loader<A>
  readonly source: Source
  readonly variants: Readonly<Record<string, Source>>
  readonly fallback?: Source
  readonly dependencies: readonly Any[]
  readonly priority: number
}
export type Any = Ref<unknown>
export type Value<T extends Any> = T extends Ref<infer A> ? A : never

type Decode<D> = (bytes: Uint8Array, source: Source) => Effect.Effect<D, unknown, Scope.Scope>
type Upload<D, A> = (decoded: D, source: Source) => Effect.Effect<A, unknown, Scope.Scope>
interface Lifecycle<A> {
  readonly size?: (value: A, byteLength: number) => Size
  readonly release?: (value: A) => Effect.Effect<unknown>
}

function checked<A>(source: Source, stage: Stage, run: () => Effect.Effect<A, unknown, Scope.Scope>) {
  return Effect.suspend(() => {
    try {
      return Effect.mapError(run(), cause => new LoadError({ stage, url: source.url, cause }))
    } catch (cause) {
      return Effect.fail(new LoadError({ stage, url: source.url, cause }))
    }
  })
}

/** Decode in the entry's scope. Use upload for a device-specific second stage. */
export function loader<D, A>(kind: string, ops: Lifecycle<A> & { decode: Decode<D>; upload: Upload<D, A> }): Loader<A>
export function loader<A>(kind: string, ops: Lifecycle<A> & { decode: Decode<A> }): Loader<A>
export function loader<D, A = D>(kind: string, ops: Lifecycle<A> & { decode: Decode<D>; upload?: Upload<D, A> }): Loader<A> {
  if (!kind.trim()) throw new TypeError("Expected a loader name")
  const { decode, upload, size, release } = ops
  function load(bytes: Uint8Array, source: Source) {
    const decoded = checked(source, "decode", () => decode(bytes, source))
    const result = upload
      ? Effect.flatMap(decoded, value => checked(source, "upload", () => upload(value, source)))
      : decoded as unknown as Effect.Effect<A, LoadError, Scope.Scope>
    const managed = release ? Effect.acquireRelease(result, release, { interruptible: true }) : result
    return Effect.map(managed, value => {
      const { cpuBytes, gpuBytes } = size?.(value, bytes.byteLength) ?? { cpuBytes: bytes.byteLength, gpuBytes: 0 }
      if (![cpuBytes, gpuBytes].every(n => Number.isSafeInteger(n) && n >= 0)) throw new RangeError("Invalid asset size")
      return { value, cpuBytes, gpuBytes }
    })
  }
  return Object.freeze({ kind, load })
}

function location(input: Source | string): Source {
  const { url, sha256 } = typeof input === "string" ? { url: input } : input
  if (!url.trim()) throw new TypeError("Expected an asset URL")
  if (sha256 === undefined) return Object.freeze({ url })
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new TypeError("Expected a SHA-256 hex digest")
  return Object.freeze({ url, sha256: sha256.toLowerCase() })
}

/** The reference object is the cache key. Share it between bundles to share its load. */
export function from<A>(url: string, loader: Loader<A>, options: Options = {}): Ref<A> {
  const source = location(options.sha256 === undefined ? url : { url, sha256: options.sha256 })
  const variants = Object.fromEntries(Object.entries(options.variants ?? {}).map(([key, item]) => [key, location(item)]))
  const fallback = options.fallback === undefined ? undefined : location(options.fallback)
  if (source.sha256 && [...Object.values(variants), ...(fallback ? [fallback] : [])].some(s => !s.sha256)) {
    throw new TypeError("A verified asset requires a hash for every alternative source")
  }
  const priority = options.priority ?? 0
  if (!Number.isFinite(priority)) throw new RangeError("Invalid asset priority")
  return Object.freeze({
    loader, source, variants: Object.freeze(variants), ...(fallback && { fallback }),
    priority, dependencies: Object.freeze([...options.dependencies ?? []])
  })
}

const utf8 = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes)
const binary = loader("bytes", { decode: bytes => Effect.succeed(bytes) })
const strings = loader("text", { decode: bytes => Effect.try({ try: () => utf8(bytes), catch: e => e }) })

export const bytes = (url: string, options?: Options) => from(url, binary, options)
export const text = (url: string, options?: Options) => from(url, strings, options)
export function json<A, I>(url: string, schema: Schema.Codec<A, I>, options?: Options): Ref<A> {
  const decode = Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })
  return from(url, loader("json", {
    decode: data => Effect.try({ try: () => freeze(decode(JSON.parse(utf8(data)))), catch: e => e })
  }), options)
}

/** Browser ImageBitmap, kept structural so a headless consumer needs no DOM declarations. */
export interface Texture {
  readonly width: number
  readonly height: number
  close(): void
}

const images = loader<Texture>("texture", {
  decode: bytes => Effect.acquireRelease(
    Effect.tryPromise({
      try: () => createImageBitmap(new Blob([Uint8Array.from(bytes)])),
      catch: e => e
    }),
    bitmap => Effect.sync(() => bitmap.close())
  ),
  size: image => ({ cpuBytes: image.width * image.height * 4, gpuBytes: 0 })
})
export const texture = (url: string, options?: Options) => from(url, images, options)

/** Encoded payloads for a renderer or mixer to decode on demand. */
function encoded<K extends "sound" | "gltf">(kind: K) {
  const parser = loader(kind, {
    decode: (bytes, source) => Effect.succeed(Object.freeze({ kind, url: source.url, bytes }))
  })
  return (url: string, options?: Options) => from(url, parser, options)
}
export const sound = encoded("sound")
export type Sound = Value<ReturnType<typeof sound>>
export const gltf = encoded("gltf")
