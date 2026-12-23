import { Query } from "arcadekit/ecs"
import { Body } from "arcadekit/physics/2d"

// Kept apart from the code that touches the solver, because a definition needs this query before the solver loads.
type Parts = typeof Body.parts
export const bodies: Query.Query<Pick<Parts, "body">, Omit<Parts, "body">, never> = Query.make({
  read: { body: Body.Config },
  write: { pose: Body.Pose, velocity: Body.Velocity, impulse: Body.Impulse }
})
export type Rows = Query.Rows<typeof bodies>
export type Row = Query.Row<typeof bodies>
