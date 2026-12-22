import * as Values from "./values.js"

export type { Difference } from "./values.js"

/** A stable, non-cryptographic fingerprint of a checkpoint. */
export const hash = (checkpoint: string): string => Values.hash(JSON.parse(checkpoint))

/** The first field two checkpoints disagree on, in canonical key order. */
export const diff = (expected: string, actual: string): Values.Difference | undefined =>
  Values.diff(JSON.parse(expected), JSON.parse(actual))
