import { box, type Box } from "../rig/parts.ts"

/** The box each kind of prop in `props.wgsl` is baked in. At most 12 kinds. */
export const propBoxes: readonly Box[] = [
  box(0, 0.02, 0, 0.95, 0.34, 0.62),
  box(0, 0.38, 0, 0.56, 0.72, 0.46),
  box(0, 0.62, 0, 0.38, 0.75, 0.38),
  box(0, 0.18, 0, 1.46, 0.32, 0.44)
]
