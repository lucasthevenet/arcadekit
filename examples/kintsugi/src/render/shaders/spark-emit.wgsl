#include "spark.wgsl"
struct Burst {
  slot: vec4u,    // first slot, count, kind, seed
  at: vec4f,      // xyz, seconds since it went off
  spread: vec4f,  // half extents, size
  go: vec4f,      // mean velocity, life
  scatter: vec4f, // random speed on each axis, tone
  pull: vec4f,    // where dust streams to
}
@group(0) @binding(0) var<uniform> burst: Burst;
@group(0) @binding(1) var<storage, read_write> sparks: array<Spark>;

var<private> state: u32;
fn random() -> f32 {
  state = state * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return f32((word >> 22u) ^ word) / 4294967295.0;
}
fn ball() -> vec3f {
  let z = random() * 2.0 - 1.0; let a = random() * 6.2831853; let r = sqrt(1.0 - z * z);
  return vec3f(cos(a) * r, sin(a) * r, z);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= burst.slot.y) { return; }
  state = burst.slot.w * 1664525u + id.x * 1013904223u + 101u; _ = random();
  let kind = burst.slot.z;
  let box = vec3f(random(), random(), random()) * 2.0 - 1.0;
  let toward = ball();
  // Most of a blow stays close and a few pieces fly far. Rays of light leave together.
  var speed = pow(random(), 1.6) * 0.92 + 0.08;
  if (kind == DUST || kind == EMBER || kind == MIST) { speed = random(); }
  let v = burst.go.xyz * (0.55 + 0.9 * random()) + toward * speed * burst.scatter.xyz;
  let small = random();
  var s: Spark;
  s.at = vec4f(burst.at.xyz + box * burst.spread.xyz + v * burst.at.w, burst.at.w);
  s.go = vec4f(v, burst.go.w * mix(0.35, 1.0, random()));
  s.look = vec4f(f32(kind), burst.spread.w * mix(0.3, 1.0, small * small), random(), burst.scatter.w);
  s.pull = vec4f(ball(), 4.0 + 22.0 * random());
  if (kind == SHARD) { s.look.y = burst.spread.w * mix(0.4, 1.35, small); }
  if (kind == DUST) { s.pull = vec4f(burst.pull.xyz + box * 0.06, 1.0); }
  if (kind == FLARE || kind == HALO || kind == MIST || kind == RING) { s.look.y = burst.spread.w * mix(0.75, 1.0, small); s.go.w = burst.go.w; }
  sparks[(burst.slot.x + id.x) % CAPACITY] = s;
}
