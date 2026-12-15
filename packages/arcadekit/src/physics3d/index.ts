/** Spawn bodies with a position and orientation, then read or update their linear and angular motion. */
export * as Body from "./Body.js"
/** Constrain relative motion in three dimensions, including rotation about a shared point. */
export * as Joint from "./Joint.js"
/** Filter collisions by assigning membership and interaction masks to each collider. */
export * as Groups from "../internal/physics/Groups.js"
/** Connect the 3D physics simulation to world components and contact events. */
export * as Physics3D from "./Physics3D.js"
/** Provide the Rapier engine required by a scene that simulates three-dimensional rigid bodies. */
export * as Rapier3D from "./Rapier3D.js"
/** Define a collider from a primitive or compose several shapes with local offsets and orientations. */
export * as Shape from "./Shape.js"
