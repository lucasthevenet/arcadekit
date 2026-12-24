#include "tetsu.wgsl"
// TETSU's glazes: black raku, red lacquer worn through to the black under it, bronze, hemp, and gold drawn sparingly.

/** Metres per traced pixel at the piece of this kind that is nearest to the eye. A painter is not told where it is. */
fn tetsuPixel(kind: u32) -> f32 {
  // Where the first piece of each kind is in a fighter of 24. Paired pieces follow each other.
  var first = array<u32, 16>(0u, 1u, 2u, 3u, 4u, 5u, 6u, 8u, 10u, 12u, 12u, 14u, 16u, 18u, 20u, 22u);
  var best = 1e4;
  for (var i = 0u; i < 4u; i++) {
    let part = scene.parts[first[kind] + (i & 1u) + 24u * (i >> 1u)];
    if (part.look.w != 1.0 || u32(part.state.y) != kind) { continue; }
    best = min(best, distance(scene.camera.eye.xyz, vec3f(part.was0.w, part.was1.w, part.was2.w)));
  }
  return clamp(select(best, 4.5, best > 1e3) * scene.camera.eye.w * 2.0 * scene.size.w, 0.0003, 0.02);
}

/** A line of gold powder. Thinner than a pixel, it fades instead of breaking up. */
fn goldLine(d: f32, wide: f32, px: f32) -> f32 {
  let w = max(wide, px * 0.55);
  return (1.0 - smoothstep(w - px * 0.35, w + px * 0.35, abs(d))) * wide / w;
}
/** Distance to a curl of cloud or water around the origin, in units of its radius. */
fn coilLine(p: vec2f) -> f32 {
  let r = length(p); let a = atan2(p.y, p.x) / TAU;
  let coil = 0.31;
  let ring = clamp(round(r / coil - a - 0.2), 0.0, 3.0);
  return max(abs(r - (ring + a + 0.2) * coil), r - 1.0);
}
/** Overlapping scales of a dragon: distance to the edge of a scale, in units of its width. */
fn dragonScales(p: vec2f) -> f32 {
  let row = floor(p.y * 2.0); let v = p.y - row * 0.5;
  let x = fract(p.x + 0.5 * abs(row % 2.0)) - 0.5;
  return abs(length(vec2f(x, v)) - 0.5);
}
/** A running border of breaking waves. x runs along it, y from 0 to 1 across it. */
fn breakers(p: vec2f) -> f32 {
  let x = fract(p.x) - 0.5;
  let wave = coilLine(vec2f(x + 0.05, p.y - 0.52) / 0.40) * 0.40;
  return min(wave, abs(p.y - 0.10 - 0.05 * cos(p.x * TAU)));
}

/** Lines cut into the larger pieces of gold and filled with soot. */
fn engraving(kind: u32, p: vec3f, px: f32) -> f32 {
  if (kind == PELVIS && p.z > 0.17) {
    // Three commas chase each other around the clasp.
    let q = p.xy - vec2f(0, 0.030); let r = length(q);
    let arm = abs(pleat(atan2(q.y, q.x) - r * 46.0, TAU / 3.0)) * r - 0.0125 * sqrt(sat(1.0 - r / 0.043));
    return 1.0 - smoothstep(-px * 0.5, px * 0.5 + 0.0003, max(arm, 0.004 - r));
  }
  if (kind == CREST && p.z > 0.09 && p.y > 0.17) {
    let r = length(p.xy - vec2f(0, 0.274));
    let mark = dragonScales(vec2f(atan2(p.x, 0.274 - p.y) * 0.090, r) / 0.015) * 0.015;
    let field = step(r, 0.0890) * smoothstep(0.070, 0.080, r);
    return max(goldLine(r - 0.0905, 0.0008, px), goldLine(mark, 0.0006, px) * field);
  }
  return 0.0;
}

/** Where gold is drawn on the black and the red. */
fn makie(kind: u32, p: vec3f, stuff: u32, px: f32) -> f32 {
  let turn = atan2(p.x, p.z);
  if (stuff == RAKU) {
    switch kind {
      case THIGH: {
        let q = vec2f(turn * 0.095, p.y);
        var d = coilLine((q - vec2f(0.105, -0.165)) / 0.040) * 0.040;
        d = min(d, coilLine((vec2f(-q.x, q.y) + vec2f(0.040, 0.225)) / 0.030) * 0.030);
        d = min(d, coilLine((q - vec2f(0.150, -0.245)) / 0.027) * 0.027);
        d = min(d, max(abs(q.y + 0.270 + 0.010 * cos(q.x * 40.0)), abs(q.x - 0.09) - 0.085));
        d = min(d, max(abs(q.y + 0.282 + 0.008 * cos(q.x * 40.0 + 0.6)), abs(q.x - 0.10) - 0.060));
        return goldLine(d, 0.0011, px);
      }
      case FOREARM: {
        let fade = smoothstep(-0.06, -0.20, p.y);
        return goldLine(dragonScales(vec2f(turn * 0.095, p.y) / 0.034) * 0.034, 0.0008, px) * fade * 0.8;
      }
      case SHOULDER: {
        let q = p.xz;
        var d = coilLine((q - vec2f(0.052, 0.076)) / 0.030) * 0.030;
        d = min(d, coilLine((vec2f(q.x, -q.y) - vec2f(0.052, 0.076)) / 0.030) * 0.030);
        return goldLine(d, 0.0011, px) * step(0.05, p.y);
      }
      case CHEST: {
        // The lid on the back holds a whirlpool.
        if (p.z > -0.14) { return 0.0; }
        let q = p.xy - vec2f(0, 0.185); let r = length(q);
        let spin = pleat(atan2(q.y, q.x) + r * 26.0, TAU / 9.0) * r;
        return goldLine(max(abs(spin), max(r - 0.080, 0.038 - r)), 0.0010, px);
      }
      default: { return 0.0; }
    }
  }
  switch kind {
    case SKIRT_FRONT: { return goldLine(breakers(vec2f(p.x / 0.036, (p.y + 0.278) / 0.036)) * 0.036, 0.0009, px); }
    case SKIRT_SIDE: { return goldLine(breakers(vec2f(p.z / 0.036, (p.y + 0.278) / 0.036)) * 0.036, 0.0009, px); }
    case SHOULDER: {
      let run = select(p.z, sign(p.z) * (0.308 - p.x), abs(p.z) > 0.152);
      return goldLine(breakers(vec2f(run / 0.050, (p.y - 1.75 * p.z * p.z + 0.122) / 0.054)) * 0.050, 0.0011, px);
    }
    case FOREARM: { return goldLine(breakers(vec2f(turn / TAU * 18.0, (p.y + 0.284) / 0.034)) * 0.034, 0.0009, px); }
    default: { return 0.0; }
  }
}

/** The loop runs once: a software GPU skips it when none of its pixels show TETSU. */
fn tetsuSkin(s: Spot) -> Material {
  var m = INERT;
  for (var on = true; on; on = false) { m = tetsuGlaze(s); }
  return m;
}
fn tetsuGlaze(s: Spot) -> Material {
  let px = tetsuPixel(s.kind);
  var c = tetsuCast(s.kind, s.p, px);
  let p = s.p + f32(s.kind) * 0.37;
  let far = smoothstep(0.0012, 0.005, px);
  let cloud = noise3(p * 11.0) * 0.68 + noise3(p * 29.0) * 0.32;
  let grain = mix(noise3(p * 150.0), 0.5, far);
  // The brick is softer than the sculpture: where the two part is a groove or a ridge.
  let groove = smoothstep(0.0004, 0.0040, c.d);
  let ridge = smoothstep(0.0003, 0.0026, -c.d);

  var first = 0u; var second = 9.0;
  for (var i = 1u; i < 7u; i++) { if (c.near[i] < c.near[first]) { first = i; } }
  for (var i = 0u; i < 7u; i++) { if (i != first) { second = min(second, c.near[i]); } }
  let gap = second - c.near[first];
  let seam = 1.0 - smoothstep(0.0, 0.0035, gap);

  var m = Material(vec3f(0.0), 0.0, 0.0, 0.0, 0.0, vec3f(0.0));
  var sum = 0.0;
  // From afar the drawings would tint the red and the black, so they fade before they blur.
  let gold = (0.7 + 0.3 * grain) * (1.0 - 0.85 * smoothstep(0.0020, 0.0055, px));
  let soft = max(px * 0.30, 0.00025);
  for (var i = 0u; i < 7u; i++) {
    let w = exp((c.near[first] - c.near[i]) / soft);
    if (w < 0.02) { continue; }
    var k = Material(vec3f(0.0), 0.4, 0.0, 0.0, 0.0, vec3f(0.0));
    switch i {
      case RAKU: {
        // Glossy pools beside matte skin, with an oily bloom along the shore between them.
        let depth = cloud + (grain - 0.5) * 0.12 + groove * 0.18 - ridge * 0.12;
        let pool = smoothstep(0.34, 0.50, depth);
        let shore = exp(-sq((depth - 0.44) / 0.05));
        k.albedo = mix(vec3f(0.046, 0.031, 0.024), vec3f(0.009, 0.009, 0.011), pool);
        k.albedo = mix(k.albedo, vec3f(0.050, 0.085, 0.150), shore * 0.40);
        k.albedo = mix(k.albedo, vec3f(0.15, 0.065, 0.030), ridge * 0.55);
        k.metal = 0.10 + 0.30 * shore;
        k.rough = mix(0.56, 0.24, pool);
        k.coat = mix(0.30, 1.0, pool);
        let pit = smoothstep(0.82, 0.90, mix(noise3(p * 410.0), 0.4, smoothstep(0.0006, 0.0014, px)));
        k.albedo *= 1.0 - 0.7 * pit; k.coat *= 1.0 - 0.8 * pit;
        // Crackle, only where the camera is close enough to see it.
        for (var on = px < 0.0016; on; on = false) {
          let wall = shards(p * 42.0 + 0.30 * sin(p.yzx * 95.0)).x / 42.0;
          let near = 1.0 - smoothstep(0.0009, 0.0016, px);
          let line = (1.0 - smoothstep(0.00015, 0.00055, wall)) * near * (0.25 + 0.75 * pool);
          k.albedo += vec3f(0.055, 0.032, 0.018) * line; k.coat *= 1.0 - 0.5 * line;
        }
      }
      case URUSHI: {
        // Rubbed through to the black undercoat along its edges.
        let edge = 1.0 - smoothstep(0.001, 0.011, gap);
        let worn = smoothstep(0.66, 0.74, ridge * 0.25 + edge * 0.30 + cloud * 0.50 + grain * 0.28);
        k.albedo = mix(vec3f(0.36, 0.008, 0.006), vec3f(0.56, 0.030, 0.013), cloud);
        k.albedo = mix(k.albedo, vec3f(0.012, 0.009, 0.009), worn * 0.92);
        k.rough = 0.30 + 0.2 * worn; k.coat = 1.0 - 0.3 * worn;
      }
      case GILT: {
        let rubbed = smoothstep(0.62, 0.80, grain * 0.5 + cloud * 0.5);
        k.albedo = mix(vec3f(1.0, 0.64, 0.23), vec3f(1.0, 0.78, 0.40), cloud) * mix(1.0, 0.80, rubbed);
        k.metal = 1.0; k.rough = 0.20 + 0.12 * grain + 0.10 * rubbed;
        let cut = engraving(s.kind, s.p, px);
        k.albedo *= 1.0 - 0.88 * cut; k.rough = mix(k.rough, 0.6, cut);
      }
      case BRONZE: {
        let patina = smoothstep(0.48, 0.74, cloud * 0.75 + grain * 0.18 + groove * 0.25 + seam * 0.12);
        k.albedo = mix(vec3f(0.44, 0.25, 0.115), vec3f(0.075, 0.15, 0.115), patina * 0.75);
        k.metal = 1.0 - 0.65 * patina; k.rough = 0.34 + 0.35 * patina;
      }
      case HEMP: {
        k.albedo = vec3f(0.56, 0.43, 0.26) * (0.72 + 0.35 * cloud + 0.16 * mix(c.weave, 0.0, far));
        k.rough = 0.9;
      }
      case BONE: {
        k.albedo = mix(vec3f(0.80, 0.70, 0.50), vec3f(0.42, 0.26, 0.13), smoothstep(0.45, 0.8, cloud));
        k.rough = 0.36; k.coat = 0.6;
      }
      default: {
        k.albedo = vec3f(0.50, 0.024, 0.016) * (0.85 + 0.30 * c.weave); k.rough = 0.75; k.thin = 0.3;
      }
    }
    if (i == RAKU || i == URUSHI) { k = goldLeaf(k, makie(s.kind, s.p, i, px) * gold); }
    m.albedo += k.albedo * w; m.rough += k.rough * w; m.metal += k.metal * w;
    m.coat += k.coat * w; m.thin += k.thin * w; sum += w;
  }
  m.albedo /= sum; m.rough /= sum; m.metal /= sum; m.coat /= sum; m.thin /= sum;
  // Soot settles where pieces meet.
  let soot = max(groove, seam * 0.75 * (1.0 - smoothstep(0.002, 0.006, px)));
  m.albedo *= 1.0 - 0.80 * soot; m.rough = mix(m.rough, 0.7, soot * 0.6); m.coat *= 1.0 - 0.7 * soot;

  if (s.kind == HEAD) {
    // A slit of dark in a burning iris. The sockets catch the light of it.
    let q = vec3f(abs(s.p.x), s.p.yz) - vec3f(0.049, 0.088, 0.114);
    let r = length(q.xy);
    let iris = (1.0 - smoothstep(0.0120, 0.0140, r)) * (1.0 - smoothstep(-0.0005, 0.0010, c.glow));
    let slit = 1.0 - smoothstep(0.0018, 0.0032, abs(q.x) + 0.12 * abs(q.y));
    let ember = mix(vec3f(16.0, 6.5, 1.5), vec3f(9.0, 1.9, 0.15), smoothstep(0.004, 0.012, r));
    m.glow = iris * ember * (1.0 - 0.99 * slit * (1.0 - far));
    m.glow += vec3f(0.7, 0.16, 0.018) * exp(-max(c.glow, 0.0) * 190.0) * (1.0 - iris);
    // The furnace shows behind the teeth.
    if (first == RAKU && s.p.z > 0.075) { m.glow += vec3f(1.7, 0.36, 0.04) * (0.4 + cloud); }
  }
  return m;
}
