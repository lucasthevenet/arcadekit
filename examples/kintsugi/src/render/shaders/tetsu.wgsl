// TETSU: an iron tea kettle that became a temple guardian. The bake calls `tetsuCast` for every voxel. The glaze calls
// it again for every pixel, because the edges of gold, lacquer and lacing are finer than a brick can hold. Up close the
// normals come from it too, so a jump in the field shows as a line.

const RAKU = 0u;   // black glaze
const URUSHI = 1u; // red lacquer
const GILT = 2u;   // gold
const BRONZE = 3u;
const HEMP = 4u;   // the rope belt
const BONE = 5u;   // teeth and tusks
const SILK = 6u;   // red cords

struct Cast {
  d: f32,
  near: array<f32, 7>, // distance to the nearest body of each material
  glow: f32,
  weave: f32, // the threads of a rope or a cord, -1..1
}

/** Join a solid of one material. */
fn lay(c: ptr<function, Cast>, stuff: u32, d: f32) {
  (*c).d = min((*c).d, d);
  (*c).near[stuff] = min((*c).near[stuff], d);
}
/** Paint a region of the surface as it stands so far. */
fn inlay(c: ptr<function, Cast>, stuff: u32, region: f32) {
  (*c).near[stuff] = min((*c).near[stuff], (*c).d + max(region, -0.004));
}

/** Signed distance to an ellipse, accurate near the line. */
fn oval(p: vec2f, r: vec2f) -> f32 {
  let q = p + 1e-5;
  let a = length(q / r);
  return a * (a - 1.0) / length(q / (r * r));
}
/** A hoop of armour from `top` down to `low` that opens by `flare` on the way. */
fn lame(p: vec3f, r: vec2f, top: f32, low: f32, flare: f32, thick: f32) -> f32 {
  let t = sat((top - p.y) / (top - low));
  let q = vec2f(oval(p.xz, r + flare * t), p.y - (top + low) * 0.5);
  return sdBox2(q, vec2f(thick, (top - low) * 0.5), thick) * 0.94;
}
/** A round bar bent into an ellipse. */
fn hoop(p: vec3f, r: vec2f, thick: f32) -> f32 { return length(vec2f(oval(p.xz, r), p.y)) - thick; }
/** The angle that the strands of a rope follow around its hoop. */
fn strands(p: vec3f, r: vec2f, twists: f32) -> f32 {
  return 1.5 * atan2(p.y, oval(p.xz, r)) + twists * 0.5 * atan2(p.x / r.x, p.z / r.y);
}
/** Three strands twisted together into a hoop. */
fn ropeHoop(p: vec3f, r: vec2f, thick: f32, twists: f32) -> f32 {
  let lobe = abs(cos(strands(p, r, twists)));
  return (length(vec2f(oval(p.xz, r), p.y)) - thick * (0.78 + 0.26 * sqrt(lobe + 0.02))) * 0.86;
}
/** Repeat a coordinate, with 0 in the middle of every repetition. */
fn pleat(x: f32, pitch: f32) -> f32 { return x - pitch * round(x / pitch); }

/**
 * The lacing of one row of lamellae. `u` runs along the row, `v` down from its top edge, `high` is the row's height.
 * Two silk cords come out from under the row above and dive into each pair of plates. Too fine for a brick, so only the
 * glaze draws it, no thinner than a pixel.
 */
fn lacing(c: ptr<function, Cast>, u: f32, v: f32, high: f32, pitch: f32, px: f32) {
  let x = pleat(u, pitch);
  let side = abs(x) - pitch * 0.16;
  let cord = max(abs(side) - pitch * 0.11, abs(v - high * 0.28) - high * 0.32);
  inlay(c, SILK, cord);
  if (cord < 0.0) { (*c).weave = sin((v + abs(side) * 1.2) * 1500.0) * (1.0 - smoothstep(0.0008, 0.0025, px)); }
  let wide = max(0.0011, px * 0.6);
  let split = abs(pleat(u + pitch * 0.5, pitch));
  (*c).d += 0.005 * 0.0011 / wide * (1.0 - smoothstep(wide, wide * 2.2, split)) * step(high * 0.2, v);
  inlay(c, GILT, length(vec2f(x, v - high * 0.80)) - pitch * 0.085);
}

/** A hanging apron of overlapping laced rows. x runs along it, y is up and z points outwards. */
fn apron(c: ptr<function, Cast>, p: vec3f, wide: f32, px: f32) {
  let rows = 4.0; let high = 0.070;
  let last = clamp(floor(-(p.y + 0.004) / high), 0.0, rows - 1.0);
  for (var k = 0.0; k < 2.0; k += 1.0) {
    let row = last - k;
    if (row < 0.0) { continue; }
    let v = -(p.y + 0.004) - row * high;
    let half = wide * (0.80 + 0.075 * row);
    let bow = p.z + 1.5 * p.x * p.x - 0.013 * v / high;
    let plate = sdBox(vec3f(p.x, v - high * 0.54, bow), vec3f(half, high * 0.56, 0.0075), 0.006) * 0.93;
    if (row == rows - 1.0) {
      lay(c, URUSHI, plate);
      if (plate < (*c).d + 1e-5) { inlay(c, GILT, min(high * 1.10 - v, half - abs(p.x)) - 0.011); }
    } else {
      lay(c, RAKU, plate);
      if (plate < (*c).d + 1e-5) {
        if (px > 0.0) { lacing(c, p.x, v, high, 0.030, px); }
        inlay(c, GILT, abs(v - high * 1.03) - 0.0045);
      }
    }
  }
  lay(c, BRONZE, sdCapsule(p, vec3f(-wide * 0.8, -0.006, -0.012), vec3f(wide * 0.8, -0.006, -0.012), 0.011));
}

/** One finger that bends at `b` and ends in a claw. */
fn clawFinger(c: ptr<function, Cast>, p: vec3f, a: vec3f, b: vec3f, e: vec3f, r: f32) {
  lay(c, RAKU, min(sdLimb(p, a, b, r, r * 0.92), sdLimb(p, b + (e - b) * 0.12, e, r * 0.98, r * 0.80)));
  lay(c, GILT, sdLimb(p, e, e + (e - b) * 0.42 + vec3f(-0.010, 0.0, 0.0), r * 0.70, 0.0035));
  lay(c, BRONZE, sdSphere(p - b - vec3f(r * 0.35, 0.0, 0.0), r * 0.86));
}

fn tetsuPelvis(p: vec3f) -> Cast {
  var c = blankCast();
  let q = vec3f(abs(p.x), p.yz);
  let hip = sdEllipsoid(p - vec3f(0, -0.015, 0), vec3f(0.145, 0.10, 0.122));
  lay(&c, RAKU, carve(hip, sdSphere(q - vec3f(0.130, -0.065, 0.0), 0.088), 0.012));
  lay(&c, BRONZE, sdEllipsoid(p - vec3f(0, 0.07, 0), vec3f(0.11, 0.055, 0.09)));
  let belt = vec3f(p.x, p.y - 0.047 + 0.10 * p.z, p.z);
  lay(&c, HEMP, ropeHoop(belt, vec2f(0.158, 0.138), 0.037, 22.0));
  c.weave = sin(strands(belt, vec2f(0.158, 0.138), 22.0) * 14.0);
  let disc = (p - vec3f(0, 0.030, 0.176)).xzy;
  lay(&c, GILT, sdPuck(disc, 0.062, 0.014, 0.009));
  lay(&c, GILT, sdRing(disc - vec3f(0, 0.013, 0), 0.052, 0.0085));
  return c;
}

fn tetsuBelly(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, sdEllipsoid(p - vec3f(0, 0.05, 0), vec3f(0.128, 0.115, 0.104)));
  for (var i = 0; i < 4; i++) {
    let y = 0.140 - 0.047 * f32(i);
    let r = select(vec2f(0.140, 0.117), vec2f(0.148, 0.124), i == 1 || i == 2);
    lay(&c, RAKU, lame(p, r, y, y - 0.056, 0.012, 0.011));
    lay(&c, URUSHI, hoop(p - vec3f(0, y - 0.052, 0), r + 0.014, 0.0085));
  }
  return c;
}

/** Hobnails in staggered rows. Returns how far the surface rises. */
fn arare(u: f32, v: f32, pitch: vec2f, size: f32) -> f32 {
  let row = round(v);
  let x = u + 0.5 * abs(row % 2.0);
  let r = length((vec2f(x, v) - vec2f(round(x), row)) * pitch) / size;
  return sq(sat(1.0 - r * r));
}

fn tetsuChest(p: vec3f, px: f32) -> Cast {
  var c = blankCast();
  let q = vec3f(abs(p.x), p.yz);
  let turn = atan2(p.x / 0.235, p.z / 0.175);
  // The kettle, its shoulders, and the two slabs of muscle on the front of a guardian's cuirass.
  let barrel = sdEllipsoid(p - vec3f(0, 0.140, 0), vec3f(0.235, 0.200, 0.172));
  let yoke = sdEllipsoid(p - vec3f(0, 0.245, -0.015), vec3f(0.262, 0.078, 0.135));
  let muscle = sdEllipsoid(q - vec3f(0.098, 0.212, 0.088), vec3f(0.112, 0.074, 0.088));
  var body = smin(barrel, yoke, 0.05);
  let nubs = arare(turn / TAU * 34.0, (p.y - 0.098) / 0.036, vec2f(0.0375, 0.036), 0.0185);
  let band = smoothstep(0.076, 0.084, p.y) * (1.0 - smoothstep(0.220, 0.228, p.y));
  let bare = smoothstep(0.004, 0.022, muscle);
  body = (body - 0.0115 * nubs * band * bare) * mix(1.0, 0.85, band);
  // Carved strokes fan out over the muscle.
  let stroke = length(q.xy - vec2f(-0.03, 0.150));
  let slab = muscle + 0.004 * (1.0 - smoothstep(0.0, 0.007, abs(pleat(stroke, 0.046)))) * smoothstep(0.03, 0.07, q.x);
  lay(&c, RAKU, smin(body, slab, 0.014));
  lay(&c, GILT, max(length(vec2f(muscle + 0.001, barrel - 0.004)) - 0.0085, max(p.y - 0.205, -p.z)));
  // The boss where the two pipes meet.
  let boss = (p - vec3f(0, 0.150, 0.166)).xzy;
  lay(&c, GILT, sdPuck(boss, 0.050, 0.016, 0.012));
  lay(&c, URUSHI, sdEllipsoid(boss - vec3f(0, 0.006, 0), vec3f(0.034, 0.024, 0.034)));
  // Three laced rows hang from a rope under the ribs.
  for (var i = 0; i < 3; i++) {
    let f = f32(i); let top = 0.072 - 0.046 * f;
    let r = vec2f(0.228, 0.168) - vec2f(0.011, 0.010) * f;
    let row = lame(p, r, top, top - 0.054, 0.013, 0.0095);
    lay(&c, RAKU, row);
    if (row < c.d + 1e-5) {
      if (px > 0.0) { lacing(&c, turn * 0.21, top - p.y, 0.046, 0.030, px); }
      inlay(&c, GILT, abs(p.y - top + 0.049) - 0.0042);
    }
  }
  lay(&c, BRONZE, ropeHoop(p - vec3f(0, 0.076, 0), vec2f(0.232, 0.172), 0.0145, 44.0));
  // Collar and armholes.
  lay(&c, BRONZE, ropeHoop(p - vec3f(0, 0.312, -0.010), vec2f(0.112, 0.104), 0.021, 24.0));
  let hole = (q - vec3f(0.240, 0.232, -0.010)).yxz;
  lay(&c, GILT, sdRing(hole, 0.066, 0.013));
  // On the back is the lid of the kettle.
  let lid = vec3f(p.x, -(p.z + 0.150), p.y - 0.185);
  lay(&c, RAKU, sdEllipsoid(lid, vec3f(0.094, 0.036, 0.094)));
  lay(&c, BRONZE, sdRing(lid - vec3f(0, 0.004, 0), 0.094, 0.0115));
  lay(&c, GILT, sdRing(lid - vec3f(0, 0.034, 0), 0.026, 0.0075));
  lay(&c, GILT, sdSphere(lid - vec3f(0, 0.044, 0), 0.0165));
  return c;
}

fn tetsuNeck(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, sdCapsule(p, vec3f(0, -0.03, 0), vec3f(0, 0.09, 0), 0.058) - 0.005 * cos(p.y * 260.0));
  // Low at the chin, high at the nape.
  let q = vec3f(p.x, p.y + 0.38 * p.z + 0.010, p.z + 0.006);
  lay(&c, RAKU, lame(vec3f(q.x, -q.y, q.z), vec2f(0.106, 0.100), 0.045, -0.050, 0.028, 0.013));
  lay(&c, GILT, ropeHoop(q - vec3f(0, 0.050, 0), vec2f(0.133, 0.127), 0.0180, 16.0));
  return c;
}

/** The outline of the open mouth, seen from the front. */
fn snarl(x: f32, y: f32) -> f32 {
  return sdBox2(vec2f(x, y - biteLine(x)), vec2f(0.072, 0.027), 0.019);
}
/** Where the teeth meet: the corners hang, and the lip lifts over the fangs. */
fn biteLine(x: f32) -> f32 { return 0.008 - 4.6 * x * x + 0.012 * smoothstep(0.016, 0.046, x); }
/** A fold of flesh along a curve, thickest in the middle. */
fn fleshFold(p: vec3f, a: vec3f, b: vec3f, e: vec3f, thick: f32) -> f32 {
  let line = sdBezier(p, a, b, e);
  return line.x - thick * (1.0 - 0.55 * sq(2.0 * line.y - 1.0));
}

/** The mask of an oni, hollow at the back. */
fn tetsuHead(p: vec3f, px: f32) -> Cast {
  var c = blankCast();
  let q = vec3f(abs(p.x), p.yz);
  let mouth = snarl(q.x, q.y);
  let muzzle = sdEllipsoid(p - vec3f(0, 0.006, 0.075), vec3f(0.094, 0.066, 0.084));
  var face = sdEllipsoid(p - vec3f(0, 0.066, 0.026), vec3f(0.112, 0.118, 0.110));
  face = smin(face, muzzle, 0.024);
  face = smin(face, sdEllipsoid(p - vec3f(0, -0.050, 0.108), vec3f(0.040, 0.020, 0.036)), 0.014);
  // Eyes lie deep under brows like two hammers, pulled down to the nose.
  let tilt = vec3f(q.x - 0.051, q.y - 0.090, q.z - 0.138);
  let slant = vec3f(tilt.x * 0.91 + tilt.y * 0.41, tilt.y * 0.91 - tilt.x * 0.41, tilt.z);
  let socket = sdEllipsoid(slant, vec3f(0.037, 0.018, 0.040));
  face = carve(face, socket, 0.010);
  let ridge = sdBezier(q, vec3f(0.014, 0.108, 0.154), vec3f(0.062, 0.112, 0.168), vec3f(0.112, 0.176, 0.082));
  let brow = ridge.x - mix(0.0245, 0.0125, ridge.y * ridge.y) - 0.0035 * cos(ridge.y * 26.0);
  // Folds of flesh run from the nose around the cheeks and the snarl.
  face = smin(face, sdEllipsoid(q - vec3f(0.070, 0.062, 0.096), vec3f(0.030, 0.022, 0.034)), 0.010);
  let bag = fleshFold(q, vec3f(0.020, 0.080, 0.152), vec3f(0.052, 0.054, 0.156), vec3f(0.094, 0.088, 0.108), 0.0095);
  let sneer = fleshFold(q, vec3f(0.030, 0.056, 0.160), vec3f(0.092, 0.050, 0.150), vec3f(0.094, -0.024, 0.098), 0.0125);
  let jowl = fleshFold(q, vec3f(0.066, 0.050, 0.138), vec3f(0.116, 0.044, 0.110), vec3f(0.106, -0.030, 0.066), 0.0105);
  face = smin(smin(smin(face, bag, 0.006), sneer, 0.006), jowl, 0.006);
  // Whiskers of flame blow back over the jaw and the temples.
  let flame = min(
    min(
      fleshFold(q, vec3f(0.098, 0.062, 0.092), vec3f(0.128, 0.078, 0.056), vec3f(0.102, 0.146, 0.022), 0.0125),
      fleshFold(q, vec3f(0.100, 0.030, 0.082), vec3f(0.132, 0.036, 0.046), vec3f(0.112, 0.104, 0.004), 0.0125)
    ),
    min(
      fleshFold(q, vec3f(0.094, -0.004, 0.078), vec3f(0.126, -0.010, 0.042), vec3f(0.112, 0.058, 0.000), 0.0120),
      fleshFold(q, vec3f(0.078, -0.034, 0.082), vec3f(0.110, -0.050, 0.046), vec3f(0.104, 0.012, -0.002), 0.0115)
    )
  );
  face = smin(face, flame, 0.004);
  let bridge = sdLimb(p, vec3f(0, 0.108, 0.146), vec3f(0, 0.062, 0.178), 0.015, 0.0225);
  let wing = sdSphere(q - vec3f(0.027, 0.056, 0.164), 0.0185);
  let nose = smin(bridge - 0.0025 * cos(p.y * 420.0) * smoothstep(0.075, 0.090, p.y), wing, 0.008);
  face = carve(smin(face, nose, 0.007), sdSphere(q - vec3f(0.017, 0.044, 0.182), 0.0095), 0.005);
  face = smin(face, brow, 0.006);
  face += 0.007 * (1.0 - smoothstep(0.0, 0.007, abs(q.x - 0.015))) * smoothstep(0.112, 0.124, q.y);
  face = carve(face, max(mouth, 0.092 - q.z), 0.005);
  let edge = 0.012 - p.z;
  face = max(face, edge);
  lay(&c, URUSHI, max(face, -sdEllipsoid(p - vec3f(0, 0.06, 0.0), vec3f(0.090, 0.092, 0.070))));
  inlay(&c, GILT, p.z - 0.021);
  lay(&c, URUSHI, max(length(vec2f(mouth - 0.004, muzzle)) - 0.0092, 0.05 - q.z));
  inlay(&c, GILT, flame - 0.0015);
  // Eyebrows are strokes of gold that flare back from the frown.
  let hair = abs(pleat(ridge.y * 0.12 - 0.9 * (q.y - 0.10), 0.0125)) - 0.0030;
  let under = 0.0035 - dot(q - vec3f(0.062, 0.112, 0.168), vec3f(-0.45, 0.88, 0.1)) - 0.030 * sq(ridge.y - 0.5);
  inlay(&c, GILT, max(max(brow - 0.002, hair * 3.0), under));
  // Teeth stand in the gums, then come the tusks.
  lay(&c, RAKU, max(max(muzzle + 0.027, mouth), 0.075 - p.z));
  let gap = abs(abs(pleat(p.x, 0.0205)) - 0.01025);
  var teeth = max(abs(muzzle + 0.015) - 0.0105, mouth - 0.004);
  teeth += select(0.0045 * (1.0 - smoothstep(0.0, 0.006, gap)), 0.008 * (1.0 - smoothstep(0.0, 0.0030, gap)), px > 0.0);
  lay(&c, BONE, max(teeth, 0.0042 - abs(q.y - biteLine(q.x) + 0.002)));
  let tusk = sdBezier(q, vec3f(0.050, -0.022, 0.138), vec3f(0.082, 0.002, 0.172), vec3f(0.074, 0.084, 0.150));
  lay(&c, BONE, tusk.x - mix(0.0165, 0.0050, tusk.y));
  lay(&c, GILT, tusk.x - 0.0195 + 0.10 * max(abs(tusk.y - 0.16) - 0.035, 0.0));
  lay(&c, BONE, sdLimb(q, vec3f(0.030, 0.020, 0.150), vec3f(0.032, -0.020, 0.158), 0.0105, 0.0042));
  // Golden eyeballs with embers in them.
  let eye = sdSphere(q - vec3f(0.050, 0.090, 0.114), 0.0225);
  lay(&c, GILT, eye);
  c.glow = max(eye - 0.002, socket - 0.003);
  return c;
}

/** The kettle again: a ribbed dome with a rim and a knob, worn as a helmet with horns. */
fn tetsuCrest(p: vec3f, px: f32) -> Cast {
  var c = blankCast();
  let q = vec3f(abs(p.x), p.yz);
  let dome = p - vec3f(0, 0.150, -0.018);
  let around = atan2(dome.x, dome.z);
  let rib = pow(abs(cos(around * 7.0)), 4.0) * smoothstep(0.03, 0.08, length(dome.xz));
  let skull = sdEllipsoid(dome, vec3f(0.124, 0.116, 0.134)) - 0.0075 * rib;
  lay(&c, RAKU, max(skull, 0.090 - p.y));
  lay(&c, BRONZE, sdRing(p - vec3f(0, 0.262, -0.018), 0.036, 0.0110));
  lay(&c, GILT, sdEllipsoid(p - vec3f(0, 0.274, -0.018), vec3f(0.022, 0.018, 0.022)));
  let rim = vec3f(p.x, p.y - 0.152 - 0.10 * p.z, p.z + 0.018);
  lay(&c, GILT, hoop(rim, vec2f(0.130, 0.142), 0.0125));
  // Cheeks turned back, and the flaring neck plates.
  let ear = q - vec3f(0.146, 0.122, 0.030);
  let leaf = vec3f(ear.x * 0.80 - ear.z * 0.60, ear.y, ear.x * 0.60 + ear.z * 0.80);
  lay(&c, URUSHI, sdEllipsoid(leaf, vec3f(0.015, 0.052, 0.040)));
  lay(&c, GILT, length(vec2f(leaf.x, oval(leaf.yz, vec2f(0.052, 0.040)))) - 0.0090);
  for (var i = 0; i < 2; i++) {
    let f = f32(i); let top = 0.132 - 0.056 * f;
    let r = vec2f(0.126, 0.136) + 0.016 * f; let flare = 0.020 + 0.010 * f;
    let back = p + vec3f(0, 0, 0.018);
    let row = max(lame(back, r, top, top - 0.068, flare, 0.0115), p.z - 0.008);
    lay(&c, select(RAKU, URUSHI, i == 1), row);
    if (row < c.d + 1e-5 && px > 0.0 && i == 0) { lacing(&c, around * 0.14, top - p.y, 0.058, 0.032, px); }
    lay(&c, GILT, max(hoop(back - vec3f(0, top - 0.064, 0), r + flare, 0.0110), p.z - 0.010));
  }
  // Horns.
  let line = sdBezier(q, vec3f(0.086, 0.186, 0.040), vec3f(0.300, 0.155, 0.235), vec3f(0.200, 0.468, 0.020));
  let t = line.y;
  let horn = line.x - mix(0.046, 0.0115, pow(t, 0.85));
  lay(&c, RAKU, (horn - 0.0035 * cos(t * 80.0) * (1.0 - smoothstep(0.35, 0.60, t))) * 0.9);
  lay(&c, GILT, (horn - 0.0080 + 0.30 * max(abs(t - 0.17) - 0.035, 0.0)) * 0.9);
  lay(&c, GILT, (horn - 0.0070 + 0.30 * max(abs(t - 0.52) - 0.020, 0.0)) * 0.9);
  inlay(&c, GILT, (0.80 - t) * 0.3);
  // The crescent stands on the brow and leans forward a little.
  let m = vec3f(p.x, p.y, p.z - 0.120 - 0.12 * (p.y - 0.20));
  let moon = max(length(m.xy - vec2f(0, 0.274)) - 0.098, 0.088 - length(m.xy - vec2f(0, 0.318)));
  let blade = vec2f(moon, abs(m.z) - 0.0075);
  lay(&c, GILT, length(max(blade, vec2f(0.0))) + min(max(blade.x, blade.y), 0.0) - 0.0025);
  lay(&c, GILT, sdSphere(vec3f(abs(m.x), m.yz) - vec3f(0.087, 0.314, 0.0), 0.0130));
  lay(&c, URUSHI, sdEllipsoid(p - vec3f(0, 0.198, 0.128), vec3f(0.020, 0.020, 0.015)));
  return c;
}

/** Three tiers with swept-up corners, like the roofs of a pagoda. */
fn tetsuShoulder(p: vec3f, px: f32) -> Cast {
  var c = blankCast();
  let q = vec3f(p.x, p.y - 1.75 * p.z * p.z, p.z);
  let open = -(p.x + 0.040);
  lay(&c, RAKU, max(sdEllipsoid(q - vec3f(0.005, 0.050, 0), vec3f(0.112, 0.070, 0.140)), open) * 0.80);
  for (var i = 0; i < 3; i++) {
    let f = f32(i); let top = 0.064 - 0.060 * f; let high = 0.074;
    let t = sat((top - q.y) / high);
    let plan = vec2f(0.106, 0.134) + vec2f(0.020, 0.014) * f;
    let out = sdBox2(p.xz, plan + 0.024 * t, 0.070);
    let row = max(sdBox2(vec2f(out, q.y - top + high * 0.5), vec2f(0.0115, high * 0.5), 0.0115), open) * 0.80;
    lay(&c, select(RAKU, URUSHI, i == 2), row);
    if (row < c.d + 1e-5 && px > 0.0 && i < 2) {
      let run = select(p.z, sign(p.z) * (plan.y + plan.x - p.x), abs(p.z) > plan.y - 0.01);
      lacing(&c, run, top - q.y, 0.060, 0.034, px);
    }
    let bead = length(vec2f(sdBox2(p.xz, plan + 0.024, 0.070), q.y - top + high - 0.004)) - 0.0110;
    lay(&c, GILT, max(bead, open) * 0.80);
  }
  let boss = q - vec3f(0.034, 0.118, 0);
  lay(&c, BRONZE, sdEllipsoid(boss, vec3f(0.036, 0.018, 0.036)));
  lay(&c, GILT, sdSphere(boss - vec3f(0, 0.013, 0), 0.0145));
  return c;
}

fn tetsuUpperArm(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, min(sdSphere(p, 0.062), sdSphere(p - vec3f(0, -0.33, 0), 0.053)));
  var arm = sdLimb(p, vec3f(0, -0.05, 0), vec3f(0, -0.275, 0), 0.060, 0.050);
  arm = smin(arm, sdEllipsoid(p - vec3f(0.004, -0.150, 0.026), vec3f(0.060, 0.092, 0.062)), 0.020);
  arm = smin(arm, sdEllipsoid(p - vec3f(0.008, -0.160, -0.028), vec3f(0.058, 0.105, 0.054)), 0.012);
  lay(&c, RAKU, arm);
  lay(&c, BRONZE, ropeHoop(p - vec3f(0, -0.272, 0), vec2f(0.054, 0.056), 0.0150, 14.0));
  lay(&c, GILT, hoop(p - vec3f(0, -0.066, 0), vec2f(0.066, 0.068), 0.0095));
  return c;
}

fn tetsuForearm(p: vec3f) -> Cast {
  var c = blankCast();
  let turn = atan2(p.x, p.z);
  lay(&c, RAKU, sdLimb(p, vec3f(0, -0.02, 0), vec3f(0, -0.245, 0), 0.056, 0.074));
  for (var i = 0; i < 3; i++) {
    let f = f32(i); let top = -0.004 - 0.076 * f;
    let r = vec2f(0.070, 0.072) + 0.0165 * f;
    let row = lame(p, r, top, top - 0.092, 0.020, 0.0115);
    lay(&c, RAKU, row);
    lay(&c, GILT, hoop(p - vec3f(0, top - 0.087, 0), r + 0.020, 0.0088));
    // Studs on the outer side, one row on every plate.
    let away = pleat(turn - PI * 0.5, 0.52);
    if (abs(turn - PI * 0.5) < 2.5 * 0.52) {
      let s = r + 0.020 * 0.55 + 0.009;
      let at = vec3f(sin(turn - away) * s.x, top - 0.047, cos(turn - away) * s.y);
      lay(&c, BRONZE, sdSphere(p - at, 0.0160));
    }
  }
  // The cuff.
  lay(&c, URUSHI, lame(p, vec2f(0.102, 0.104), -0.234, -0.304, 0.010, 0.016));
  lay(&c, GILT, ropeHoop(p - vec3f(0, -0.304, 0), vec2f(0.110, 0.112), 0.0165, 16.0));
  // A cop over the point of the elbow.
  let cop = p - vec3f(0, -0.012, -0.054);
  lay(&c, URUSHI, sdEllipsoid(cop, vec3f(0.050, 0.056, 0.030)));
  lay(&c, GILT, length(vec2f(oval(cop.xy, vec2f(0.050, 0.056)), cop.z)) - 0.0075);
  return c;
}

const KNUCKLES = 0.0345;
fn tetsuFist(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, sdSphere(p - vec3f(0, -0.002, 0), 0.050));
  lay(&c, RAKU, sdBox(p - vec3f(0.002, -0.066, 0), vec3f(0.043, 0.048, 0.066), 0.022));
  // Four thick fingers side by side, folded around the hand.
  let i = clamp(round(p.z / KNUCKLES - 0.5) + 0.5, -1.5, 1.5);
  let short = 0.0035 * i * i;
  let f = vec3f(p.x, p.y - short, p.z - i * KNUCKLES);
  let front = sdLimb(f, vec3f(0.036, -0.112, 0), vec3f(-0.034, -0.124, 0), 0.0190, 0.0180);
  let under = sdLimb(f, vec3f(-0.043, -0.112, 0), vec3f(-0.045, -0.066, 0), 0.0180, 0.0165);
  lay(&c, RAKU, smax(min(front, under), abs(f.z) - KNUCKLES * 0.5 + 0.0006, 0.009));
  lay(&c, GILT, sdEllipsoid(f - vec3f(0.049, -0.117, 0), vec3f(0.0170, 0.0170, 0.0150)));
  let thumb = min(
    sdLimb(p, vec3f(-0.012, -0.040, 0.066), vec3f(-0.058, -0.078, 0.060), 0.0205, 0.0195),
    sdLimb(p, vec3f(-0.062, -0.082, 0.056), vec3f(-0.069, -0.096, 0.012), 0.0195, 0.0165)
  );
  lay(&c, RAKU, thumb);
  // A lacquered plate on the back of the hand.
  let plate = p - vec3f(0.044, -0.058, 0);
  lay(&c, URUSHI, sdBox(plate, vec3f(0.012, 0.038, 0.056), 0.011));
  lay(&c, GILT, length(vec2f(sdBox2(plate.yz, vec2f(0.038, 0.056), 0.016), plate.x - 0.004)) - 0.0065);
  return c;
}

fn tetsuPalm(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, sdSphere(p - vec3f(0, -0.002, 0), 0.050));
  lay(&c, RAKU, sdBox(p - vec3f(0, -0.070, 0), vec3f(0.027, 0.052, 0.064), 0.022));
  let i = clamp(round(p.z / 0.045 - 0.5) + 0.5, -1.5, 1.5);
  for (var k = -1.0; k < 2.0; k += 1.0) {
    let z = i + k;
    if (abs(z) > 1.6) { continue; }
    let long = 1.0 - 0.035 * z * z + 0.02 * z;
    clawFinger(&c, p, vec3f(0.004, -0.112, z * 0.034), vec3f(0.022, -0.112 - 0.066 * long, z * 0.049),
      vec3f(-0.020, -0.112 - 0.114 * long, z * 0.058), 0.0190);
  }
  clawFinger(&c, p, vec3f(-0.010, -0.048, 0.060), vec3f(-0.016, -0.090, 0.104), vec3f(-0.044, -0.132, 0.108), 0.0200);
  let plate = p - vec3f(0.027, -0.062, 0);
  lay(&c, URUSHI, sdBox(plate, vec3f(0.012, 0.040, 0.054), 0.011));
  lay(&c, GILT, length(vec2f(sdBox2(plate.yz, vec2f(0.040, 0.054), 0.016), plate.x - 0.004)) - 0.0062);
  return c;
}

fn tetsuThigh(p: vec3f) -> Cast {
  var c = blankCast();
  lay(&c, BRONZE, min(sdSphere(p, 0.074), sdSphere(p - vec3f(0, -0.43, 0), 0.058)));
  var leg = sdLimb(p, vec3f(0.004, -0.060, 0), vec3f(0, -0.350, 0), 0.094, 0.070);
  leg = smin(leg, sdEllipsoid(p - vec3f(0.032, -0.185, 0.034), vec3f(0.082, 0.150, 0.080)), 0.014);
  leg = smin(leg, sdEllipsoid(p - vec3f(-0.034, -0.225, 0.038), vec3f(0.066, 0.125, 0.072)), 0.008);
  leg = smin(leg, sdEllipsoid(p - vec3f(0.0, -0.195, -0.048), vec3f(0.084, 0.145, 0.072)), 0.012);
  lay(&c, RAKU, leg);
  lay(&c, BRONZE, ropeHoop(p - vec3f(0, -0.352, 0), vec2f(0.081, 0.083), 0.0185, 12.0));
  lay(&c, GILT, hoop(p - vec3f(0, -0.326, 0), vec2f(0.082, 0.086), 0.0085));
  return c;
}

fn tetsuShin(p: vec3f) -> Cast {
  var c = blankCast();
  let turn = atan2(p.x, p.z);
  var leg = sdLimb(p, vec3f(0, -0.050, -0.004), vec3f(0, -0.375, 0), 0.074, 0.056);
  leg = smin(leg, sdEllipsoid(p - vec3f(0, -0.150, -0.036), vec3f(0.070, 0.115, 0.064)), 0.020);
  lay(&c, RAKU, leg);
  // Splints stand around the front like the bars of a cage.
  let bar = pleat(turn, 0.46);
  let r = mix(0.087, 0.071, sat((-p.y - 0.09) / 0.28));
  if (abs(turn) < 1.62) {
    let splint = sdBox(vec3f(bar * r, p.y + 0.215, length(p.xz) - r), vec3f(0.0140, 0.145, 0.011), 0.008) * 0.94;
    lay(&c, RAKU, splint);
    inlay(&c, GILT, select(1.0, abs(abs(p.y + 0.215) - 0.125) - 0.007, splint < c.d + 1e-5));
  }
  lay(&c, SILK, ropeHoop(p - vec3f(0, -0.140, -0.010), vec2f(0.091, 0.098), 0.0120, 14.0));
  lay(&c, SILK, ropeHoop(p - vec3f(0, -0.290, -0.002), vec2f(0.082, 0.085), 0.0120, 12.0));
  lay(&c, RAKU, lame(p, vec2f(0.065, 0.068), -0.345, -0.405, 0.022, 0.011));
  lay(&c, GILT, hoop(p - vec3f(0, -0.402, 0), vec2f(0.087, 0.090), 0.0115));
  // The knee is a lacquered shield with a horned boss.
  let knee = p - vec3f(0, 0.004, 0.070);
  let shield = sdEllipsoid(knee, vec3f(0.077, 0.088, 0.036));
  lay(&c, URUSHI, shield);
  lay(&c, GILT, length(vec2f(oval(knee.xy, vec2f(0.077, 0.088)), knee.z)) - 0.0110);
  lay(&c, GILT, sdRing((knee - vec3f(0, 0, 0.030)).xzy, 0.024, 0.0065));
  lay(&c, GILT, sdLimb(knee, vec3f(0, 0, 0.026), vec3f(0, 0.008, 0.050), 0.0155, 0.007));
  return c;
}

fn tetsuFoot(p: vec3f) -> Cast {
  var c = blankCast();
  let sole = -p.y - 0.099;
  lay(&c, BRONZE, sdSphere(p, 0.047));
  let heel = sdEllipsoid(p - vec3f(0, -0.064, -0.034), vec3f(0.066, 0.060, 0.066));
  // Split toes, like a tabi boot.
  let inner = sdEllipsoid(p - vec3f(-0.041, -0.084, 0.176), vec3f(0.039, 0.037, 0.056));
  let outer = sdEllipsoid(p - vec3f(0.041, -0.086, 0.164), vec3f(0.044, 0.034, 0.058));
  lay(&c, RAKU, max(min(heel, min(inner, outer)), sole));
  // Three plates overlap over the instep.
  for (var i = 0; i < 3; i++) {
    let f = f32(i); let front = 0.056 + 0.042 * f;
    let size = vec3f(0.079 + 0.005 * f, 0.080 - 0.014 * f, 0.082);
    let plate = sdEllipsoid(p - vec3f(0, -0.086, 0.016 + 0.035 * f), size);
    lay(&c, RAKU, max(max(plate, p.z - front), sole));
    lay(&c, GILT, max(length(vec2f(plate + 0.002, p.z - front + 0.002)) - 0.0090, sole));
  }
  let print = oval(p.xz - vec2f(0, 0.064), vec2f(0.090, 0.158));
  lay(&c, URUSHI, max(max(print, abs(p.y + 0.089) - 0.0095), sole));
  lay(&c, GILT, max(sdLimb(p, vec3f(-0.041, -0.074, 0.212), vec3f(-0.042, -0.092, 0.236), 0.0175, 0.006), sole));
  lay(&c, GILT, max(sdLimb(p, vec3f(0.043, -0.077, 0.202), vec3f(0.045, -0.092, 0.225), 0.0175, 0.006), sole));
  lay(&c, GILT, hoop(p - vec3f(0, -0.030, -0.010), vec2f(0.058, 0.064), 0.0140));
  return c;
}

fn blankCast() -> Cast { return Cast(1.0, array<f32, 7>(1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0), 1.0, 0.0); }

fn enlarged(small: Cast, by: f32) -> Cast {
  var c = small;
  c.d *= by; c.glow *= by;
  for (var i = 0; i < 7; i++) { c.near[i] *= by; }
  return c;
}

/**
 * `px` is the size of a pixel in metres. It adds what only the glaze can show, and is 0 in the bake.
 *
 * The loops run once. A software GPU works out every case of a switch, but skips a loop that none of its pixels enters.
 */
fn tetsuCast(kind: u32, p: vec3f, px: f32) -> Cast {
  var c = blankCast();
  for (var on = kind == PELVIS; on; on = false) { c = tetsuPelvis(p); }
  for (var on = kind == BELLY; on; on = false) { c = tetsuBelly(p); }
  for (var on = kind == CHEST; on; on = false) { c = tetsuChest(p, px); }
  for (var on = kind == NECK; on; on = false) { c = tetsuNeck(p); }
  for (var on = kind == HEAD; on; on = false) { c = tetsuHead(p, px); }
  for (var on = kind == CREST; on; on = false) { c = tetsuCrest(p, px); }
  for (var on = kind == SHOULDER; on; on = false) { c = tetsuShoulder(p, px); }
  for (var on = kind == UPPER_ARM; on; on = false) { c = tetsuUpperArm(p); }
  for (var on = kind == FOREARM; on; on = false) { c = tetsuForearm(p); }
  for (var on = kind == FIST; on; on = false) { c = enlarged(tetsuFist(p / 1.16), 1.16); }
  for (var on = kind == PALM; on; on = false) { c = enlarged(tetsuPalm(p / 1.12), 1.12); }
  for (var on = kind == THIGH; on; on = false) { c = tetsuThigh(p); }
  for (var on = kind == SHIN; on; on = false) { c = tetsuShin(p); }
  for (var on = kind == FOOT; on; on = false) { c = tetsuFoot(p); }
  for (var on = kind == SKIRT_FRONT; on; on = false) { apron(&c, p, 0.125, px); }
  // The side aprons lean out from under the belt, to clear the thighs.
  for (var on = kind == SKIRT_SIDE; on; on = false) {
    apron(&c, vec3f(p.z, p.y, p.x + 0.095 * exp(min(p.y, 0.0) * 13.0) - 0.095), 0.112, px);
    c = enlarged(c, 0.8);
  }
  return c;
}

/** Only the distance is baked. The glaze works out the regions by itself. */
fn tetsu(kind: u32, p: vec3f) -> Sculpt { return clay(tetsuCast(kind, p, 0.0).d); }
