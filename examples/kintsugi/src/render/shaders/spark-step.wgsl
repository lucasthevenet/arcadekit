#include "spark.wgsl"
struct Step { window: vec4u, air: vec4f } // first slot, count; then seconds, step, wind
@group(0) @binding(0) var<uniform> how: Step;
@group(0) @binding(1) var<storage, read_write> sparks: array<Spark>;

fn swirl(p: vec3f, t: f32) -> vec3f {
  let a = p * 2.3 + vec3f(t * 0.6, -t * 0.4, t * 0.5); let b = p.zxy * 5.1 + vec3f(-t * 0.9, t * 0.7, 1.7);
  return vec3f(sin(a.y) + cos(a.z), sin(a.z) + cos(a.x), sin(a.x) + cos(a.y)) * 0.6 +
    vec3f(sin(b.x) - cos(b.y), sin(b.y) - cos(b.z), sin(b.z) - cos(b.x)) * 0.3;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= how.window.y) { return; }
  let i = (how.window.x + id.x) % CAPACITY;
  var s = sparks[i];
  if (s.at.w >= s.go.w) { return; }
  let dt = how.air.y; let kind = u32(s.look.x); let t = how.air.x;
  var p = s.at.xyz; var v = s.go.xyz; var fall = 9.8; var drag = 0.4;
  switch (kind) {
    case SPARK: { fall = 5.5; drag = 2.1; v += swirl(p * 2.0, t) * dt * 5.0; }
    case SHARD: { drag = 0.35; }
    case DROPLET: { drag = 0.6; }
    case INK: { fall = 7.0; drag = 3.2; }
    case EMBER: { fall = -0.55; drag = 1.5; v += (swirl(p, t) * 1.5 + vec3f(how.air.z, 0.0, 0.0)) * dt; }
    case MIST: { fall = 0.15; drag = 2.6; v += swirl(p * 0.6, t) * dt * 0.5; }
    case DUST: {
      fall = 0.0; drag = 1.8;
      // It drifts first, then every grain is called home along its own spiral.
      let to = s.pull.xyz - p; let far = length(to); let called = smoothstep(0.05, 0.5, s.at.w / s.go.w);
      let home = to / max(far, 0.02);
      v += (home * (3.0 + 26.0 * called) * min(far * 3.0, 1.0) + cross(home, vec3f(0.0, 0.0, 1.0)) * 7.0 * (1.0 - called * 0.6) + swirl(p * 1.7, t) * 3.0) * dt;
      if (far < 0.05 && called > 0.6) { s.at.w = s.go.w; }
    }
    case RING, FLARE, HALO: { fall = 0.0; drag = 0.0; v = vec3f(0.0); }
    default: {}
  }
  if (kind == FLARE) { v = s.go.xyz; } else { v.y -= fall * dt; v *= exp(-drag * dt); p += v * dt; }
  s.at.w += dt;
  if (p.y < 0.0 && kind != RING && kind != FLARE && kind != HALO) {
    let hard = -v.y;
    if (kind == SPARK && hard > 0.7) {
      p.y = -p.y * 0.4; v = vec3f(v.x * 0.6, hard * 0.42, v.z * 0.6); s.at.w += 0.12 * s.go.w;
    } else if (kind == SHARD && hard > 2.6) {
      p.y = 0.004; v = vec3f(v.x * 0.55, hard * 0.24, v.z * 0.55); s.pull.w *= 1.4;
    } else if (kind == EMBER || kind == MIST || kind == DUST) {
      p.y = 0.005; v.y = abs(v.y) * 0.3;
    } else {
      // The lake takes it and closes over it.
      let hot = kind == MOLTEN || kind == SPARK;
      let size = select(s.look.y * 1.9, s.look.y * 3.4, kind == MOLTEN) + min(hard, 5.0) * 0.004;
      s.look = vec4f(f32(RING), clamp(size, 0.012, 0.16), s.look.z, select(select(0.0, 1.0, kind == INK), 2.0, hot));
      p.y = 0.0; v = vec3f(0.0); s.at.w = 0.0; s.go.w = select(0.55, 0.85, kind == SHARD || kind == MOLTEN) * (0.6 + 0.6 * s.look.z);
    }
  }
  s.at = vec4f(p, s.at.w); s.go = vec4f(v, s.go.w);
  sparks[i] = s;
}
