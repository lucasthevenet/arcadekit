import type { Vec } from "../mesh.ts"

/** What people drove here for thirty years. `paint` counts through this list. */
export const garage = [
  { model: "woody", color: [0.23, 0.25, 0.17] },
  { model: "pickup", color: [0.05, 0.2, 0.22] },
  { model: "van", color: [0.33, 0.1, 0.025] },
  { model: "wagon", color: [0.07, 0.13, 0.2] },
  { model: "pickup", color: [0.27, 0.035, 0.022] },
  { model: "van", color: [0.09, 0.17, 0.13] },
  { model: "wagon", color: [0.17, 0.09, 0.05] }
] as const satisfies readonly { readonly model: string; readonly color: Vec }[]

/** The car that is drawn for a paint number, whatever number that is. */
export const parked = (paint: number) => garage[((paint % garage.length) + garage.length) % garage.length]!
