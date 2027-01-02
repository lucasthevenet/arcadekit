import * as Values from "../internal/values.js"

export type { Difference } from "../internal/values.js"

/** The commit in a checkpoint. It names its geometry, so what the checkpoint brings along of that says nothing new. */
function commitIn(checkpoint: string): Values.Json {
  const { geometry: _, ...commit } = JSON.parse(checkpoint)
  return commit
}

/** A stable, non-cryptographic fingerprint of a checkpoint. */
export const hash = (checkpoint: string): string => Values.hash(commitIn(checkpoint))

/** The first field two checkpoints disagree on, in canonical key order. */
export const diff = (expected: string, actual: string): Values.Difference | undefined =>
  Values.diff(commitIn(expected), commitIn(actual))
