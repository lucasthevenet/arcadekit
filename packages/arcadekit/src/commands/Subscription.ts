import type * as Stream from "effect/Stream"

/** Keep a feed alive while its key remains present. Include dependencies in the key. */
export interface Subscription<M, R = never> {
  readonly key: string
  readonly stream: Stream.Stream<M, never, R>
}

export function make<M, R>(key: string, stream: Stream.Stream<M, never, R>): Subscription<M, R> {
  if (!key.trim()) throw new TypeError("Empty subscription key")
  return Object.freeze({ key, stream })
}
