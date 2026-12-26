import { Gpu } from "@arcadekit/gpu"
import { code, library } from "./code.ts"
import { world } from "./given.ts"
import { add, scale, sub, type Vec } from "./mesh.ts"
import { scope, sun } from "./shared.ts"
import wiresCode from "./shaders/wires.wgsl?raw"

/** A wire between two hooks. `sag` is how far its middle hangs below the straight line, all in metres. */
export interface Wire {
  readonly start: Vec
  readonly end: Vec
  readonly radius: number
  readonly sag: number
}

const segments = 24
/** A strip of so many pieces: how far along the wire a corner is, 0 to 1, and on which side, -1 or 1. */
const strip = Gpu.mesh({ position: "vec3f" }, {
  position: Float32Array.from({ length: (segments + 1) * 6 }, (_, i) =>
    i % 3 === 0 ? Math.floor(i / 6) / segments : i % 3 === 1 ? (i % 6 === 1 ? -1 : 1) : 0),
  indices: Uint16Array.from({ length: segments * 6 }, (_, i) => Math.floor(i / 6) * 2 + [0, 1, 2, 2, 1, 3][i % 6]!)
})
const file = library(wiresCode, scope, sun)

/** Wires are thinner than a pixel. Each is a ribbon that faces the camera, and fades instead of falling apart. */
export const wires = Gpu.thing({
  each: world.wires,
  shape: strip,
  sides: "both",
  blend: "over",
  carry: { along: "vec3f", across: "f32", cover: "f32" },
  moves: 0.1,
  corner: ({ each, mesh, carry }) => code(
    `let w = hung(each.start, each.end, each.radius, each.sag, mesh.position.x, mesh.position.y);
    carry.along = w.along; carry.across = mesh.position.y; carry.cover = w.cover; return w.p;`,
    { each, mesh, carry },
    [file]
  ),
  color: ({ at, uv, away, carry }) => code(
    `if (away > view.away(uv)) { return vec4f(0.); }
    return wire(at, carry.along, carry.across, carry.cover);`,
    { at, uv, away, carry, view: world.camera },
    [file]
  )
})

/** Their rows. `size` is chosen so that a wire is left out as one ball. */
export const strung = (list: readonly Wire[]) =>
  list.map(({ start, end, radius, sag }) => {
    const span = sub(end, start)
    return { at: add(start, scale(span, 0.5)), size: Math.hypot(...span) / 2 + sag, start, end, radius, sag }
  })
