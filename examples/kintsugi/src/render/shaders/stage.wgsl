// Scenery too large or too many for bricks: the torii, mooring poles, reeds and paper lanterns. Rays meet it directly.
const TORII = vec3f(0.0, 0.0, -10.5);
const TORII_BOX = vec3f(3.75, 2.95, 1.75); // half extents, standing on the bed
const POLES = 9;
const REEDS = 3;
const FILLS = 2u;     // `fills` in stage.ts: lights that model the fighters and are not things in the world
const LANTERNS = 5;   // `lanterns` in stage.ts: the lights after those are the flames of paper lanterns
const STRAYS = 7;     // lanterns further out that light nothing

/** What the last call of `traceStage` found. `resolve` always asks about the hit it was just given, so the search for
 * a normal and a material does not start again. */
struct Thing { kind: i32, index: i32, made: f32, shade: f32 }
const GATE = 0; const POLE = 1; const REED = 2; const LANTERN = 3;
var<private> thing: Thing;

fn dusky() -> bool { return scene.stage.x < 0.5; }
fn nightly() -> bool { return scene.stage.x > 0.5 && scene.stage.x < 1.5; }

// The torii, in its own space. x is mirrored, and so is z for the small posts that brace the large ones.
fn ropeAt(x: f32) -> f32 { return 2.72 + 0.115 * x * x; }
/** Straw rope, tassels and folded paper. x is the distance, y tells straw 3 from paper 4. */
fn garland(p: vec3f) -> vec2f {
  let y = ropeAt(p.x);
  let off = vec2f((p.y - y) / sqrt(1.0 + 0.053 * p.x * p.x), p.z);
  let thick = 0.050 + 0.070 * sqrt(max(1.0 - p.x * p.x * 0.22, 0.0));
  let twist = 0.012 * sin(p.x * 30.0 + atan2(off.y, off.x) * 3.0);
  var d = max(length(off) - thick - twist, abs(p.x) - 2.08) * 0.8;
  let slot = clamp(round(p.x / 0.72 - 0.5), -3.0, 2.0);
  let at = (slot + 0.5) * 0.72;
  let hang = p.y - ropeAt(at);
  let blow = scene.weather.y * sin(scene.clock.x * 2.1 + at * 3.0) * 0.10 + scene.weather.y * scene.weather.y * 0.16;
  let q = vec3f(p.x - at - blow * hang * hang * 1.4, -hang - 0.08, p.z - 0.05 + blow * hang * 0.9);
  // Four squares, each one hanging from the corner of the last.
  let step = clamp(floor(q.y / 0.125), 0.0, 3.0);
  let side = select(-1.0, 1.0, (i32(step) & 1) == 0);
  let paper = max(max(abs(q.x - side * 0.036) - 0.070, abs(q.y - 0.25) - 0.25), abs(q.z + side * 0.012) - 0.004) * 0.7;
  let knot = clamp(round(p.x / 0.72), -2.0, 2.0) * 0.72;
  let straw = sdLimb(p - vec3f(knot, ropeAt(knot), 0.0), vec3f(0, -0.06, 0), vec3f(0, -0.36, 0.0), 0.026, 0.055) + 0.004 * sin(p.x * 210.0);
  d = min(d, straw * 0.8);
  return select(vec2f(d, 3.0), vec2f(paper, 4.0), paper < d);
}

/** x is the distance, y the material: 0 vermilion, 1 the black roof, 2 plain wood, 3 straw, 4 paper, 5 gilt. */
fn torii(p: vec3f) -> vec2f {
  let q = vec3f(abs(p.x), p.y, p.z); let s = vec3f(q.xy, abs(p.z));
  let bow = 0.007 * q.x * q.x + 0.0021 * q.x * q.x * q.x * q.x;
  var red = sdLimb(q, vec3f(2.34, -0.4, 0.0), vec3f(2.04, 4.55, 0.0), 0.265, 0.205);
  red = min(red, sdLimb(s, vec3f(2.36, -0.4, 1.36), vec3f(2.30, 2.2, 1.24), 0.125, 0.10));
  red = min(red, sdBox(p - vec3f(0, 3.62, 0), vec3f(2.78, 0.165, 0.085), 0.02));
  red = min(red, min(sdBox(s - vec3f(2.31, 1.86, 0.8), vec3f(0.055, 0.085, 0.72), 0.01), sdBox(s - vec3f(2.34, 0.72, 0.8), vec3f(0.055, 0.085, 0.72), 0.01)));
  red = min(red, sdBox(p - vec3f(0, 4.15, 0), vec3f(0.12, 0.42, 0.075), 0.01));
  red = min(red, sdPuck(q - vec3f(2.045, 4.50, 0), 0.285, 0.055, 0.02));
  // The lintel tapers outwards at its ends, and the roof rides on it with a deeper curve.
  red = min(red, sdBox(vec3f(p.x, p.y - 4.70 - bow, p.z), vec3f(2.98 + 0.25 * (p.y - 4.70), 0.135, 0.15), 0.02) * 0.93);
  let roofY = p.y - 5.00 - bow * 1.12;
  let roof = sdBox(vec3f(p.x, roofY, p.z), vec3f(3.36 + 0.4 * roofY, 0.155, 0.30 - 0.55 * max(roofY, 0.0)), 0.02) * 0.80;
  let caps = sdBox(s - vec3f(2.30, 2.25, 1.24), vec3f(0.19, 0.035, 0.17), 0.01);
  let plate = sdBox(p - vec3f(0, 4.16, 0.11 + 0.10 * (p.y - 4.1)), vec3f(0.225, 0.33, 0.028), 0.01);
  let wedge = sdBox(vec3f(abs(q.x - 2.10) - 0.265, p.y - 3.80 + 0.12 * abs(q.x - 2.10), p.z), vec3f(0.09, 0.050, 0.07), 0.008);
  let rim = max(sdBox(p - vec3f(0, 4.16, 0.115 + 0.10 * (p.y - 4.1)), vec3f(0.265, 0.37, 0.036), 0.01), -sdBox2(p.xy - vec2f(0, 4.16), vec2f(0.215, 0.32), 0.01));
  let tip = sdBox(q - vec3f(2.80, 3.62, 0), vec3f(0.035, 0.178, 0.098), 0.01);
  var best = vec2f(red, 0.0);
  let black = min(roof, min(caps, plate)); if (black < best.x) { best = vec2f(black, 1.0); }
  if (wedge < best.x) { best = vec2f(wedge, 2.0); }
  let gilt = min(rim, tip); if (gilt < best.x) { best = vec2f(gilt, 5.0); }
  // The rope only costs something near it. Further off its box keeps rays from stepping through.
  let around = sdBox(p - vec3f(0, 2.72, 0), vec3f(2.12, 0.60, 0.20), 0.0);
  if (around > 0.08) { best.x = min(best.x, around); } else { let g = garland(p); if (g.x < best.x) { best = g; } }
  return best;
}
fn traceTorii(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  let o = ro - TORII;
  let span = slab(o - vec3f(0, TORII_BOX.y - 0.3, 0), reciprocal(rd), TORII_BOX);
  var t = max(span.x, near); let end = min(span.y, far);
  if (t >= end) { return FAR; }
  for (var i = 0; i < 56; i++) {
    let h = torii(o + rd * t).x;
    if (h < 0.0005 * t) { return t; }
    t += h;
    if (t > end) { break; }
  }
  return FAR;
}

/** Mooring poles lead from the right edge into the distance, and three stand on the left. xyz, height. */
fn pole(i: i32) -> vec4f {
  let h = hash22(vec2f(f32(i) + 3.0, 8.0));
  if (i < 3) { return vec4f(-5.6 - f32(i) * 0.42 - h.x * 0.2, 0.0, -5.9 - h.y * 1.3 + f32(i) * 0.5, 0.85 + h.x * 0.75); }
  let f = f32(i - 3);
  return vec4f(4.0 + f * 0.62 + h.x * 0.25, 0.0, -7.6 - f * 2.5 - h.y * 0.4, 1.0 + h.y * 0.6);
}
fn poleTop(i: i32, foot: vec4f) -> vec3f {
  return foot.xyz + vec3f((hash11(f32(i) + 0.7) - 0.5) * 0.22, foot.w, (hash11(f32(i) + 5.1) - 0.5) * 0.14);
}
fn tracePoles(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  var best = far;
  let inv = reciprocal(rd);
  for (var side = 0; side < 2; side++) {
    let middle = select(vec3f(5.9, 0.6, -13.8), vec3f(-6.1, 0.6, -5.9), side == 0);
    let span = slab(ro - middle, inv, select(vec3f(2.3, 1.2, 6.8), vec3f(0.9, 1.2, 1.4), side == 0));
    if (max(span.x, near) > min(span.y, best)) { continue; }
    for (var i = side * 3; i < select(POLES, 3, side == 0); i++) {
      let foot = pole(i);
      let t = rayCord(ro, rd, foot.xyz - vec3f(0, 0.3, 0), poleTop(i, foot), 0.062 + 0.02 * hash11(f32(i)));
      if (t > near && t < best) { best = t; thing = Thing(POLE, i, 0.0, 1.0); }
    }
  }
  return best;
}

/** Three beds of reeds, each one a flat curtain of blades. xyz of the middle, half width. */
fn reedBed(i: i32) -> vec4f {
  if (i == 0) { return vec4f(-6.9, 0.0, -5.2, 1.5); }
  if (i == 1) { return vec4f(7.4, 0.0, -6.4, 1.7); }
  return vec4f(-9.4, 0.0, -9.0, 2.6);
}
/** Distance to the nearest blade, in metres. */
fn blade(x: f32, y: f32, seed: f32) -> f32 {
  let cell = floor(x / 0.085); var best = 9.0;
  let gust = scene.weather.y * (0.10 + 0.07 * sin(scene.clock.x * 1.7 + x * 1.3 + seed));
  for (var i = -3; i <= 3; i++) {
    let id = cell + f32(i); let h = hash22(vec2f(id, seed));
    let tall = 0.55 + 0.95 * h.x * h.x; let up = y / tall;
    if (up > 1.0) { continue; }
    let bend = ((h.y - 0.5) * 0.55 + gust * 1.6) * up * up;
    // Every third stem carries a plume.
    let plume = step(0.66, h.y) * smoothstep(0.72, 0.80, up) * (1.0 - smoothstep(0.93, 1.0, up)) * 0.016;
    let d = abs(x - (id + h.x) * 0.085 - bend * tall) - 0.0085 * (1.0 - up * up) - plume;
    best = min(best, d);
  }
  return best;
}
fn traceReeds(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  var best = far;
  for (var i = 0; i < REEDS; i++) {
    let bed = reedBed(i);
    for (var layer = 0; layer < 2; layer++) {
      let z = bed.z - f32(layer) * 0.5;
      let t = (z - ro.z) / rd.z; let x = ro.x + rd.x * t - bed.x; let y = ro.y + rd.y * t;
      if (t < near || t > best || abs(x) > bed.w || y > 1.45 || y < -0.02) { continue; }
      let thin = sq(x / bed.w);
      // Blades are never thinner than a pixel, or they would sparkle.
      let pixel = 0.6 * scene.camera.eye.w * scene.size.w * t;
      if (blade(x, y / (1.0 - 0.55 * thin), f32(i) * 7.0 + f32(layer)) < pixel) { best = t; thing = Thing(REED, i, 0.0, 1.0); }
    }
  }
  return best;
}

/** Paper lanterns ride the water at night. The first ones sit under the lights that `stage.ts` moves. xyz, turn. */
fn lanternAt(i: i32) -> vec4f {
  let turn = 0.5 + f32(i) * 1.7 + 0.25 * sin(scene.clock.x * 0.21 + f32(i));
  if (i < LANTERNS) { return vec4f(scene.lights[FILLS + u32(i)].at.xyz, turn); }
  let h = hash22(vec2f(f32(i), 21.0)); let f = f32(i - LANTERNS);
  let x = (f - 3.0) * 3.1 + (h.x - 0.5) * 2.4;
  return vec4f(x + 0.25 * sin(scene.clock.x * 0.11 + f), 0.20 + 0.012 * sin(scene.clock.x * 0.9 + f * 2.0), -13.5 - h.y * 11.0, turn);
}
fn paperBox(p: vec3f) -> vec2f {
  let paper = sdBox(p, vec3f(0.118 + 0.012 * cos(p.y * 7.0), 0.165, 0.118 + 0.012 * cos(p.y * 7.0)), 0.012);
  let post = sdBox(vec3f(abs(p.x) - 0.128, p.y + 0.01, abs(p.z) - 0.128), vec3f(0.009, 0.180, 0.009), 0.003);
  let rail = sdBox(vec3f(p.x, abs(p.y) - 0.166, p.z), vec3f(0.138, 0.010, 0.138), 0.003);
  let raft = sdBox(p + vec3f(0, 0.195, 0), vec3f(0.185, 0.020, 0.185), 0.006);
  let wood = min(post, min(rail, raft));
  let open = max(paper, -(sdBox(p - vec3f(0, 0.10, 0), vec3f(0.104, 0.16, 0.104), 0.01)));
  return select(vec2f(open, 0.0), vec2f(wood, 1.0), wood < open);
}
fn turned(p: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * p.x - s * p.z, p.y, s * p.x + c * p.z); }
fn traceLanterns(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  var best = far;
  for (var i = 0; i < LANTERNS + STRAYS; i++) {
    let at = lanternAt(i); let oc = ro - at.xyz; let b = dot(oc, rd);
    if (b > 0.0 || dot(oc, oc) - b * b > 0.115) { continue; }
    let o = turned(oc, at.w); let d = turned(rd, at.w);
    let span = slab(o + vec3f(0, 0.02, 0), reciprocal(d), vec3f(0.19, 0.20, 0.19));
    var t = max(span.x, near); let end = min(span.y, best);
    for (var n = 0; n < 24 && t < end; n++) {
      let h = paperBox(o + d * t).x;
      if (h < 0.0004 + 0.0002 * t) { best = t; thing = Thing(LANTERN, i, 0.0, 1.0); break; }
      t += h;
    }
  }
  return best;
}

fn traceStage(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  var t = traceTorii(ro, rd, near, far);
  if (t < far) { thing = Thing(GATE, 0, 0.0, 1.0); } else { t = far; }
  if (min(ro.y, ro.y + rd.y * 6.0) < 2.2) {
    t = tracePoles(ro, rd, near, t);
    t = traceReeds(ro, rd, near, t);
    if (nightly()) { t = traceLanterns(ro, rd, near, t); }
  }
  return select(FAR, t, t < far);
}

fn stageNormal(p: vec3f) -> vec3f {
  let lantern = thing.kind == LANTERN;
  if (thing.kind == POLE) {
    let foot = pole(thing.index); let axis = normalize(poleTop(thing.index, foot) - foot.xyz);
    let r = p - foot.xyz; let side = r - axis * dot(r, axis);
    return normalize(side + axis * 0.08 * smoothstep(foot.w - 0.02, foot.w + 0.03, r.y));
  }
  if (thing.kind == REED) { return normalize(vec3f(sin(p.x * 370.0) * 0.8, 0.25, 1.0)); }
  let at = select(vec4f(TORII, 0.0), lanternAt(thing.index), lantern);
  let q = turned(p - at.xyz, at.w);
  // One loop finds the slope, then the material, then the soft shade where beams meet. Compilers paste every call of a
  // function, so the carving is mentioned once.
  var n = vec3f(0.0);
  for (var i = 0; i < 7; i++) {
    var k = vec3f(f32(((i + 3) >> 1u) & 1), f32((i >> 1u) & 1), f32(i & 1)) * 2.0 - 1.0;
    let away = f32((i - 4) * (i - 4)) * 0.11;
    if (i == 4) { n = normalize(n); }
    let to = q + select(k * 0.003, n * away, i > 3);
    let s = select(torii(to), paperBox(to), lantern);
    if (i < 4) { n += k * s.x; } else if (i == 4) { thing.made = s.y; } else { thing.shade -= 0.36 * (1.0 - sat(s.x / away)); }
  }
  return turned(n, -at.w);
}

/** Where the lake touches wood: a dark wet band, then green, then the dry paint. */
fn wet(m: Material, y: f32, wander: f32) -> Material {
  var o = m;
  let line = y - 0.30 - wander * 0.35;
  let moss = smoothstep(0.42, 0.0, y + (wander - 0.5) * 0.5) ;
  o.albedo = mix(o.albedo, vec3f(0.030, 0.042, 0.012) * (0.5 + wander), moss * 0.85);
  let soaked = 1.0 - smoothstep(-0.06, 0.05, line);
  o.albedo *= 1.0 - 0.62 * soaked; o.rough = mix(o.rough, 0.22, soaked); o.coat = max(o.coat, soaked * 0.5);
  return o;
}
/** Call it after `stageNormal`, which finds out what p is made of. */
fn stageMaterial(p: vec3f, n: vec3f) -> Material {
  let kind = thing.kind;
  if (kind == LANTERN) {
    let at = lanternAt(thing.index); let q = turned(p - at.xyz, at.w);
    if (thing.made > 0.5) { return Material(vec3f(0.16, 0.085, 0.045), 0.7, 0.0, 0.0, 0.0, vec3f(0.22, 0.07, 0.015) * step(-0.18, q.y)); }
    let beat = 0.90 + 0.10 * sin(scene.clock.x * 7.3 + f32(thing.index) * 4.0) * sin(scene.clock.x * 3.1 + f32(thing.index));
    let r = q * vec3f(5.0, 5.5, 5.0) + vec3f(0, 0.55, 0);
    // One brushed circle on every side. The stroke swells, thins and does not quite close.
    let face = vec2f(select(q.z, q.x, abs(q.z) > abs(q.x)), q.y - 0.015) * 13.0;
    let sweep = atan2(face.y, face.x) / TAU + 0.5;
    let brush = 0.05 + 0.13 * sweep * (1.0 - sweep) * 4.0 * step(0.06, sweep);
    let ink = 0.30 + 0.70 * smoothstep(brush - 0.03, brush + 0.05, abs(length(face) - 0.80));
    return Material(vec3f(0.8, 0.62, 0.42), 0.9, 0.0, 0.0, 0.8, mix(vec3f(1.9, 0.52, 0.09), vec3f(8.5, 3.5, 0.95), exp(-dot(r, r))) * beat * ink);
  }
  let gate = kind == GATE;
  let q = select(p, p - TORII, gate);
  // The wood runs upwards everywhere, so two noises serve every surface.
  let grain = fbm3(q * select(vec3f(26.0, 2.0, 26.0), vec3f(14.0, 1.1, 14.0), gate), 4);
  let worn = fbm3(q * vec3f(3.0, 2.2, 3.0) + 4.0, 4) + 0.02;
  if (kind == REED) {
    let up = sat(q.y);
    return Material(mix(vec3f(0.030, 0.032, 0.012), mix(vec3f(0.10, 0.085, 0.030), vec3f(0.20, 0.13, 0.06), grain), up), 0.75, 0.0, 0.0, 0.6, vec3f(0.0));
  }
  var m = Material(mix(vec3f(0.030, 0.024, 0.022), vec3f(0.120, 0.095, 0.080), grain), 0.8, 0.0, 0.0, 0.0, vec3f(0.0));
  if (gate) {
    switch i32(thing.made) {
      case 0: {
        let paint = mix(vec3f(0.40, 0.036, 0.012), vec3f(0.66, 0.095, 0.030), grain);
        let bare = smoothstep(0.55, 0.64, worn + grain * 0.10 - 0.02 * q.y);
        m.albedo = mix(paint * (0.55 + 0.75 * worn), vec3f(0.15, 0.10, 0.08) * (0.5 + grain), bare * 0.85);
        m.rough = mix(0.48, 0.85, bare); m.coat = 0.12 * (1.0 - bare);
      }
      case 1: { m.albedo = mix(vec3f(0.012, 0.012, 0.014), vec3f(0.045, 0.050, 0.044), grain * worn * 1.6); m.rough = 0.55; m.coat = 0.15; }
      case 2: { m.albedo = vec3f(0.20, 0.12, 0.07) * (0.4 + grain); }
      case 3: { m.albedo = vec3f(0.42, 0.30, 0.14) * (0.72 + 0.28 * sin(q.x * 160.0 + q.y * 210.0 + q.z * 90.0)); m.rough = 0.9; }
      case 4: { m.albedo = vec3f(0.86, 0.84, 0.78); m.thin = 0.9; m.glow = scene.fog.rgb * scene.ambient.rgb * 0.35; }
      default: { m.albedo = vec3f(0.72, 0.48, 0.18); m.metal = 0.9; m.rough = 0.38 + 0.3 * grain; }
    }
  }
  if (q.y < 1.2) { m = wet(m, q.y * select(1.3, 1.0, gate), worn); }
  m.albedo *= thing.shade; m.coat *= thing.shade;
  return m;
}
