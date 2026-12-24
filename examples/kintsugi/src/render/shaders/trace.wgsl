// Ray queries against the baked sculptures, the silk cords and the stage.
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var form: texture_3d<f32>;
@group(0) @binding(2) var trim: texture_3d<f32>;
@group(0) @binding(3) var linear: sampler;

struct Hit {
  t: f32,
  part: i32,    // -1 is nothing, CORD and STAGE follow the parts
  local: vec3f, // in the brick's box for a part, in the world otherwise
}
const CORD = 1000;
const STAGE = 2000;

fn toLocal(i: u32, p: vec3f) -> vec3f {
  let w = vec4f(p, 1.0);
  return vec3f(dot(scene.parts[i].inv0, w), dot(scene.parts[i].inv1, w), dot(scene.parts[i].inv2, w));
}
fn turnLocal(i: u32, v: vec3f) -> vec3f {
  return vec3f(dot(scene.parts[i].inv0.xyz, v), dot(scene.parts[i].inv1.xyz, v), dot(scene.parts[i].inv2.xyz, v));
}
fn turnWorld(i: u32, v: vec3f) -> vec3f {
  return scene.parts[i].inv0.xyz * v.x + scene.parts[i].inv1.xyz * v.y + scene.parts[i].inv2.xyz * v.z;
}

/** Entry and exit of a ray through a box centred on the origin. The box is missed when x > y. */
fn slab(ro: vec3f, inv: vec3f, size: vec3f) -> vec2f {
  let n = -ro * inv; let k = abs(inv) * size;
  let a = n - k; let b = n + k;
  return vec2f(max(max(a.x, a.y), a.z), min(min(b.x, b.y), b.z));
}
fn reciprocal(v: vec3f) -> vec3f {
  return 1.0 / select(v, vec3f(1e-7), abs(v) < vec3f(1e-7));
}

fn surface(slot: f32, p: vec3f, size: vec3f) -> f32 {
  return textureSampleLevel(form, linear, brick(slot, p, size), 0.0).x;
}

/** March one brick. Returns FAR on a miss. */
fn enter(i: u32, ro: vec3f, rd: vec3f, near: f32, far: f32, steps: i32) -> f32 {
  let size = scene.parts[i].size;
  let o = toLocal(i, ro); let d = turnLocal(i, rd);
  let span = slab(o, reciprocal(d), size.xyz);
  var t = max(span.x, near) + 1e-4;
  let end = min(span.y, far);
  if (t >= end) { return FAR; }
  for (var n = 0; n < steps; n++) {
    let h = surface(size.w, o + d * t, size.xyz);
    if (h < 0.0004 + 0.00025 * t) { return t; }
    t += max(h * 0.92, 0.0006);
    if (t > end) { break; }
  }
  return FAR;
}

fn traceParts(ro: vec3f, rd: vec3f, near: f32, far: f32, steps: i32) -> Hit {
  var hit = Hit(far, -1, vec3f(0.0));
  let inv = reciprocal(rd);
  let groups = u32(scene.counts.x);
  for (var g = 0u; g < groups; g++) {
    let lo = scene.groups[g].lo; let hi = scene.groups[g].hi;
    let span = slab(ro - (lo.xyz + hi.xyz) * 0.5, inv, (hi.xyz - lo.xyz) * 0.5);
    if (span.x > min(span.y, hit.t) || span.y < near) { continue; }
    let first = u32(lo.w); let end = first + u32(hi.w);
    for (var i = first; i < end; i++) {
      let t = enter(i, ro, rd, near, hit.t, steps);
      if (t < hit.t) { hit.t = t; hit.part = i32(i); }
    }
  }
  if (hit.part >= 0) { hit.local = toLocal(u32(hit.part), ro + rd * hit.t); }
  return hit;
}

/** Ray against a capsule with one radius per end, close enough for a cord. */
fn rayCord(ro: vec3f, rd: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let ba = b - a; let oa = ro - a;
  let baba = dot(ba, ba); let bard = dot(ba, rd); let baoa = dot(ba, oa);
  let rdoa = dot(rd, oa); let oaoa = dot(oa, oa);
  let A = baba - bard * bard; var B = baba * rdoa - baoa * bard; var C = baba * oaoa - baoa * baoa - r * r * baba;
  var h = B * B - A * C;
  if (h < 0.0) { return FAR; }
  let t = (-B - sqrt(h)) / A;
  let y = baoa + t * bard;
  if (y > 0.0 && y < baba) { return t; }
  let oc = select(ro - b, oa, y <= 0.0);
  B = dot(rd, oc); C = dot(oc, oc) - r * r; h = B * B - C;
  return select(-B - sqrt(max(h, 0.0)), FAR, h < 0.0);
}
fn traceCords(ro: vec3f, rd: vec3f, near: f32, far: f32) -> Hit {
  var hit = Hit(far, -1, vec3f(0.0));
  let count = u32(scene.counts.z);
  if (count == 0u) { return hit; }
  let inv = reciprocal(rd);
  for (var who = 0u; who < 2u; who++) {
    let box = scene.cordBox[who];
    let oc = ro - box.xyz; let b = dot(oc, rd); let h = b * b - dot(oc, oc) + box.w * box.w;
    if (h < 0.0 || -b - sqrt(h) > hit.t || -b + sqrt(h) < near) { continue; }
    let first = who * CORDS / 2u; let end = first + u32(select(scene.counts.z, scene.counts.w, who == 1u));
    for (var i = first; i < end; i++) {
      let t = rayCord(ro, rd, scene.cords[i].a.xyz, scene.cords[i].b.xyz, scene.cords[i].a.w);
      if (t > near && t < hit.t) { hit.t = t; hit.part = CORD + i32(i); }
    }
  }
  hit.local = ro + rd * hit.t;
  return hit;
}

/** How much of the light arrives, with a penumbra that widens with distance to the blocker. */
fn shadow(ro: vec3f, rd: vec3f, far: f32, soft: f32, steps: i32) -> f32 {
  var lit = 1.0;
  let inv = reciprocal(rd);
  let groups = u32(scene.counts.x);
  for (var g = 0u; g < groups; g++) {
    let lo = scene.groups[g].lo; let hi = scene.groups[g].hi;
    let span = slab(ro - (lo.xyz + hi.xyz) * 0.5, inv, (hi.xyz - lo.xyz) * 0.5 + 0.04);
    if (span.x > min(span.y, far) || span.y < 0.0) { continue; }
    let first = u32(lo.w); let end = first + u32(hi.w);
    for (var i = first; i < end; i++) {
      let size = scene.parts[i].size;
      let o = toLocal(i, ro); let d = turnLocal(i, rd);
      let gap = slab(o, reciprocal(d), size.xyz);
      var t = max(gap.x, 0.004);
      let stop = min(gap.y, far);
      if (t >= stop) { continue; }
      for (var n = 0; n < steps; n++) {
        let h = surface(size.w, o + d * t, size.xyz);
        lit = min(lit, 0.5 + 0.5 * h / (soft * t));
        t += clamp(h, 0.006, 0.08);
        if (lit < 0.0 || t > stop) { break; }
      }
      if (lit <= 0.0) { return 0.0; }
    }
  }
  lit = max(lit, 0.0);
  return lit * lit * (3.0 - 2.0 * lit);
}

/** Distance from a point to the nearest sculpture, never more than `reach`. */
fn nearest(p: vec3f, reach: f32) -> f32 {
  var best = reach;
  let groups = u32(scene.counts.x);
  for (var g = 0u; g < groups; g++) {
    let lo = scene.groups[g].lo; let hi = scene.groups[g].hi;
    let away = length(max(max(lo.xyz - p, p - hi.xyz), vec3f(0.0)));
    if (away > best) { continue; }
    let first = u32(lo.w); let end = first + u32(hi.w);
    for (var i = first; i < end; i++) {
      let size = scene.parts[i].size;
      let q = toLocal(i, p);
      let outside = length(max(abs(q) - size.xyz, vec3f(0.0)));
      if (outside < best) { best = min(best, outside + surface(size.w, q, size.xyz)); }
    }
  }
  return best;
}
fn occlusion(p: vec3f, n: vec3f) -> f32 {
  var dark = 0.0; var weight = 0.55;
  for (var i = 1; i <= 4; i++) {
    let h = 0.016 * f32(i * i);
    dark += weight * max(h - nearest(p + n * h, h), 0.0) / h;
    weight *= 0.72;
  }
  return sat(1.0 - dark * 0.72);
}

fn partNormal(i: u32, p: vec3f) -> vec3f {
  let size = scene.parts[i].size;
  let e = size.xyz / BRICK * 1.6;
  let k = vec2f(1.0, -1.0);
  // Four samples on a tetrahedron, scaled per axis because bricks are not cubes.
  let a = surface(size.w, p + k.xyy * e, size.xyz); let b = surface(size.w, p + k.yyx * e, size.xyz);
  let c = surface(size.w, p + k.yxy * e, size.xyz); let d = surface(size.w, p + k.xxx * e, size.xyz);
  return normalize(turnWorld(i, (k.xyy * a + k.yyx * b + k.yxy * c + k.xxx * d) / e));
}
