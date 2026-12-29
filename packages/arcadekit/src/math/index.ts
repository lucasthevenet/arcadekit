/** Work with angles and scalar values, including wrapping, clamping and interpolation. */
export * as Scalar from "./Scalar.js"
/** Construct and combine two-dimensional positions, velocities and directions. */
export * as Vec2 from "./Vec2.js"
/** Construct and combine three-dimensional vectors and compute dot and cross products. */
export * as Vec3 from "./Vec3.js"
/** Represent orientations, rotate vectors and interpolate between rotations. */
export * as Quat from "./Quat.js"
/** Compose, invert and apply two-dimensional transforms to points and directions. */
export * as Mat3 from "./Mat3.js"
/** Compose, invert and apply three-dimensional transforms to points and directions. */
export * as Mat4 from "./Mat4.js"
/** Test overlap and distance between two-dimensional bounds and transform them into another coordinate space. */
export * as Bounds2 from "./Bounds2.js"
/** Describe axis-aligned boxes in three dimensions for intersection and distance tests. */
export * as Bounds3 from "./Bounds3.js"
/** Sample smooth random numbers for ground, clouds, caves and shakes. The same seed gives the same bits on every machine. */
export * as Noise from "./Noise.js"
