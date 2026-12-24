#include "math.wgsl"
#include "scene.wgsl"
#include "sky.wgsl"
#include "land.wgsl"
#include "dusk.wgsl"
#include "night.wgsl"
#include "storm.wgsl"
@group(0) @binding(0) var<uniform> scene: Scene;

/** Radiance, and in alpha a mask for the part of the sky that keeps moving: stars at night, clouds in the storm. */
fn paint(rd: vec3f) -> vec4f {
  var c = vec4f(scene.fog.rgb, 0.0);
  // Loops that run once, because a software GPU works out every case of a switch but skips a loop it never enters.
  // Nothing looks up the half under the water, except a filter that touches its first rows.
  let above = rd.y > -0.01; let stage = i32(scene.stage.x);
  let up = vec3f(rd.x, max(rd.y, 1e-4), rd.z);
  for (var on = above && stage == 0; on; on = false) { c = dusk(up); }
  for (var on = above && stage == 1; on; on = false) { c = night(up); }
  for (var on = above && stage >= 2; on; on = false) { c = storm(up); }
  return c;
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f { return paint(skyRay(uv)); }
