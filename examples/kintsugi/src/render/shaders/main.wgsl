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

fn pointLights(m: Material, p: vec3f, n: vec3f, v: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  let count = u32(scene.counts.y);
  for (var i = 0u; i < count; i++) {
    let to = scene.lights[i].at.xyz - p; let d2 = dot(to, to); let r = scene.lights[i].at.w;
    if (d2 > r * r) { continue; }
    let fade = sq(sat(1.0 - sq(d2 / (r * r)))) / (d2 + 0.02);
    sum += direct(m, n, v, to / sqrt(d2), 0.3) * scene.lights[i].color.rgb * fade;
  }
  return sum;
}

struct Out {
  @location(0) color: vec4f,  // radiance, distance
  @location(1) motion: vec4f, // where this point was on the last frame, in uv
}

fn screen(cam: Camera, p: vec3f) -> vec2f {
  let d = p - cam.eye.xyz;
  let z = max(dot(d, cam.forward.xyz), 1e-3);
  let xy = vec2f(dot(d, cam.right.xyz) / cam.right.w, dot(d, cam.up.xyz)) / (z * cam.eye.w);
  return vec2f(xy.x, -xy.y) * 0.5 + 0.5;
}
fn wasAt(hit: Hit, p: vec3f) -> vec3f {
  if (hit.part < 0 || hit.part >= STAGE) { return p; }
  if (hit.part >= CORD) { return p - scene.cords[hit.part - CORD].drift.xyz; }
  let w = vec4f(hit.local, 1.0); let i = hit.part;
  return vec3f(dot(scene.parts[i].was0, w), dot(scene.parts[i].was1, w), dot(scene.parts[i].was2, w));
}

// What a leg of the path looks for.
const EYE = 0;   // what the camera sees
const LAKE = 1;  // what the water mirrors
const GLAZE = 2; // what the armour under the eye mirrors

/**
 * A pixel follows its ray and at most one reflection, because the lake and the armour never mirror each other here.
 * Both legs run through the one loop below. Every call is pasted into the finished program, so a second call to
 * `resolve` alone would add seconds to the time that Windows needs before the first picture.
 */
@fragment
fn fs_main(@builtin(position) pixel: vec4f) -> Out {
  let cam = scene.camera;
  let uv = (pixel.xy + vec2f(cam.up.w, cam.forward.w)) * scene.size.zw;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let look = normalize(cam.forward.xyz + (cam.right.xyz * ndc.x * cam.right.w + cam.up.xyz * ndc.y) * cam.eye.w);
  let eye = cam.eye.xyz;
  let water = select(FAR, (scene.stage.w - eye.y) / look.y, look.y < -1e-5);

  var leg = EYE; var ro = eye; var rd = look;
  var near = 0.05; var far = min(water, 400.0); var steps = 48;
  var t = 400.0;                  // to the first thing in the way
  var here = eye + look * 1000.0; // where that is
  var was = here;                 // and where it was on the last frame
  var c = vec3f(0.0);
  var kept = vec3f(0.0); var gain = vec3f(0.0); // the light without the armour's reflection, and how strong that is
  var ripple = vec3f(0.0);
  for (var turn = 0; turn < 2; turn++) {
    var hit = traceParts(ro, rd, near, far, steps);
    if (leg != GLAZE) { hit = beyond(ro, rd, near, hit); }
    if (hit.part < 0) {
      if (leg == GLAZE) { break; }
      if (leg == EYE && water < FAR) {
        t = water; ro = eye + look * water; ripple = waterNormal(ro, water);
        rd = reflect(look, ripple); rd.y = max(rd.y, 0.003); rd = normalize(rd);
        near = 0.002; far = 400.0; steps = 20; leg = LAKE;
        continue;
      }
      c = skyColor(rd, 0.0); far = 400.0;
      if (leg == LAKE) { here = ro + rd * 1000.0; was = here; }
      break;
    }
    let at = resolve(hit, ro, rd, leg == EYE);
    let n = at.n; let m = at.m;
    let ambient = skyLight(n);
    if (leg == GLAZE) {
      c = kept + gain * (m.glow + m.albedo * (ambient + scene.sunColor.rgb * sat(dot(n, scene.sun.xyz)) * 0.18));
      break;
    }
    here = ro + rd * hit.t; was = wasAt(hit, here); far = hit.t;
    let first = leg == EYE;
    if (first) { t = hit.t; }
    let v = -rd; let p = at.p + at.face * 0.002;
    let nv = clamp(dot(n, v), 0.02, 1.0);
    var lit = 0.0;
    if (dot(n, scene.sun.xyz) > -0.3) { lit = shadow(p, scene.sun.xyz, 6.0, scene.sun.w, select(10, 22, first)); }
    var ao = 1.0;
    if (first) { ao = occlusion(p, n); }
    // The lake throws light back up.
    let sky = mix(ambient, skyLight(reflect(n, vec3f(0, 1, 0))) * 0.75, sat(0.5 - n.y * 0.5));
    let coat = m.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
    var body = direct(m, n, v, scene.sun.xyz, 0.35) * scene.sunColor.rgb * lit;
    body += m.albedo * (1.0 - m.metal) * sky * ao + pointLights(m, p, n, v);
    // Reflections: metal by its roughness, the glaze like a mirror.
    let r = reflect(rd, n); let up = vec3f(r.x, abs(r.y), r.z);
    let gloss = mix(ao, 1.0, 0.35);
    let metal = envBrdf(mix(vec3f(0.04), m.albedo, m.metal), m.rough, nv) * gloss * (1.0 - coat);
    let seen = skyColor(up, m.rough) * mix(0.8, 1.0, sat(1.0 + r.y * 6.0));
    kept = body * (1.0 - coat) + m.glow;
    c = kept + seen * metal + skyColor(up, 0.04) * coat * gloss;
    if (!first || (m.coat <= 0.05 && m.metal <= 0.5)) { break; }
    // The armour may mirror more armour. The rougher it is, the more of the sky stays in it.
    let blur = sat(m.rough * 0.8);
    kept += seen * metal * blur; gain = metal * (1.0 - blur) + coat * gloss;
    ro = p; rd = r; near = 0.004; far = 3.0; steps = 14; leg = GLAZE;
  }
  if (leg == LAKE) {
    c = lake(eye + look * water, ripple, look, air(c, rd, ro, far), water);
    // Waves bend the mirror image away from where a still lake shows it. Only what moved since the last frame may count,
    // or calm water would be smeared.
    here.y = 2.0 * scene.stage.w - here.y; was.y = 2.0 * scene.stage.w - was.y;
  }
  c = air(c, look, eye, t);
  let moved = screen(scene.before, was) - screen(cam, here);
  return Out(vec4f(min(c, vec3f(60.0)), min(t, 400.0)), vec4f(moved, 0.0, 1.0));
}
