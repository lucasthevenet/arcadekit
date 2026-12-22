// A browser may display multiple instances of the same scene. Keep its per-tick samples
// separate from the public, name-based input map and from the recorded frame data.
//
// The kernel routes a raw frame to each node instead, so a scene reads its own input with no side channel: phase 6
// deletes this with the old browser driver in `browser/drivers.ts`.
export const instanceInputs = Symbol("arcadekit/instanceInputs")

export type Samples = Readonly<Record<string, unknown>> & {
  readonly [instanceInputs]?: ReadonlyMap<number, unknown>
}
