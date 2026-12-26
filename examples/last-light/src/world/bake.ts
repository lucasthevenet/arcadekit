import type { Evening } from "../road/courses.ts"
import { connect } from "./gpu.ts"
import { materials, type Paints } from "./materials.ts"
import { skies } from "./sky.ts"

/**
 * Paint what never changes on a course: its surfaces and its sky. `@arcadekit/gpu` cannot make smaller copies of what it
 * paints itself, nor repeat it, so a device of its own does this once and hands over the pixels.
 */
export async function bake(evening: Evening, paints?: Paints) {
  const kit = await connect()
  try {
    const [surfaces, sky] = await Promise.all([materials(kit, paints), skies(kit, evening)])
    return { surfaces, sky }
  } finally {
    kit.device.destroy()
  }
}
