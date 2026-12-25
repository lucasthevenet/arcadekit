#include "math.wgsl"
#include "scene.wgsl"
#include "sky.wgsl"
// What everything drawn over the traced picture shares. The lake shows each thing once more: it is drawn again below the
// surface, and only where the traced ray ended on water.
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var traced: texture_2d<f32>;
@group(0) @binding(2) var skyMap: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;

fn skySeen(rd: vec3f) -> vec3f { return textureSampleLevel(skyMap, linear, skyAt(rd), 0.0).rgb * scene.ambient.rgb; }

/** Where a viewer stands who sees the mirror image directly. */
fn eyeFor(under: f32) -> vec3f { return scene.camera.eye.xyz * vec3f(1.0, 1.0 - 2.0 * under, 1.0); }

fn project(p: vec3f) -> vec4f {
  let cam = scene.camera; let d = p - cam.eye.xyz; let z = dot(d, cam.forward.xyz);
  return vec4f(dot(d, cam.right.xyz) / (cam.right.w * cam.eye.w), dot(d, cam.up.xyz) / cam.eye.w, z * 0.5, z);
}
/** A vertex of something that is not drawn. All corners of a triangle here are one point outside the picture. */
const NOWHERE = vec4f(2.0, 2.0, 2.0, 1.0);
/** Metres that one traced pixel covers at this distance. */
fn grain(away: f32) -> f32 { return 2.0 * away * scene.camera.eye.w * scene.size.w; }

/** The mirror image of a point, pushed around by the waves it is seen through. */
fn reflected(p: vec3f) -> vec3f {
  let eye = scene.camera.eye.xyz; let d = vec3f(p.x, -p.y, p.z) - eye;
  let q = eye + d * eye.y / max(eye.y + p.y, 0.01);
  let t = scene.clock.x;
  let sway = vec2f(noise2(q.xz * vec2f(3.1, 9.0) + vec2f(t * 0.9, t * 0.5)), noise2(q.xz * vec2f(5.3, 14.0) + vec2f(7.0 - t * 0.7, t * 1.1))) - 0.5;
  let deep = min(p.y, 2.0);
  return vec3f(p.x + sway.x * (0.02 + deep * 0.13), -p.y * (1.0 + sway.y * 0.22), p.z);
}
/** Small waves tear the mirror image of a light into stripes. */
fn broken(p: vec3f) -> f32 { return smoothstep(0.2, 0.6, noise2(vec2f(p.x * 5.0, p.y * 30.0 + scene.clock.x * 2.4))); }
/** Turn a vector around an axis. */
fn about(axis: vec3f, a: f32, v: vec3f) -> vec3f { let c = cos(a); return v * c + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - c); }
/** How much of itself the lake shows from here. */
fn mirrorShare(p: vec3f) -> f32 {
  let eye = scene.camera.eye.xyz;
  let down = (eye.y + p.y) / distance(eye, vec3f(p.x, -p.y, p.z));
  return mix(pow(1.0 - down, 5.0), 1.0, 0.30);
}

/** 0 behind the picture, 1 in front of it, soft in between so nothing is cut off by a hard line. */
fn uncovered(world: vec3f, soft: f32, under: f32) -> f32 {
  let eye = scene.camera.eye.xyz; let seen = project(world);
  let depth = textureLoad(traced, vec2i((seen.xy / seen.w * vec2f(0.5, -0.5) + 0.5) * scene.size.xy), 0).a;
  let away = distance(world, eye);
  if (under < 0.5) { return sat((depth - away) / soft + 0.5); }
  let height = eye.y + (world.y - eye.y) / away * depth;
  return (1.0 - smoothstep(0.02, 0.06, abs(height))) * step(world.y, 0.0);
}

/** Every light of the scene at a point, for things too small to have a shadow. */
fn litAt(p: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0u; i < u32(scene.counts.y); i++) {
    let light = scene.lights[i]; let to = light.at.xyz - p; let d2 = dot(to, to);
    sum += light.color.rgb * sq(sat(1.0 - sq(d2 / (light.at.w * light.at.w)))) / (d2 + 0.08);
  }
  return sum;
}
fn corner(i: u32) -> vec2f { return vec2f(f32((0x32u >> i) & 1u), f32((0x2cu >> i) & 1u)) * 2.0 - 1.0; }
