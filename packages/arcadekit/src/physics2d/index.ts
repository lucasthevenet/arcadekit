/** Define fixed, dynamic and kinematic bodies and provide their starting positions and velocities in the plane. */
export * as Body from "./Body.js"
/** Connect a pair of bodies with a hinge, slider, spring, rope or rigid constraint in the plane. */
export * as Joint from "./Joint.js"
/** Filter collisions by assigning membership and interaction masks to each collider. */
export * as Groups from "../internal/physics/Groups.js"
/** Register the systems that step the 2D physics world and report contacts to the simulation. */
export * as Physics2D from "./Physics2D.js"
/** Provide the Rapier engine required by a scene that simulates two-dimensional rigid bodies. */
export * as Rapier2D from "./Rapier2D.js"
/** Specify the geometry of a circle, box or capsule in metres. */
export * as Shape from "./Shape.js"
