import { Gpu } from "@arcadekit/gpu"
import type { Renderer } from "arcadekit/browser"
import { Effect } from "effect"

/** The side of a surface in pixels. */
export const grain = 1024
const surface = Gpu.image({ tiles: true, numbers: true, size: [grain, grain] })
const corners = { position: "vec3f", facing: "vec2u" } as const

/** A mesh as solid.ts packs it. */
const solid = Gpu.mesh({ position: "vec3f", facing: "vec2u", paint: "u32", traits: "u32", uv: "u32" })
/** Where a copy of a mesh stands. The axes are where its own point to, and `size` is as long as the longest. */
const stand = { at: "vec3f", size: "f32", x: "vec3f", y: "vec3f", z: "vec3f" } as const
/** Copies as the camera sees them, each with the mesh for its distance. `from` and `until` are where leaves melt into the next. */
const shown = () => Gpu.list({ ...stand, tint: "vec4f", from: "f32", until: "f32", shape: solid })
/** The same as the sun sees them. */
const shading = () => Gpu.list({ ...stand, close: solid, far: solid })

/** What the picture of a ride is drawn from. The numbers of `evening` stay as they are for a whole course. */
export const world = Gpu.given({
  /** What the camera sees. Smoke and glass come later, because shade in the corners lies between them and the world. */
  camera: Gpu.eye({ edges: "shifting" }),
  clear: Gpu.eye({ edges: "shifting" }),
  /** The sun's maps: the riders, what is near them, the road ahead, and the whole course. */
  body: Gpu.eye({ size: [2048, 2048] }),
  near: Gpu.eye({ size: [2048, 2048] }),
  wide: Gpu.eye({ size: [2048, 2048] }),
  still: Gpu.eye({ size: [4096, 4096] }),

  frame: {
    eye: "vec3f",
    /** Seconds since the page opened, and since the last picture, or -1 after a cut. */
    clock: "f32",
    dt: "f32",
    /** How much of that time the shutter is open. */
    open: "f32",
    /** The number of the picture, modulo 64. */
    count: "f32",
    /** Half the width of the picture one metre away, and half its height. */
    spread: "vec2f",
    /** Where the picture's right side and its upper edge are. */
    right: "vec3f",
    up: "vec3f",
    /** From the world to the last picture. */
    was: "mat4x4f",
    /** Direction on the ground, speed, gust. */
    wind: "vec4f",
    /** Where the player's board meets the road, and its speed. */
    player: "vec4f",
    /** Unit velocity, and how far across the road the board is. */
    player_way: "vec4f",
    rival: "vec4f",
    rival_way: "vec4f",
    /** The lowest part of the player once he has fallen. w: 0 while he rides, and soon after it 1. */
    down: "vec4f",
    /** How steeply the land climbs away from there, towards x, -x, z and -z. */
    down_land: "vec4f",
    /** From which metre of road to which grass grows. */
    meadow: "vec2f"
  },
  evening: {
    /** Towards the sun, and across its light: to the side, and up. */
    sun: "vec3f",
    aside: "vec3f",
    over: "vec3f",
    /** Irradiance on a surface that faces it, how bright the air shines in it. */
    sun_light: "vec4f",
    /** Sky radiance straight up. w: how much of the sky trees and walls hide from what lies below. */
    zenith: "vec4f",
    /** Away from the sun. w: haze per metre. */
    horizon: "vec4f",
    /** At the horizon under the sun. w: metres over which haze thins out with height. */
    glow: "vec4f",
    /** Light that comes back from the land below. w: height at which haze is given. */
    ground: "vec4f"
  },
  /** Spherical harmonics of the sky's irradiance / pi. */
  light: {
    l0: "vec4f", l1: "vec4f", l2: "vec4f", l3: "vec4f", l4: "vec4f", l5: "vec4f", l6: "vec4f", l7: "vec4f", l8: "vec4f"
  },
  /** 16 capsules for each rider. The radius is in `from.w`, and 0 when unused. */
  bars: Gpu.table({ from: "vec4f", to: "vec4f" }),
  /** The riders, the one after the other: where they are and what they wear. Their points come from `riders.ts`. */
  riders: Gpu.list({
    at: "vec3f", who: "u32", thin: "f32", print: "f32", shirt: "vec3f", jeans: "vec3f", helmet: "vec3f", stripe: "vec3f", line: "vec3f",
    shape: Gpu.mesh({ position: "vec3f", vertex: "u32", facing: "u32", traits: "u32" })
  }),
  /** How each body stands now, as rider-skin.wgsl reads it. `build.y` is 1 where there is one. */
  bodies: Gpu.table({ wind: "vec4f", lag: "vec4f", pivot: "vec4f", build: "vec4f" }),
  bones: Gpu.table({ turn: "vec4f", move: "vec4f" }),
  poses: Gpu.table({ share: "vec4f" }),
  /** Both wear the same: every point at rest, how each hangs in each pose, and the faces around it. */
  outfit: Gpu.table({ word: "u32" }),
  folds: Gpu.table({ step: "u32" }),
  fans: Gpu.table({ word: "u32" }),
  /** Four cars. `at.w` is 1 when there is one, `way.w` its speed. */
  traffic: Gpu.table({ at: "vec4f", way: "vec4f" }),
  /** 64 x 64 thresholds without clumps, four in each number. */
  dither: Gpu.table({ four: "u32" }),
  /** The sky as `bake.ts` paints it, as pixels of four half numbers. */
  clouds: Gpu.table({ texel: "vec2u" }),
  surroundings: Gpu.table({ texel: "vec2u" }),
  /** Every surface of a course in the order of its layers. `at` keeps them apart, so that `look` finds one by its number. */
  surfaces: Gpu.list({ at: "vec3f", reach: "f32", color: surface, relief: surface }),

  /** The asphalt, and the land beside it as far as one can see. */
  road: Gpu.list({ at: "vec3f", shape: Gpu.mesh({ ...corners, road: "vec2f", traits: "u32" }) }),
  land: Gpu.list({ at: "vec3f", shape: Gpu.mesh({ ...corners, road: "vec2f", traits: "u32" }) }),

  /** What never moves, by how it is painted: plain things, cards of leaves, and the skins of the forest. */
  plain: shown(),
  leaves: shown(),
  trunks: shown(),
  greens: shown(),
  strewn: shown(),
  plain_shade: shading(),
  leaves_shade: shading(),
  trunks_shade: shading(),
  greens_shade: shading(),
  strewn_shade: shading(),
  wires: Gpu.list({ at: "vec3f", size: "f32", start: "vec3f", end: "vec3f", radius: "f32", sag: "f32" }),
  /** One disc of water, and the root of how far each point of the map is from the shore, as a share of the farthest. */
  sea: Gpu.list({ at: "vec3f" }),
  shore: Gpu.table({ root: "f32" }),

  /** The height of the land beside the road, and how dense, how long and how green the grass is there. grass.ts says where. */
  meadow: Gpu.table({ place: "vec4f" }),
  /** The middle of the road in steps: x, z, and the direction to the right. */
  meadow_line: Gpu.table({ line: "vec4f" }),
  /** 48 places for each rider where his body has been. See tufts.wgsl. */
  lain: Gpu.table({ head: "vec4f", hips: "vec4f", feet: "vec4f" }),

  /** What a ride leaves behind, each as it was when it was born, `born` by `frame.clock`. dust.ts tells more. */
  puffs: Gpu.list({ at: "vec3f", born: "f32", speed: "vec3f", life: "f32", sizes: "vec2f", kind: "f32", opacity: "f32" }),
  grit: Gpu.list({ at: "vec3f", born: "f32", speed: "vec3f", life: "f32", radius: "f32", bright: "f32" }),
  /** Rubber from one place to another, both with its strength, and how long it was before. */
  marks: Gpu.list({ at: "vec3f", size: "f32", from: "vec4f", until: "vec4f", travel: "f32" }),
  motes: Gpu.list({ number: "f32" }),

  /** Bodies and wheels, their panes, and the bloom of their lamps. `model` is the line of `models` where theirs begins. */
  cars: Gpu.list({ ...stand, tint: "vec4f", model: "u32", road: "f32", shape: solid }),
  glass: Gpu.list({ ...stand, tint: "vec4f", model: "u32", road: "f32" }),
  models: Gpu.table({ line: "vec4f" }),
  lamps: Gpu.list({ at: "vec3f", size: "f32", way: "vec3f", color: "vec3f" }),
  /** What moves, or may. */
  loose: Gpu.list({ ...stand, tint: "vec4f", shape: solid })
})
export type World = Gpu.Data<typeof world>

/** What `Gpu.show` asks for before each picture: every part of the world, as it is by then. */
export function gives(now: () => World) {
  const asked = (Object.keys(world) as (keyof World)[]).map(name => [name, Effect.sync(() => now()[name])])
  return Object.fromEntries(asked) as Renderer.Props<World>
}
