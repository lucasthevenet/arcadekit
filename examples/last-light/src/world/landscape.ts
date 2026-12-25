import type { Course } from "../road/courses.ts"
import { ground as survey } from "../road/ground.ts"
import { place } from "../road/road.ts"
import { postsOf } from "./camera/posts.ts"
import type { Surroundings } from "./camera/watch.ts"
import { cars } from "./cars.ts"
import { dust } from "./dust.ts"
import { grass } from "./grass.ts"
import { land } from "./land.ts"
import type { Base, Layer } from "./layer.ts"
import { loose } from "./loose.ts"
import { plants } from "./plants.ts"
import { riders } from "./riders.ts"
import { roadside } from "./roadside.ts"
import { sea } from "./sea.ts"
import { solidPipelines } from "./solid.ts"
import type { Site, Theme } from "./themes.ts"
import { verge } from "./verge.ts"

/** Build everything that belongs to one course. `hidden` leaves parts out while working on others. */
export async function landscape(
  base: Base,
  course: Course,
  theme: Theme,
  progress: (share: number) => void,
  hidden: readonly string[] = []
) {
  const ground = survey(course)
  const site: Site = { course, ground, verge: verge(course, theme.roadside) }
  const solid = await solidPipelines(base)
  const people = await riders(base, course, ground)
  const growth = hidden.includes("plants") ? [] : theme.plants(site)
  const parts: Readonly<Record<string, () => Promise<Layer> | null>> = {
    land: () => land(base, site, theme),
    sea: () => theme.sea && sea(base, ground, theme.sea),
    plants: () => plants(base, growth, solid),
    grass: () => theme.grass && grass(base, course, ground, theme.grass),
    roadside: () => roadside(base, site, solid),
    cars: () => cars(base, course, solid),
    loose: () => loose(base, course, solid),
    dust: () => dust(base, course, theme.dust)
  }
  let done = 0
  const layers: Layer[] = []
  for (const [name, part] of Object.entries(parts)) {
    const layer = hidden.includes(name) ? null : await part()
    if (layer) layers.push(layer)
    progress(++done / Object.keys(parts).length)
  }
  // The bodies hide the most when they are drawn first.
  if (!hidden.includes("riders")) layers.unshift(people.layer)
  const surroundings: Surroundings = {
    height: ground.height,
    posts: [
      ...growth.flatMap(postsOf),
      ...site.verge.poles.map(({ s, u }) => {
        const [x, , z] = place(course.road, s, u)
        return { x, z, radius: 0.17 }
      })
    ]
  }
  return { layers, riders: people, surroundings }
}
