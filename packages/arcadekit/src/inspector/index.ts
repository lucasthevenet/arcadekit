/** Mount interactive tools for observing a running match and inspecting its state. */
export * as Inspector from "./Inspector.js"
/** Collect frame costs and traffic measurements for the inspector. */
export * as Profiler from "./Profiler.js"
/** Convert physics shapes and contacts into line segments for a debugging overlay. */
export * as Collisions from "./Collisions.js"
/** Inspect a running kernel game: its tree, its worlds, its history and its exports. Phase 6 renames it to `Inspector`. */
export * as Inspect from "./Inspect.js"
/** Measure a running kernel game: ticks, systems, memory and traffic. Phase 6 renames it to `Profiler`. */
export * as Profile from "./Profile.js"
/** The physics geometry of a kernel scene, as line segments. Phase 6 renames it to `Collisions`. */
export * as Colliders from "./Colliders.js"
