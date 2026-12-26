/** Spawn bodies with a position and orientation, then read or update their linear and angular motion. */
export * as Body from "./Body.js"
/** Make a node a body or an area, and ask what is where. */
export * as Body3D from "./Body3D.js"
/** Constrain relative motion in three dimensions, including rotation about a shared point. */
export * as Joint from "./Joint.js"
/** Filter collisions by assigning membership and interaction masks to each collider. */
export * as Groups from "../internal/Groups.js"
/** Connect the 3D physics simulation to world components and contact messages. */
export * as Physics3D from "./Physics3D.js"
/** Define a collider from a primitive or compose several shapes with local offsets and orientations. */
export * as Shape from "./Shape.js"
