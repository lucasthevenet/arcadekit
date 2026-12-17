// A browser may display multiple instances of the same scene. Keep its per-tick samples
// separate from the public, name-based input map and from the recorded frame data.
export const instanceInputs = Symbol("arcadekit/instanceInputs")

export type Samples = Readonly<Record<string, unknown>> & {
  readonly [instanceInputs]?: ReadonlyMap<number, unknown>
}
