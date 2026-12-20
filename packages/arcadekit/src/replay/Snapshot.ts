import { gameCheckpoint } from "../internal/formats.js"
import * as Values from "./values.js"

export type { Difference } from "./values.js"

// Match checkpoints embed scene checkpoints as strings. Expand them only at the known envelope boundary.
function data(checkpoint: string): Values.Json {
  const parsed = JSON.parse(checkpoint)
  if (parsed?.format === gameCheckpoint && typeof parsed.game === "string") {
    for (const member of parsed.nodes) {
      member.checkpoint = JSON.parse(member.checkpoint)
      if (member.selection) member.selection = JSON.parse(member.selection)
    }
  }
  return parsed
}

/** A stable, non-cryptographic fingerprint of a scene or game checkpoint. */
export const hash = (checkpoint: string): string => Values.hash(data(checkpoint))

/** First changed field in canonical key order, including inside composed scenes and ECS worlds. */
export const diff = (expected: string, actual: string): Values.Difference | undefined =>
  Values.diff(data(expected), data(actual))
