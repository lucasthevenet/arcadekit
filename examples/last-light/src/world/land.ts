import { Gpu } from "@arcadekit/gpu"
import type { Course } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import { code, constants, library } from "./code.ts"
import { world } from "./given.ts"
import { layers, own } from "./materials.ts"
import { scope, sun, surfaces } from "./shared.ts"
import landCode from "./shaders/land.wgsl?raw"
import roadCode from "./shaders/road.wgsl?raw"
import soilCode from "./shaders/soil.wgsl?raw"
import { country, roadStrip, verge, type Shape } from "./terrain.ts"
import type { Theme } from "./themes.ts"

/** The road, the land around it as far as one can see, and the rocks that are built out of the same soil. */
export function land(course: Course, theme: Theme) {
  // The shared layers have their names already, also where a theme paints them anew.
  const names = own(theme.paints)
    .filter(({ layer }) => layer >= layers.length)
    .map(({ name, layer }) => `const ${name.toUpperCase()} = ${layer};\n`)
  const soil = library(
    `${constants({ FINISH: course.finish, DUST: theme.dust })}${names.join("")}${soilCode}\n${theme.soil}`,
    scope, sun, surfaces
  )
  const thing = (each: typeof world.land, paint: string, text: string) => {
    const file = library(text, scope, soil)
    return Gpu.thing({
      each,
      shape: "shape",
      carry: { road: "vec2f", traits: "vec4f" },
      // A block is nowhere else than its row says. Only what is packed has to be opened.
      moves: 0,
      corner: ({ mesh, normal, carry, place }) => Gpu.wgsl`
        let facing = unpack2x16snorm(${mesh.facing}.y);
        ${normal} = vec3f(unpack2x16snorm(${mesh.facing}.x), facing.x);
        ${carry.road} = ${mesh.road};
        ${carry.traits} = vec4f(unpack4x8unorm(${mesh.traits}).xyz, facing.y);
        return ${place}(${mesh.position});`,
      color: ({ at, normal, uv, carry }) => code(
        `at_pixel = uv * size; return ${paint}(at, normal, carry.road, carry.traits);`,
        { at, normal, uv, carry, size: world.camera.size },
        [file]
      )
    })
  }
  return [thing(world.road, "asphalt", roadCode), thing(world.land, "country", landCode)]
}

/** The blocks of a course. */
export function blocks(course: Course, ground: Ground, theme: Theme, rocks: readonly Shape[]) {
  return {
    road: roadStrip(course),
    land: [verge(course, ground, -1), verge(course, ground, 1), country(course, ground, theme.country), ...rocks].flat()
  }
}
