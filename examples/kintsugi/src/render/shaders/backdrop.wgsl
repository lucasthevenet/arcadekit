#include "math.wgsl"
#include "scene.wgsl"
#include "sky.wgsl"
@group(0) @binding(0) var<uniform> scene: Scene;

fn ridge(x: f32, seed: f32, rough: f32) -> f32 {
  return fbm2(vec2f(x * rough + seed, seed * 1.7), 7);
}

fn paint(rd: vec3f) -> vec3f {
  let sun = scene.sun.xyz;
  let up = max(rd.y, 0.0);
  let toward = max(dot(rd, sun), 0.0);
  // Vermilion dusk.
  var c = mix(vec3f(1.25, 0.42, 0.16), vec3f(0.42, 0.12, 0.20), smoothstep(0.0, 0.30, up));
  c = mix(c, vec3f(0.05, 0.035, 0.11), smoothstep(0.18, 0.85, up));
  c += vec3f(1.6, 0.62, 0.20) * pow(toward, 14.0) * 0.55;
  // Long clouds, lit from below.
  if (rd.y > 0.005) {
    let q = rd.xz / (rd.y + 0.10);
    let warp = vec2f(fbm2(q * 0.7, 4), fbm2(q * 0.7 + 9.0, 4));
    let n = fbm2(q * vec2f(0.55, 1.5) + warp * 1.6, 7);
    let cover = smoothstep(0.46, 0.80, n) * smoothstep(0.01, 0.16, rd.y);
    let rim = 1.0 - smoothstep(0.46, 0.80, n);
    let lit = mix(vec3f(0.20, 0.06, 0.12), vec3f(2.0, 0.62, 0.22), rim * (0.25 + 0.75 * pow(toward, 3.0)));
    c = mix(c, lit, cover * 0.8);
  }
  // The disc itself, drawn over the clouds like a woodblock print.
  let a = acos(clamp(dot(rd, sun), -1.0, 1.0));
  let disc = 1.0 - smoothstep(scene.sunColor.w - 0.0012, scene.sunColor.w + 0.0012, a);
  c = mix(c, vec3f(7.5, 2.1, 0.55), disc);
  // Ridges, each one further into the mist.
  let lon = atan2(rd.x, -rd.z);
  for (var i = 0; i < 4; i++) {
    let f = f32(i);
    let h = (0.115 - f * 0.024) * (ridge(lon, 3.0 + f * 7.3, 2.2 + f * 1.7) * 1.7 - 0.28);
    let m = 1.0 - smoothstep(h - 0.0009, h + 0.0009, rd.y);
    let base = mix(vec3f(0.62, 0.20, 0.17), vec3f(0.11, 0.045, 0.085), f / 3.0);
    let fog = 1.0 - smoothstep(-0.01, max(h, 0.0), rd.y);
    c = mix(c, mix(base, vec3f(1.1, 0.42, 0.22), fog * 0.75), m);
  }
  return c;
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  return vec4f(paint(skyRay(uv)), 1.0);
}
