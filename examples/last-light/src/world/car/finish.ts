import type { Surface, Vec } from "../mesh.ts"

/** How car.wgsl treats a surface. It takes the place of the kinds that solid.wgsl knows. */
const Finish = { plain: 0, paint: 1, chrome: 2, headlamp: 3, taillamp: 4, signal: 5, plate: 6, straw: 7 } as const

const plain = (color: Vec, rough = 0.85, open = 1): Surface => ({ color, rough, open, kind: Finish.plain })

/** The colour of the paint comes with each car. */
export const paint: Surface = { color: [1, 1, 1], rough: 0.4, kind: Finish.paint }
export const chrome: Surface = { color: [0.62, 0.62, 0.61], rough: 0.12, kind: Finish.chrome }
/** Thin bright bars before a dark hole. Nothing on a car sways, so here that says how far the bars sink into the dark. */
export const bars: Surface = { ...chrome, sway: 1 }
export const steel: Surface = { color: [0.42, 0.42, 0.42], rough: 0.36, kind: Finish.chrome }
export const headlamp: Surface = { color: [1, 0.8, 0.52], rough: 0.1, kind: Finish.headlamp }
export const taillamp: Surface = { color: [0.55, 0.012, 0.008], rough: 0.14, kind: Finish.taillamp }
export const amber: Surface = { color: [0.75, 0.2, 0.012], rough: 0.14, kind: Finish.signal }
export const white: Surface = { color: [0.62, 0.6, 0.56], rough: 0.14, kind: Finish.signal }
export const number: Surface = { color: [0.72, 0.7, 0.6], rough: 0.5, kind: Finish.plate }
export const rubber = plain([0.018, 0.018, 0.019], 0.72)
export const shadow = plain([0.007, 0.006, 0.006], 1, 0.15)
export const vinyl = (color: Vec) => plain(color, 0.5, 0.55)
export const cloth = (color: Vec) => plain(color, 0.92, 0.6)
export const skin = plain([0.42, 0.22, 0.14], 0.55, 0.7)
export const straw: Surface = { color: [0.31, 0.25, 0.15], rough: 0.95, open: 0.85, kind: Finish.straw }
