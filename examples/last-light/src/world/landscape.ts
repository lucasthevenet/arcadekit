import type { Course } from "../road/courses.ts"
import { ground as survey } from "../road/ground.ts"
import { cars } from "./cars.ts"
import { dust } from "./dust.ts"
import { land } from "./land.ts"
import type { Base, Layer } from "./layer.ts"
import { loose } from "./loose.ts"
import { plants } from "./plants.ts"
import { riders } from "./riders.ts"
import { roadside } from "./roadside.ts"
import { sea } from "./sea.ts"
import { solidPipelines } from "./solid.ts"

/** Build everything that belongs to one course. `hidden` leaves parts out while working on others. */
export async function landscape(base: Base, course: Course, progress: (share: number) => void, hidden: readonly string[] = []) {
  const ground = survey(course)
  const solid = await solidPipelines(base)
  const people = await riders(base, course, ground)
  const parts = { land, sea, plants, roadside, cars, loose, dust }
  let done = 0
  const layers: Layer[] = []
  for (const [name, part] of Object.entries(parts)) {
    if (!hidden.includes(name)) layers.push(await part(base, course, ground, solid))
    progress(++done / Object.keys(parts).length)
  }
  // The bodies hide the most when they are drawn first.
  if (!hidden.includes("riders")) layers.unshift(people.layer)
  return { layers, riders: people }
}
