import { Gpu } from "@arcadekit/gpu"
import { constants, library } from "./code.ts"
import { grain, world } from "./given.ts"
import airCode from "./shaders/air.wgsl?raw"
import commonCode from "./shaders/common.wgsl?raw"
import heavenCode from "./shaders/heaven.wgsl?raw"
import mapsCode from "./shaders/maps.wgsl?raw"
import noiseCode from "./shaders/noise.wgsl?raw"
import shelfCode from "./shaders/shelf.wgsl?raw"
import sightCode from "./shaders/sight.wgsl?raw"
import sunCode from "./shaders/sun.wgsl?raw"
import surfacesCode from "./shaders/surfaces.wgsl?raw"

/** All copies of the surroundings below each other, so that one picture has them all and is smooth between its pixels. */
const reflections = Gpu.paint({
  name: "reflections",
  size: [512, 512],
  color: ({ pixel }) => Gpu.wgsl`
    var first = 0u; var top = 0u; var wide = 512u;
    while (${pixel}.y >= top + wide / 2u && wide > 8u) { first += wide * wide / 2u; top += wide / 2u; wide /= 2u; }
    if (${pixel}.x >= wide || ${pixel}.y >= top + wide / 2u) { return vec4f(0.); }
    let texel = ${world.surroundings.read.texel}(first + (${pixel}.y - top) * wide + ${pixel}.x);
    return vec4f(unpack2x16float(texel.x), unpack2x16float(texel.y));`
})

// A shader may read 16 pictures, and there are more surfaces than that. So all of them are rows of one list, and `look`
// finds one by its place. What a sum gives is three numbers, and whole numbers up to 2^24 fit into each.
const surface = Gpu.sum(world.surfaces, { uv: "vec2f" }, ({ each, uv }) => Gpu.wgsl`
  let c = round(${each.color}(${uv}) * 255.); let r = ${each.relief}(${uv}); let s = round(r.rg * 4095.); let t = round(r.ba * 255.);
  return vec3f(c.r + c.g * 256. + c.b * 65536., c.a + t.x * 256. + t.y * 65536., s.x + s.y * 4096.);`)
const numbers = Gpu.sum(world.surfaces, { uv: "vec2f" }, ({ each, uv }) => Gpu.wgsl`
  let c = round(${each.color}(${uv}) * 4095.);
  return vec3f(c.r + c.g * 4096., c.b + c.a * 4096., 0.);`)

/** What the names with a dot in the files of `shaders` are. */
export const scope = {
  frame: { ...world.frame, ...world.evening },
  skylight: world.light,
  tables: {
    bars: world.bars, traffic: world.traffic, dither: world.dither, clouds: world.clouds, shore: world.shore, models: world.models,
    meadow: world.meadow, meadow_line: world.meadow_line, lain: world.lain,
    bodies: world.bodies, bones: world.bones, poses: world.poses, outfit: world.outfit, folds: world.folds, fans: world.fans
  },
  paints: { reflections, surface, numbers },
  suns: { body: world.body, near: world.near, wide: world.wide, still: world.still },
  view: world.camera
}

// A map of shadows is painted anew when something changes that its shaders could read, so what does not change is apart.
export const heaven = library(heavenCode, scope)
export const noise = library(noiseCode)
export const shelf = library(shelfCode, scope)
/** This one changes while a rider lies on the road. */
export const sight = library(sightCode, scope, heaven)
export const common = library(commonCode, scope, heaven, noise)
/** Only the sun, for shaders of corners, which may read few things. */
export const maps = library(mapsCode, scope, heaven)
export const sun = library(sunCode, scope, common, maps)
export const surfaces = library(`${constants({ GRAIN: grain })}${surfacesCode}`, scope, common, shelf)
export const air = library(airCode, scope, sun)
