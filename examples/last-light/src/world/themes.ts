import type { Course, CourseId } from "../road/courses.ts"
import type { Ground } from "../road/ground.ts"
import type { Grass } from "./grass.ts"
import type { Paints } from "./materials.ts"
import type { Vec } from "./mesh.ts"
import type { Sea } from "./sea.ts"
import type { Crowd } from "./solid.ts"
import type { Country, Shape } from "./terrain.ts"
import { canyon } from "./themes/canyon/theme.ts"
import { coast } from "./themes/coast/theme.ts"
import { forest } from "./themes/forest/theme.ts"
import type { Roadside, Verge } from "./verge.ts"

/** What a theme knows about the road it dresses. */
export interface Site {
  readonly course: Course
  readonly ground: Ground
  readonly verge: Verge
}

/** The look of one road. A theme gives data and functions, and shared code draws them. */
export interface Theme {
  /**
   * WGSL that follows soil.wgsl and says what the land is made of:
   * `fn soil(q: Spot) -> Soil`, and
   * `fn distant(q: Spot, eye: vec3f, far: f32, grass: f32, s: ptr<function, Surface>, seen: ptr<function, f32>)`, which
   * lays over it what grows too far away to be drawn one by one. It may bring constants and functions of its own.
   */
  readonly soil: string
  /** Surfaces the soil reads beside the shared ones. A surface called `moss` is the layer MOSS there. */
  readonly paints?: Paints
  /** Albedo of the dust that lies on the edge of the asphalt and flies up behind a board. */
  readonly dust: Vec
  readonly country: Country
  /** Ground that no height above a map can describe, such as overhangs and stacks. It wears the soil of the land. */
  readonly rocks?: (site: Site) => readonly Shape[]
  /** Trees, brush, logs and loose stones. */
  readonly plants: (site: Site) => readonly Crowd[]
  readonly grass: Grass | null
  readonly roadside: Roadside
  readonly sea: Sea | null
}

export const themes: Readonly<Record<CourseId, Theme>> = { coast, canyon, forest }
