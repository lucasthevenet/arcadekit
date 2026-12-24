#include "math.wgsl"
#include "sdf.wgsl"
#include "atlas.wgsl"
#include "sculpt.wgsl"
#include "sagi.wgsl"
#include "tetsu.wgsl"
#include "props.wgsl"

struct Job {
  id: vec4f,     // slot, kind, who (0 Sagi, 1 Tetsu, 2 props), wounds
  size: vec4f,   // half extents of the box
  centre: vec4f, // centre of the box in the piece
  wounds: array<vec4f, 8>, // in the piece, radius of the hole
}
@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var form: texture_storage_3d<rgba16float, write>;
@group(0) @binding(2) var trim: texture_storage_3d<rgba16float, write>;

fn sculpture(p: vec3f) -> Sculpt {
  let kind = u32(job.id.y);
  if (job.id.z < 0.5) { return sagi(kind, p); }
  if (job.id.z < 1.5) { return tetsu(kind, p); }
  return prop(kind, p);
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let slot = u32(job.id.x);
  let p = (vec3f(id) / (BRICK - 1.0) * 2.0 - 1.0) * job.size.xyz + job.centre.xyz;
  let s = sculpture(p);
  // A strike breaks whole shards out of a thin wall. Behind the wall the body is molten gold.
  var hole = 1.0;
  let count = u32(job.id.w);
  if (count > 0u) {
    let cell = shards(p * 26.0);
    for (var i = 0u; i < count; i++) {
      let w = job.wounds[i];
      let inside = distance(p, w.xyz) + (cell.y - 0.5) * w.w * 0.9 < w.w;
      let edge = cell.x / 26.0;
      hole = min(hole, select(edge, -edge, inside));
    }
  }
  let d = max(s.d, min(-hole, -(s.d + 0.012)));
  let at = vec3u(slot % 8u, slot / 8u, 0u) * u32(BRICK) + id;
  textureStore(form, at, vec4f(d, s.d, s.glow, s.ink));
  textureStore(trim, at, vec4f(s.gold, s.accent, 0.0, 0.0));
}
