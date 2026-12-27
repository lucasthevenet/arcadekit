import { Effect, Random } from "effect"
import { Node } from "arcadekit"
import type { Vec } from "./contracts.ts"

/** Three buoys. One of them is somewhere else in every race. */
export class Course extends Node.Service<Course>()("Course", {
  make: Effect.fnUntraced(function*() {
    const far = yield* Random.nextBetween(60, 80)
    const buoys: readonly [Vec, ...Vec[]] = [{ x: 20, y: 10 }, { x: far, y: 40 }, { x: 25, y: 70 }]
    return {
      buoys,
      next: (count: number) => buoys[count % buoys.length] ?? buoys[0],
      lapOf: (count: number) => Math.floor(count / buoys.length)
    }
  })
}) {}
