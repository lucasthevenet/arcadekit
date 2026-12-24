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

fn trace(ro: vec3f, rd: vec3f, near: f32, far: f32, steps: i32) -> Hit {
  var hit = traceParts(ro, rd, near, far, steps);
  let cord = traceCords(ro, rd, near, hit.t);
  if (cord.part >= 0) { hit = cord; }
  let stage = traceStage(ro, rd, near, hit.t);
  if (stage < hit.t) { hit = Hit(stage, STAGE, ro + rd * stage); }
  return hit;
}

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

struct Point { p: vec3f, n: vec3f, m: Material, close: f32 }
fn resolve(hit: Hit, ro: vec3f, rd: vec3f, fine: bool) -> Point {
  let p = ro + rd * hit.t;
  if (hit.part >= STAGE) {
    let n = stageNormal(p);
    let m = stageMaterial(p, n);
    return Point(p, n, m, 1.0);
  }
  if (hit.part >= CORD) {
    let c = scene.cords[hit.part - CORD];
    let ba = c.b.xyz - c.a.xyz;
    let along = sat(dot(p - c.a.xyz, ba) / dot(ba, ba));
    let n = normalize(p - c.a.xyz - ba * along);
    return Point(p, n, Material(vec3f(0.62, 0.025, 0.02), 0.65, 0.0, 0.0, 0.3, vec3f(0.0)), 1.0);
  }
  let i = u32(hit.part);
  let n = partNormal(i, hit.local);
  return Point(p, n, skin(i, hit.local, n, fine), 1.0);
}

fn shade(hit: Hit, ro: vec3f, rd: vec3f, first: bool) -> vec3f {
  let at = resolve(hit, ro, rd, first);
  let v = -rd; let n = at.n; let m = at.m;
  let p = at.p + n * 0.002;
  let nv = max(dot(n, v), 0.02);
  var lit = 0.0;
  if (dot(n, scene.sun.xyz) > -0.3) { lit = shadow(p, scene.sun.xyz, 6.0, scene.sun.w, select(10, 22, first)); }
  var ao = 1.0;
  if (first) { ao = occlusion(p, n); }
  // The lake throws light back up.
  let sky = mix(skyLight(n), skyLight(reflect(n, vec3f(0, 1, 0))) * 0.75, sat(0.5 - n.y * 0.5));
  var c = direct(m, n, v, scene.sun.xyz, 0.35) * scene.sunColor.rgb * lit;
  c += m.albedo * (1.0 - m.metal) * sky * ao;
  c += pointLights(m, p, n, v);
  // Reflections: metal by its roughness, the glaze like a mirror.
  let r = reflect(rd, n);
  let f0 = mix(vec3f(0.04), m.albedo, m.metal);
  let horizon = sat(1.0 + r.y * 6.0);
  var seen = skyColor(vec3f(r.x, abs(r.y), r.z), m.rough) * mix(0.8, 1.0, horizon);
  var glaze = skyColor(vec3f(r.x, abs(r.y), r.z), 0.04);
  if (first && (m.coat > 0.05 || m.metal > 0.5)) {
    let bounce = traceParts(p, r, 0.004, 3.0, 14);
    if (bounce.part >= 0) {
      let b = resolve(bounce, p, r, false);
      let c1 = b.m.glow + b.m.albedo * (skyLight(b.n) + scene.sunColor.rgb * sat(dot(b.n, scene.sun.xyz)) * 0.18);
      seen = mix(c1, seen, sat(m.rough * 0.8)); glaze = c1;
    }
  }
  let gloss = mix(ao, 1.0, 0.35);
  c += seen * envBrdf(f0, m.rough, nv) * gloss;
  let fc = m.coat * (0.04 + 0.96 * pow(1.0 - nv, 5.0));
  c = c * (1.0 - fc) + glaze * fc * gloss;
  return c + m.glow;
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

@fragment
fn fs_main(@builtin(position) pixel: vec4f) -> Out {
  let cam = scene.camera;
  let uv = (pixel.xy + vec2f(cam.up.w, cam.forward.w)) * scene.size.zw;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let rd = normalize(cam.forward.xyz + (cam.right.xyz * ndc.x * cam.right.w + cam.up.xyz * ndc.y) * cam.eye.w);
  let ro = cam.eye.xyz;
  let water = select(FAR, (scene.stage.w - ro.y) / rd.y, rd.y < -1e-5);
  let hit = trace(ro, rd, 0.05, min(water, 400.0), 48);
  var c = vec3f(0.0); var t = water; var was = ro + rd * 1000.0;
  if (hit.part >= 0) {
    c = air(shade(hit, ro, rd, true), rd, ro, hit.t);
    t = hit.t; was = wasAt(hit, ro + rd * hit.t);
  } else if (water < FAR) {
    let p = ro + rd * water;
    let n = waterNormal(p, water);
    var r = reflect(rd, n); r.y = max(r.y, 0.003); r = normalize(r);
    let mirror = trace(p, r, 0.002, 400.0, 20);
    var seen = vec3f(0.0); var virtualP = p + r * 1000.0;
    if (mirror.part >= 0) {
      seen = shade(mirror, p, r, false); virtualP = wasAt(mirror, p + r * mirror.t);
      seen = air(seen, r, p, mirror.t);
    } else {
      seen = air(skyColor(r, 0.0), r, p, 400.0);
    }
    c = air(lake(p, n, rd, seen, water), rd, ro, water);
    was = vec3f(virtualP.x, 2.0 * scene.stage.w - virtualP.y, virtualP.z);
  } else {
    c = air(skyColor(rd, 0.0), rd, ro, 400.0);
    t = 400.0;
  }
  let here = uv; let there = screen(scene.before, was);
  return Out(vec4f(min(c, vec3f(60.0)), min(t, 400.0)), vec4f(there - here, 0.0, 1.0));
}
