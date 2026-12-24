// Photo mode. One path per pixel and frame, with real bounces, area lights and a lens, added up while nothing moves.
#include "math.wgsl"
#include "scene.wgsl"
#include "atlas.wgsl"
#include "sdf.wgsl"
#include "trace.wgsl"
#include "sky.wgsl"
#include "material.wgsl"
#include "light.wgsl"
#include "stage.wgsl"
#include "water.wgsl"
#include "air.wgsl"
#include "sculpt.wgsl"
#include "skin-sagi.wgsl"
#include "skin-tetsu.wgsl"
#include "skin-prop.wgsl"
#include "look.wgsl"
#include "rays.wgsl"
#include "random.wgsl"

struct Photo {
  lens: vec4f, // radius of the aperture, distance in focus, samples so far, -
  size: vec4f, // width, height of the photograph
}
@group(1) @binding(0) var<uniform> photo: Photo;
@group(1) @binding(1) var sum: texture_2d<f32>;

const BOUNCES = 5;

fn sunlight(p: vec3f, n: vec3f, v: vec3f, m: Material) -> vec3f {
  if (dot(n, scene.sun.xyz) < -0.35) { return vec3f(0.0); }
  // A point on the disc of the sun: its softness is the angle it covers.
  let l = normalize(scene.sun.xyz + basis(scene.sun.xyz) * vec3f(disc() * scene.sun.w, 0.0));
  if (trace(p, l, 0.003, 30.0, 40).part >= 0) { return vec3f(0.0); }
  return direct(m, n, v, l, 0.35) * scene.sunColor.rgb;
}
fn lamp(p: vec3f, n: vec3f, v: vec3f, m: Material) -> vec3f {
  let count = u32(scene.counts.y);
  if (count == 0u) { return vec3f(0.0); }
  let light = scene.lights[min(u32(dice().x * f32(count)), count - 1u)];
  let to = light.at.xyz + (dice() - 0.5) * 0.12 - p; let d2 = dot(to, to); let r = light.at.w;
  if (d2 > r * r) { return vec3f(0.0); }
  let d = sqrt(d2);
  if (trace(p, to / d, 0.003, d - 0.05, 32).part >= 0) { return vec3f(0.0); }
  return direct(m, n, v, to / d, 0.2) * light.color.rgb * sq(sat(1.0 - sq(d2 / (r * r)))) / (d2 + 0.02) * f32(count);
}

fn radiance(from_: vec3f, towards: vec3f) -> vec4f {
  var ro = from_; var rd = towards;
  var through = vec3f(1.0); var light = vec3f(0.0); var depth = 400.0; var near = 0.05;
  for (var bounce = 0; bounce < BOUNCES; bounce++) {
    let water = select(FAR, (scene.stage.w - ro.y) / rd.y, rd.y < -1e-5);
    let hit = trace(ro, rd, near, min(water, 400.0), select(40, 72, bounce == 0));
    let t = select(min(water, 400.0), hit.t, hit.part >= 0);
    if (bounce == 0) { depth = t; }
    // The mist in between takes some light away and adds its own. `air` is linear, so two probes give both.
    let haze = air(vec3f(0.0), rd, ro, t);
    light += through * haze;
    through *= max(air(vec3f(1.0), rd, ro, t) - haze, vec3f(0.0));
    if (hit.part < 0 && water >= 400.0) {
      let c = skyColor(rd, 0.0);
      // After a bounce, the disc of the sun was already counted by `sunlight`.
      light += through * select(c, min(c, vec3f(6.0)), bounce > 0);
      break;
    }
    let p = ro + rd * t;
    let u = dice();
    if (hit.part < 0) {
      let n = waterNormal(p, t);
      let deep = lake(p, n, rd, vec3f(0.0), t);
      light += through * deep;
      through *= max(lake(p, n, rd, vec3f(1.0), t) - deep, vec3f(0.0));
      rd = reflect(rd, n); rd.y = max(rd.y, 0.003); rd = normalize(rd);
      ro = p; near = 0.002;
      continue;
    }
    let at = resolve(hit, ro, rd, bounce == 0);
    let v = -rd; let n = at.n; let m = at.m; let nv = clamp(dot(n, v), 0.02, 1.0);
    ro = p + at.face * 0.0025; near = 0.003;
    light += through * min(m.glow, vec3f(40.0));
    light += through * (sunlight(ro, n, v, m) + lamp(ro, n, v, m));

    let fc = m.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
    let pc = select(0.0, clamp(fc, 0.15, 0.9), m.coat > 0.01);
    if (u.x < pc) {
      rd = reflect(rd, facet(n, v, 0.012)); through *= fc / pc;
    } else {
      through *= (1.0 - fc) / (1.0 - pc);
      let f = fresnel(mix(vec3f(0.04), m.albedo, m.metal), nv);
      let ps = mix(clamp(dot(f, vec3f(0.33)), 0.12, 0.9), 1.0, m.metal);
      if (u.y < ps) {
        rd = reflect(rd, facet(n, v, max(m.rough * m.rough, 0.002))); through *= f / ps;
      } else {
        rd = around(n); through *= m.albedo * (1.0 - m.metal) * (1.0 - f) / (1.0 - ps);
      }
    }
    if (dot(rd, n) <= 0.0) { break; }
    if (max(through.r, max(through.g, through.b)) < 0.004) { break; }
  }
  return vec4f(light, depth);
}

@fragment
fn fs_main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let cam = scene.camera;
  let count = photo.lens.z;
  seed = vec3u(u32(pixel.x), u32(pixel.y), u32(count) + 1u);
  let at = pixel.xy + dice().xy - 0.5;
  let size = photo.size.xy;
  let ndc = vec2f(at.x / size.x * 2.0 - 1.0, 1.0 - at.y / size.y * 2.0);
  let through = cam.forward.xyz + (cam.right.xyz * ndc.x * cam.right.w + cam.up.xyz * ndc.y) * cam.eye.w;
  let lens = disc() * photo.lens.x;
  let shift = cam.right.xyz * lens.x + cam.up.xyz * lens.y;
  let now = radiance(cam.eye.xyz + shift, normalize(through * photo.lens.y - shift));
  // One path that found the sun through three mirrors must not leave a white dot for the rest of the exposure.
  let c = min(max(now.rgb, vec3f(0.0)), vec3f(24.0));
  let before = textureLoad(sum, vec2i(pixel.xy), 0);
  return select(before + vec4f(c, now.a), vec4f(c, now.a), count < 0.5);
}
