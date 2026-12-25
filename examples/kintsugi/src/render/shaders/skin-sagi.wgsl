// SAGI is thin white porcelain, painted in cobalt under a clear glaze: waves on the arms and shins, a heron over reeds
// on the thighs, plumage along the chest. Everything is drawn from the point in the piece, in metres, so it follows the
// form.
#include "sagi-form.wgsl"

const LACQUER = vec3f(0.010, 0.009, 0.012);
const VERMILION = vec3f(0.60, 0.030, 0.018);

/** Metres one traced pixel covers at a piece, which decides how much of the brushwork can still be seen. */
fn sagiTexel(kind: u32) -> f32 {
  let place = array<u32, 16>(0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 12, 14, 16, 18, 20, 22)[kind];
  var near = 40.0;
  for (var who = 0u; who < 2u; who++) {
    let part = scene.parts[who * 24u + place];
    if (part.look.w > 0.5) { continue; }
    let centre = -(part.inv0.xyz * part.inv0.w + part.inv1.xyz * part.inv1.w + part.inv2.xyz * part.inv2.w);
    near = min(near, distance(centre, scene.camera.eye.xyz));
  }
  return max(near * scene.camera.eye.w * 2.0 * scene.size.w, 0.00012);
}

/** How much of a pixel a line of half width w covers. It pales instead of flickering once it is thinner than that. */
fn sagiHair(d: f32, w: f32, px: f32) -> f32 {
  let e = max(px, 0.00025);
  return (clamp(d + e * 0.5, -w, w) - clamp(d - e * 0.5, -w, w)) / e;
}
/** A loaded brush: d is the distance to the edge of the stroke. Pigment pools along the edge and bleeds a little. */
fn sagiStroke(d: f32, px: f32) -> f32 {
  let inside = sat(0.5 - d / max(px, 0.0004));
  let pool = 0.66 + 0.55 * exp(min(d, 0.0) / 0.0009) * sat(1.4 - px / 0.0015);
  return inside * pool + (1.0 - inside) * 0.20 * exp(-max(d, 0.0) / 0.0008);
}
/** Cobalt under the glaze swallows red first, so a thin wash is sky blue and a full brush nearly black. */
fn sagiCobalt(white: vec3f, load: f32) -> vec3f { return white * exp(-load * vec3f(3.9, 2.55, 0.92)); }

/** Waves like fish scales. q is in scales; rows overlap downwards. */
fn sagiWaves(q: vec2f, px: f32) -> f32 {
  var row = ceil((q.y - 1.0) * 2.0);
  var at = vec2f(0.0); var r = 1.0;
  for (var i = 0; i < 4; i++) {
    let shift = abs(row) % 2.0;
    at = vec2f(2.0 * round((q.x - shift) * 0.5) + shift, row * 0.5);
    r = distance(q, at);
    if (r < 1.0) { break; }
    row += 1.0;
  }
  let press = 0.55 + 0.75 * hash21(at * vec2f(1.7, 3.1) + 5.0);
  var ink = sagiHair(r - 0.93, 0.075, px) * 1.15 + sagiHair(r - 0.68, 0.050, px)
    + sagiHair(r - 0.44, 0.042, px) * 0.85 + sagiHair(r - 0.20, 0.045, px) * 0.7;
  ink += 0.22 * smoothstep(0.62, 0.95, r);
  return mix(ink * press, 0.46, smoothstep(0.22, 0.55, px));
}

/** Rows of feathers that point down to v = 0. The result is the load of the brush. */
fn sagiPlumage(u: f32, v: f32, wide: f32, high: f32, px: f32) -> f32 {
  var row = floor(v / high);
  var s = abs(fract(u / wide + 0.5 * (abs(row) % 2.0)) - 0.5) * 2.0;
  var d = v - high * (row + sagiPetal(s));
  if (d < 0.0) {
    row -= 1.0;
    s = abs(fract(u / wide + 0.5 * (abs(row) % 2.0)) - 0.5) * 2.0;
    d = v - high * (row + sagiPetal(s));
  }
  let fade = sat(1.05 - v / (high * 3.4));
  let quill = sagiHair(s * wide * 0.5, 0.00028, px) * smoothstep(0.0, 0.004, d);
  let barbs = sagiHair(abs(fract((d + s * wide * 0.7) / 0.0021) - 0.5) * 0.0021, 0.00022, px) * 0.35 *
    sat(1.5 - px / 0.0007);
  let wash = 0.55 * exp(-d / 0.0045) + barbs * exp(-d / 0.007);
  return (sagiStroke(abs(d - 0.0002) - 0.00045, px) * 1.1 + wash + quill * 0.7) * fade;
}

/** Blades of reed that rise from y = 0 and lean with the wind. */
fn sagiReeds(q: vec2f, tall: f32, px: f32) -> f32 {
  var ink = 0.0;
  for (var i = 0; i < 6; i++) {
    let f = f32(i);
    let h = tall * (0.52 + 0.48 * hash11(f * 7.3 + 1.0));
    let t = q.y / h;
    if (t < 0.0 || t > 1.0) { continue; }
    let lean = (hash11(f * 3.7 + 2.0) - 0.35) * 0.34 * h;
    let x = (f - 2.5) * 0.0105 + lean * t * t;
    let w = 0.0019 * (1.0 - t) * (0.6 + 1.6 * t) + 0.0002;
    let slope = 2.0 * lean * t / h;
    ink = max(ink, sagiStroke((abs(q.x - x) - w) / sqrt(1.0 + slope * slope), px) * (0.55 + 0.65 * hash11(f + 9.0)));
  }
  return ink;
}

fn sagiTaper(p: vec2f, a: vec2f, b: vec2f, ra: f32, rb: f32) -> f32 {
  let ba = b - a; let t = sat(dot(p - a, ba) / dot(ba, ba));
  return length(p - a - ba * t) - mix(ra, rb, t);
}
struct SagiBird { d: f32, ink: f32 }
/** A wing opened like a fan from its root: angles in radians, radii at the leading and the trailing edge. */
fn sagiWing(q: vec2f, from0: f32, to1: f32, long: f32, short: f32, count: f32, px: f32) -> SagiBird {
  let r = length(q); let a = atan2(q.y, q.x);
  let t = (a - from0) / (to1 - from0);
  let f = clamp(t, 0.0, 0.999) * count; let s = abs(fract(f) - 0.5) * 2.0;
  let reach = mix(long, short, pow(sat(t), 0.7));
  let tip = reach * (1.0 - 0.10 * s * s);
  let side = max(-t, t - 1.0) * abs(to1 - from0) * r;
  let d = max(r - tip, side);
  let split = (1.0 - s) * 0.5 / count * abs(to1 - from0) * r;
  let covert = r - reach * (0.50 - 0.05 * s * s);
  var ink = sagiHair(split, 0.010, px) * smoothstep(-0.02, 0.05, covert) * 0.8 + sagiHair(covert, 0.012, px)
    + 0.55 * (1.0 - smoothstep(0.0, 0.30, reach - r));
  return SagiBird(d, ink * step(d, 0.0) + sagiHair(d, 0.014, px));
}
/** A heron climbing to the right. The unit is about the length of its body. */
fn sagiHeron(q: vec2f, px: f32) -> SagiBird {
  let far = sagiWing(q - vec2f(0.20, 0.10), 0.95, 1.85, 1.02, 0.66, 5.0, px);
  let near = sagiWing(q - vec2f(0.06, 0.06), 1.75, 2.95, 1.18, 0.58, 7.0, px);
  var body = sagiTaper(q, vec2f(-0.42, -0.22), vec2f(0.24, 0.05), 0.030, 0.135);
  body = min(body, sagiTaper(q, vec2f(0.28, 0.06), vec2f(0.50, 0.02), 0.10, 0.060));
  body = min(body, sagiTaper(q, vec2f(0.50, 0.02), vec2f(0.58, 0.19), 0.058, 0.045));
  body = min(body, sagiTaper(q, vec2f(0.58, 0.20), vec2f(0.70, 0.23), 0.058, 0.040));
  let bill = sagiTaper(q, vec2f(0.72, 0.23), vec2f(1.02, 0.20), 0.026, 0.006);
  let legs = min(sagiTaper(q, vec2f(-0.40, -0.23), vec2f(-1.05, -0.46), 0.022, 0.012),
    sagiTaper(q, vec2f(-0.38, -0.25), vec2f(-0.98, -0.54), 0.022, 0.012));
  let crest = sagiTaper(q, vec2f(0.60, 0.24), vec2f(0.34, 0.30), 0.022, 0.004);
  var ink = 0.0;
  if (body < 0.0) { ink = sagiHair(body, 0.014, px) + 0.30 * (1.0 - smoothstep(-0.12, 0.05, q.y - 0.3 * q.x)); }
  else if (near.d < 0.0) { ink = near.ink; }
  else { ink = max(select(0.0, far.ink, far.d < 0.02), sagiHair(body, 0.012, px)); }
  let dark = min(min(bill, legs), min(crest, length(q - vec2f(0.615, 0.215)) - 0.013));
  ink = max(ink, sat(0.5 - dark / max(px, 0.01)) * 1.5);
  return SagiBird(min(min(body, near.d), min(far.d, min(bill, legs))), ink);
}

/** A cloud of round lobes with a trailing streamer. */
fn sagiCloud(q: vec2f, px: f32) -> f32 {
  var d = length(q) - 0.0105;
  d = min(d, length(q - vec2f(0.0135, -0.0030)) - 0.0082);
  d = min(d, length(q - vec2f(-0.0130, -0.0040)) - 0.0074);
  d = min(d, length(q - vec2f(0.0245, -0.0070)) - 0.0050);
  d = max(d, -q.y - 0.0085);
  let tail = sagiTaper(q, vec2f(-0.010, -0.0085), vec2f(-0.047, -0.0105), 0.0009, 0.0002);
  let tail2 = sagiTaper(q, vec2f(0.010, -0.0125), vec2f(0.044, -0.0115), 0.0008, 0.0002);
  let curl = abs(length(q - vec2f(0.001, 0.0)) - 0.0056) - 0.0003 + 0.004 * step(q.y, -0.001) * step(q.x, 0.0);
  let line = max(sagiStroke(abs(d) - 0.0006, px), sagiStroke(min(tail, tail2), px));
  return line + select(0.0, 0.34 * (1.0 - smoothstep(-0.010, 0.004, q.y)), d < 0.0) +
    select(0.0, sagiStroke(curl, px) * 0.7, d < 0.0);
}

/** A running key pattern. q.y runs over the band from 0 to 1. */
fn sagiKey(q: vec2f, px: f32) -> f32 {
  if (q.y < 0.0 || q.y > 1.0) { return 0.0; }
  let rows = array<u32, 7>(0, 127, 1, 61, 33, 63, 0);
  let g = vec2f(q.x * 5.0, 0.5 + q.y * 5.0 + 0.5) - 0.5;
  let soft = clamp(px * 5.0, 0.12, 0.5);
  let i = floor(g); let f = smoothstep(vec2f(0.5 - soft), vec2f(0.5 + soft), g - i);
  let x0 = u32(i.x + 7000.0) % 7u; let x1 = (x0 + 1u) % 7u;
  let lo = rows[u32(clamp(i.y, 0.0, 6.0))]; let hi = rows[u32(clamp(i.y + 1.0, 0.0, 6.0))];
  let a = mix(f32((lo >> x0) & 1u), f32((lo >> x1) & 1u), f.x);
  let b = mix(f32((hi >> x0) & 1u), f32((hi >> x1) & 1u), f.x);
  return mix(mix(a, b, f.y), 0.5, smoothstep(0.10, 0.28, px));
}

/**
 * What is painted on one piece. A kind only says where its motifs lie and `sagiPaint` draws them once at the end, which
 * keeps the shader small. A motif with no size is left out.
 */
struct SagiPaint {
  rim: f32,      // distance to the edge of a shell, for its gold piping
  lines: vec4f,  // distances to four cobalt lines, and half their widths
  widths: vec4f,
  waves: vec4f,  // across, up, the size of a scale, how high they climb
  reeds: vec3f,  // across, up, height
  heron: vec3f,  // across, up, length of the body
  cloud: vec2f,
  load: f32,     // cobalt washed on by hand
  gold: f32,
  red: f32,      // enamel over the glaze
  dark: f32,     // iron black
  glow: vec3f,
}
fn sagiBlank() -> SagiPaint {
  return SagiPaint(1.0, vec4f(1.0), vec4f(0.0), vec4f(0.0), vec3f(0.0), vec3f(0.0), vec2f(1.0), 0.0, 0.0, 0.0, 0.0,
    vec3f(0.0));
}

fn sagiFace(p: vec3f, px: f32) -> SagiPaint {
  var a = sagiBlank();
  a.rim = maskRim(p);
  // Unrolled around the face, so the outer corners do not stretch.
  let u = atan2(abs(p.x), p.z + 0.020) * 0.096; let v = p.y;
  if (a.rim > 0.0) { return a; }
  let t = (u - 0.0125) / 0.0400; let k = sat(t);
  let middle = mix(0.0985, 0.1165, k) + 0.0018 * sin(k * PI);
  let arch = sin(PI * pow(k, 0.80));
  let above = v - middle - 0.0057 * arch; let below = middle - 0.0024 * arch - v;
  let ends = max(-t, t - 1.0) * 0.040;
  let eye = max(max(above, below), ends);
  let slit = sat(0.5 - (eye + 0.0006) / max(px, 0.0004));
  let iris = 1.0 - smoothstep(0.0030, 0.0065, abs(u - 0.0315));
  let pupil = 1.0 - smoothstep(0.0009, 0.0015, length(vec2f((u - 0.0315) * 1.5, (v - middle - 0.001) * 0.6)));
  a.glow = slit * mix(vec3f(3.4, 0.62, 0.05), vec3f(8.5, 2.8, 0.42), iris) *
    (1.0 - 0.8 * pupil * sat(1.5 - px / 0.001));
  // The lids: a heavy brushed line above that sweeps out past the corner, a hairline below.
  let sweep = max(t - 1.0, 0.0);
  let lid = v - (middle + 0.0057 * arch + 0.0300 * sweep * (1.0 + sweep));
  let lidW = 0.0013 * smoothstep(-0.12, 0.35, t) * (1.0 - smoothstep(0.9, 1.62, t)) + 0.0002;
  let upper = max(abs(lid - lidW * 0.6) - lidW, max(-t - 0.05, t - 1.62) * 0.04);
  a.dark = max(sat(0.5 - upper / max(px, 0.0003)), sagiHair(eye - 0.0002, 0.0005, px) * 0.9);
  // Red follows the lid outwards, as on a stage.
  let blush = smoothstep(0.35, 1.0, t) * (1.0 - smoothstep(1.0, 1.95, t)) *
    (1.0 - smoothstep(0.0015, 0.0095, abs(lid - 0.0045 * smoothstep(0.4, 1.2, t) + 0.001)));
  a.red = blush * 0.85 * step(0.0, max(above, max(below, ends)));
  // Two whisker strokes on each cheek, a line for the mouth, a dab on the nose.
  let c = vec2f(u, v);
  let w1 = sagiTaper(c, vec2f(0.030, 0.0760), vec2f(0.0560, 0.0880), 0.0014, 0.0002);
  let w2 = sagiTaper(c, vec2f(0.029, 0.0670), vec2f(0.0530, 0.0735), 0.0012, 0.0002);
  let smile = abs(v - 0.0405 - 0.010 * smoothstep(0.004, 0.034, u) - 5.0 * u * u)
    - 0.00065 * (1.0 - smoothstep(0.012, 0.034, u));
  a.red = max(a.red, sat(0.5 - min(w1, w2) / max(px, 0.0003)));
  if (u < 0.032 && p.z > 0.04) {
    let lip = (1.0 - smoothstep(0.0, 0.0035, abs(v - 0.0400 - 5.0 * u * u))) * (1.0 - smoothstep(0.006, 0.016, u));
    a.dark = max(a.dark, sat(0.5 - smile / max(px, 0.0003)));
    a.red = max(a.red, 0.55 * lip);
  }
  a.dark = max(a.dark, 1.0 - smoothstep(0.0036, 0.0054, length(vec3f(p.x * 0.8, p.y - 0.0595, (p.z - 0.1215) * 0.7))));
  // A flame between the brows, edged in gold, and the high smudged eyebrows of a noh mask.
  let f = vec2f(abs(p.x), v - 0.143);
  let petal = max(f.x - 0.0042 * sin(PI * sat((f.y + 0.015) / 0.034)) * (1.0 - 0.45 * sat(f.y / 0.02)),
    abs(f.y - 0.002) - 0.0165);
  let sideOff = vec2f(f.x * 0.82 - (f.y + 0.012) * 0.57, (f.y + 0.012) * 0.82 + f.x * 0.57);
  let side = max(abs(sideOff.x - 0.0012) - 0.0026 * sin(PI * sat(sideOff.y / 0.017)), abs(sideOff.y - 0.0085) - 0.0085);
  let flame = min(petal, side);
  a.red = max(a.red, sat(0.5 - flame / max(px, 0.0003)));
  a.gold = max(a.gold, sagiHair(flame - 0.0011, 0.00042, px));
  let smudge = vec2f(u - 0.030, v - 0.1590 - 0.25 * (u - 0.030));
  a.dark = max(a.dark, 0.85 * exp(-sq(length(smudge * vec2f(0.40, 1.15)) / 0.0044)));
  a.gold = max(a.gold, sagiHair(sagiTaper(c, vec2f(0.0295, 0.0715), vec2f(0.0585, 0.0815), 0.0, 0.0), 0.00035, px) *
    step(0.03, u));
  return a;
}

fn sagiThighs(p: vec3f, px: f32) -> SagiPaint {
  var a = sagiBlank();
  let q = windowAt(p);
  a.rim = windowRim(p);
  if (a.rim > 0.0) {
    a.lines = vec4f(p.y + 0.372, p.y + 0.368, a.rim - 0.0042, 1.0); a.widths = vec4f(0.0009, 0.0004, 0.0004, 0.0);
    return a;
  }
  // Night falls down the window as a wash. Moon, mist and heron are left white.
  let moon = length(q - vec2f(0.013, 0.066)) - 0.0200;
  let mist = noise2(vec2f(q.x * 22.0, q.y * 95.0));
  let dusk = smoothstep(-0.080, 0.085, q.y) * (0.72 + 0.35 * mist) * (1.0 - smoothstep(-0.0060, -0.0030, a.rim));
  a.load = 1.05 * dusk * smoothstep(-0.0006, 0.0008, moon) + 0.10 * smoothstep(0.0, 0.03, -moon);
  a.heron = vec3f(q - vec2f(0.0, 0.008), 0.0400);
  a.reeds = vec3f(q + vec2f(0.004, 0.122), 0.092);
  a.lines.x = a.rim + 0.0052; a.widths.x = 0.00045;
  return a;
}
/** Waves climb from a pointed hem inside a double line. */
fn sagiSurf(start: SagiPaint, u: f32, v: f32, scale: f32, tall: f32) -> SagiPaint {
  var a = start;
  a.waves = vec4f(u, v, scale, tall);
  a.lines = vec4f(a.rim + 0.0060, a.rim + 0.0078, 1.0, 1.0); a.widths = vec4f(0.0007, 0.0003, 0.0, 0.0);
  return a;
}

fn sagiMotifs(s: Spot, px: f32) -> SagiPaint {
  let p = s.p;
  var a = sagiBlank();
  switch s.kind {
    case PELVIS: { a.gold = sagiHair(abs(p.y - 0.030) - 0.0225, 0.0011, px) * s.accent; }
    case BELLY: {
      var v = 1.0;
      for (var i = 0; i < 3; i++) { let h = p.y - lameLow(p, f32(i)); if (h > -0.0004) { v = h; } }
      a.rim = -v;
      a.lines = vec4f(v - 0.0062, v - 0.0212, 1.0, 1.0); a.widths = vec4f(0.0006, 0.0004, 0.0, 0.0);
      a.load = sagiKey(vec2f(atan2(p.x, p.z) * 6.0, (v - 0.0082) / 0.0110), px / 0.0110) * 0.95;
    }
    case CHEST: {
      a.rim = yokeRim(p);
      if (a.rim < 0.0) {
        a.load = sagiPlumage(p.x * 1.12, -a.rim - 0.0034, 0.0165, 0.0140, px);
        if (p.z < -0.02) {
          a.heron = vec3f(p.xy - vec2f(-0.004, 0.176), 0.0460);
          a.cloud = select(vec2f(-p.x - 0.075, p.y - 0.212), vec2f(p.x - 0.082, p.y - 0.176), p.x > 0.0);
        }
      } else {
        let hem = p.y + 0.008 + 0.016 * exp(-p.x * p.x / 0.0018) * smoothstep(-0.02, 0.04, p.z);
        a.lines = vec4f(hem - 0.0060, hem - 0.0092, a.rim - 0.0050, 1.0); a.widths = vec4f(0.0009, 0.0004, 0.0004, 0.0);
      }
    }
    case NECK: {
      if (length(p.xz) > 0.038) { a.rim = collarRim(p); a.lines.x = a.rim + 0.0062; a.widths.x = 0.0006; }
    }
    case CREST: {
      if (s.accent > 0.5) {
        // The plumes are dipped in gold.
        a.gold = 1.0 - smoothstep(0.0, 0.006, p.z + 0.262 - 0.075 * smoothstep(0.012, 0.026, abs(p.x)));
      } else if (p.z > -0.08) {
        let e = earInto(p); let cup = earCup(e); let front = step(0.0, e.z);
        a.red = (1.0 - smoothstep(0.0006, 0.0022, abs(cup))) * (1.0 - smoothstep(0.020, 0.100, e.y)) * front * 0.9;
        a.gold = sagiHair(cup - 0.0030, 0.0005, px) * front;
        a.load = 1.3 * smoothstep(0.070, 0.104, e.y);
      }
    }
    case SHOULDER: {
      var tier = vec2f(1.0);
      for (var i = 0u; i < 3u; i++) {
        let cut = petalTiers[i];
        tier = lotusRim(p - vec3f(0.006, 0, 0), cut.x, cut.y, cut.z);
        if (tier.x < 0.0004) { break; }
      }
      let d = -tier.x; let across = tier.y * 0.026;
      a.rim = tier.x;
      let barbs = sagiHair(abs(fract((d + across * 0.9) / 0.0026) - 0.5) * 0.0026, 0.00030, px) *
        sat(1.6 - px / 0.0009);
      a.load = 0.80 * exp(-max(d - 0.003, 0.0) / 0.0080) * (0.75 + 0.6 * barbs) +
        sagiHair(across, 0.0005, px) * (1.0 - smoothstep(0.010, 0.034, d)) * 0.9;
    }
    case UPPER_ARM: {
      a.cloud = vec2f(atan2(p.x, p.z) * 0.038 - 0.052, p.y + 0.135);
      a.lines = vec4f(p.y + 0.222, p.y + 0.2185, 1.0, 1.0); a.widths = vec4f(0.0010, 0.0004, 0.0, 0.0);
    }
    case FOREARM: {
      a.rim = bracerRim(p);
      if (a.rim < 0.0) { return sagiSurf(a, atan2(p.x, -p.z) * 0.037, p.y + 0.198, 0.0088, 0.115); }
      a.lines = vec4f(p.y + 0.222, p.y + 0.219, 1.0, 1.0); a.widths = vec4f(0.0008, 0.0004, 0.0, 0.0);
    }
    case PALM: {
      let i = u32(clamp(round((0.0268 - p.z) / 0.0182), 0.0, 3.0));
      let long = array<f32, 4>(0.077, 0.086, 0.081, 0.064)[i];
      let y = p.y + 0.079 + array<f32, 4>(0.0, 0.003, 0.001, -0.005)[i];
      a.dark = sagiHair(min(min(abs(y), abs(y + long * 0.42)), abs(y + long * 0.74)), 0.00035, px) * 0.75 *
        step(p.y, -0.07);
    }
    case FIST: {
      let seams = vec2f(p.y + 0.0745 - 0.25 * (p.x - 0.01), p.x + 0.0245);
      a.dark = 0.75 * max(sagiHair(seams.x, 0.00035, px) * step(-0.004, p.x),
        sagiHair(seams.y, 0.00035, px) * step(p.y, -0.066));
    }
    case SHIN: {
      a.rim = greaveRim(p);
      let around = atan2(p.x, p.z + 0.006);
      if (a.rim < 0.0) { return sagiSurf(a, around * 0.040, p.y + 0.346, 0.0105, 0.165); }
      // Reeds stand behind the calf, where a heron would.
      if (abs(around) > 0.8) { a.reeds = vec3f((abs(around) - 2.35) * 0.036, p.y + 0.366, 0.190); }
      a.lines = vec4f(p.y + 0.3665, a.rim - 0.0042, 1.0, 1.0); a.widths = vec4f(0.0010, 0.0004, 0.0, 0.0);
    }
    case FOOT: {
      a.lines = vec4f(p.y + 0.0685, p.y + 0.0655, 1.0, 1.0); a.widths = vec4f(0.0009, 0.0004, 0.0, 0.0);
      // Three small clasps close the sock on the outside.
      let clasp = length(vec2f(p.z + 0.016, (fract((p.y + 0.052) / 0.012) - 0.5) * 0.012)) - 0.0026;
      a.gold = sat(0.5 - clasp / max(px, 0.0004)) * step(0.0, p.x) * step(abs(p.y + 0.034), 0.018);
    }
    case SKIRT_FRONT, SKIRT_SIDE: {
      let front = s.kind == SKIRT_FRONT;
      let u = sagiPlate(select(p.zyx, p, front), select(0.046, 0.050, front), select(-0.14, -0.16, front));
      let mid = select(SIDE_MID, FRONT_MID, front); let side = select(SIDE_WING, FRONT_WING, front);
      let lacquer = s.accent > 0.5;
      a.rim = select(plumeRim(u.mid.xy, mid.x, mid.y), plumeRim(u.wing.xy, side.x, side.y), lacquer);
      a.gold = step(0.0, a.rim);
      if (!lacquer) { return sagiSurf(a, u.mid.x, u.mid.y + mid.y, 0.0125, 0.150); }
      if (a.rim < -0.004) { a.reeds = vec3f(u.wing.x * 0.9, u.wing.y + side.y - 0.006, side.y * 0.75); }
    }
    default: {}
  }
  return a;
}

/**
 * Draw the motifs. Only `load`, `gold`, `red`, `dark` and `glow` matter in the result. The loops run once at most: a
 * software GPU works out both sides of an `if`, but it skips a loop that no pixel enters.
 */
fn sagiPaint(s: Spot, px: f32) -> SagiPaint {
  var a = sagiBlank();
  let face = s.kind == HEAD; let thigh = s.kind == THIGH;
  for (var on = face; on; on = false) { a = sagiFace(s.p, px); }
  for (var on = thigh; on; on = false) { a = sagiThighs(s.p, px); }
  for (var on = !face && !thigh; on; on = false) { a = sagiMotifs(s, px); }
  for (var on = a.heron.z > 0.0; on; on = false) {
    let bird = sagiHeron(a.heron.xy / a.heron.z, px / a.heron.z);
    a.load = max(mix(a.load, 0.0, sat(0.5 - bird.d * a.heron.z / max(px, 0.0004))), bird.ink);
  }
  for (var on = a.waves.z > 0.0; on; on = false) {
    let v = a.waves.y + 0.012 * noise2(vec2f(a.waves.x * 60.0, 3.0));
    a.load = sagiWaves(a.waves.xy / a.waves.z, px / a.waves.z) * (1.0 - smoothstep(a.waves.w * 0.35, a.waves.w, v)) *
      (1.0 - smoothstep(-0.0088, -0.0078, a.rim));
  }
  for (var on = a.cloud.x < 0.06 && abs(a.cloud.y) < 0.03; on; on = false) {
    a.load = max(a.load, sagiCloud(a.cloud, px));
  }
  for (var on = a.reeds.z > 0.0; on; on = false) {
    let blades = sagiReeds(a.reeds.xy, a.reeds.z, px);
    if (s.accent > 0.5) { a.gold = max(a.gold, sat(blades) * 0.8); } else { a.load = max(a.load, blades); }
  }
  let e = max(px, 0.00025);
  a.load += dot((clamp(a.lines + e * 0.5, -a.widths, a.widths) - clamp(a.lines - e * 0.5, -a.widths, a.widths)) / e,
    vec4f(1.0));
  a.gold = max(a.gold, sagiHair(a.rim + 0.0010, 0.0021, px));
  return a;
}

fn sagiSkin(s: Spot) -> Material {
  let px = sagiTexel(s.kind);
  // Milk-white clay with a breath of warmth. The glaze is thickest in the hollows, where it turns to pale celadon.
  let mottle = 0.5 + 0.5 * sin(s.p.x * 37.0 + 2.2 * sin(s.p.y * 29.0) + s.p.z * 31.0);
  var clayWhite = mix(vec3f(0.86, 0.845, 0.80), vec3f(0.835, 0.85, 0.845), mottle);
  clayWhite *= mix(vec3f(1.0), vec3f(0.60, 0.74, 0.79), smoothstep(0.0002, 0.0055, s.inkDistance));
  clayWhite *= mix(vec3f(1.0), vec3f(1.0, 0.94, 0.86), smoothstep(0.0008, 0.0070, -s.inkDistance));
  var m = Material(clayWhite, 0.30, 0.0, 1.0, 0.85, vec3f(0.0));

  if (s.accent > 0.5) {
    // Black lacquer with a dusting of gold.
    let cell = s.p / 0.0016; let id = floor(cell);
    let h = hash33(id);
    let fleck = step(0.90, h.x) * (1.0 - smoothstep(0.16, 0.34, distance(fract(cell), 0.3 + 0.4 * h))) *
      sat(1.6 - px / 0.0006);
    m = Material(LACQUER * (0.8 + 0.5 * mottle), 0.22, 0.0, 1.0, 0.0, vec3f(0.0));
    m = goldLeaf(m, fleck * 0.6);
    if (s.kind == HEAD || (s.kind == CREST && s.p.z > -0.075)) {
      let comb = sin(atan2(s.p.x, s.p.y - 0.10) * 95.0 + 3.0 * mottle);
      m.albedo *= 1.0 + 0.9 * comb * sat(1.5 - px / 0.0008);
      m.rough = 0.30;
    }
  } else if (s.glow > 0.5) {
    // Braided silk.
    let around = select(atan2(s.p.x, s.p.z) * 0.10, s.p.y, s.kind == PELVIS && s.p.y < 0.012);
    let ply = 0.5 + 0.5 * sin((around + (s.p.y + s.p.x * 0.4) * 0.8) * 1500.0);
    m = Material(VERMILION * mix(1.0, 0.55 + 0.75 * ply, sat(1.4 - px / 0.0012)), 0.62, 0.0, 0.0, 0.3, vec3f(0.0));
  }
  let a = sagiPaint(s, px);
  let bare = (1.0 - s.accent) * (1.0 - s.glow) * (1.0 - s.gold);
  // Heaped and piled: the pigment settles unevenly and burns dark where it is thickest.
  let press = 0.70 + 0.62 * noise3(s.p * vec3f(120.0, 75.0, 120.0) + 4.0);
  m.albedo = sagiCobalt(m.albedo, min(a.load, 1.7) * press * bare);
  m.albedo = mix(m.albedo, VERMILION * 0.85, sat(a.red) * bare);
  m.albedo = mix(m.albedo, vec3f(0.014, 0.012, 0.018), sat(a.dark) * bare);
  m = goldLeaf(m, sat(a.gold) * (1.0 - s.glow));
  m.glow = a.glow * bare;
  return m;
}
