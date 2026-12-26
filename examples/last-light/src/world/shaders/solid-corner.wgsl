// Where the corners of a copy stand. solid.ts says how a mesh is packed.
fn kind_of(traits: vec4f) -> u32 { return u32(traits.w * 255. + .5) & 7u; }
struct Axes { x: vec3f, y: vec3f, z: vec3f }
fn along(axes: Axes, p: vec3f) -> vec3f { return axes.x * p.x + axes.y * p.y + axes.z * p.z; }
// Two levels of detail share the pixels while one takes over from the other: the one that goes keeps those below its
// share, and the one that comes, whose share is given below zero, keeps the rest. 2 where it is not there at all.
const MELT = .12; // the last part of the way to the next level
fn share_at(far: f32, begin: f32, end: f32) -> f32 {
  if (far >= end || far < begin * (1. - MELT)) { return 2.; }
  if (far < begin) { return (far - begin) / (begin * MELT); }
  let left = (end - far) / (end * MELT); return select(0., left, left < 1.);
}
