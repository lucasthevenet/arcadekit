// SAGI, the heron: a slender figure of thin fired shells over dark lacquer joints.
#include "sagi-form.wgsl"

/** A union of the four materials. `ink` is filled in at the end. */
fn sagiFired(porcelain: f32, lacquer: f32, gold: f32, silk: f32) -> Sculpt {
  let a = min(porcelain, lacquer); let b = min(gold, silk);
  return Sculpt(min(a, b), gold - min(a, silk), lacquer - min(porcelain, b), 0.0, silk - min(a, gold));
}
fn sdRing2(p: vec3f, r: vec2f, thick: f32) -> f32 {
  // An elliptic hoop around y.
  let k = length(p.xz / r); let g = length(p.xz / (r * r));
  return length(vec2f(k * (k - 1.0) / max(g, 1e-4), p.y)) - thick;
}
/** Limbs open like the lip of a vase where the next joint sits. */
fn sagiLip(y: f32, end: f32) -> f32 { return exp(-sq((y - end) / 0.020)); }
/** A round bar along y whose radii change with height: `r` at this height, `slope` the steepest change. */
fn sdTurned(p: vec3f, r: vec2f, slope: f32) -> f32 {
  let k = length(p.xz / r); let g = length(p.xz / (r * r));
  return select(k * (k - 1.0) / g, -min(r.x, r.y), g < 1e-4) / sqrt(1.0 + slope * slope);
}
fn sagiPelvis(p: vec3f) -> Sculpt {
  let q = sagiFlip(p);
  var hip = smin(sdEllipsoid(p - vec3f(0, 0.0, -0.006), vec3f(0.118, 0.092, 0.086)),
    sdEllipsoid(q - vec3f(0.046, -0.022, -0.046), vec3f(0.056, 0.056, 0.046)), 0.035);
  hip = smin(hip, sdLimb(p, vec3f(0, -0.02, 0.0), vec3f(0, -0.082, -0.004), 0.05, 0.024), 0.03);
  hip = carve(hip, sdCapsule(q, vec3f(0.088, -0.022, 0.0), vec3f(0.175, -0.11, 0.0), 0.063), 0.010);
  hip = smax(hip, p.y - 0.052, 0.01);
  let sash = p - vec3f(0, 0.030, 0.0);
  let round = vec2f(0.122, 0.096);
  let k = length(sash.xz / round); let g = length(sash.xz / (round * round));
  let wall = k * (k - 1.0) / max(g, 1e-4);
  let obi = smax(wall, abs(sash.y) - 0.026, 0.012);
  let cords = min(sdRing2(sash - vec3f(0, 0.008, 0), round + 0.002, 0.0065),
    sdRing2(sash + vec3f(0, 0.008, 0), round + 0.002, 0.0065));
  // A flat knot of four loops, a little to one side.
  let c = p - vec3f(0.040, 0.030, 0.098);
  let t = vec3f(c.x * 0.93 + c.z * 0.37, c.y, c.z * 0.93 - c.x * 0.37);
  let turnd = vec2f(t.x + t.y, t.y - t.x) * 0.7071;
  let loops = length(vec2f(length(vec2f(abs(turnd.x), abs(turnd.y)) - 0.0135) - 0.0105, t.z)) - 0.0056;
  let tails = min(sdBezier(t, vec3f(-0.004, -0.01, 0.0), vec3f(-0.012, -0.045, 0.012), vec3f(-0.010, -0.085, 0.004)).x,
    sdBezier(t, vec3f(0.004, -0.01, 0.0), vec3f(0.016, -0.04, 0.012), vec3f(0.013, -0.070, 0.004)).x) - 0.0055;
  let bead = sdEllipsoid(t - vec3f(0, 0, 0.006), vec3f(0.010, 0.010, 0.008));
  // Behind, a bow holds the long cords that swing free.
  let b = q - vec3f(0.031, 0.040 + 0.10 * q.x, -0.112 - 0.10 * q.x);
  let bow = length(vec2f(length(b.xy * vec2f(0.62, 1.0)) - 0.0125, b.z)) - 0.0058;
  let knot = sdEllipsoid(p - vec3f(0, 0.033, -0.114), vec3f(0.0125, 0.0135, 0.0120));
  return sagiFired(hip, obi, bead, min(min(cords, min(loops, tails)), min(bow * 0.9, knot)));
}

fn sagiBelly(p: vec3f) -> Sculpt {
  // Three lames overlap like tiles on a lacquered core, so the waist can bend.
  let core = sdEllipsoid(p - vec3f(0, 0.085, 0), vec3f(0.059, 0.092, 0.047));
  let h = p.y - 0.050;
  // Narrow below the ribs, opening again to meet the sash.
  let waist = vec2f(0.0690, 0.0560) + vec2f(1.6, 1.3) * h * h + vec2f(3.4, 3.0) * sq(max(-h, 0.0));
  var lames = 1.0;
  for (var i = 0; i < 3; i++) {
    let low = lameLow(p, f32(i));
    let u = (p.y - low) / 0.060;
    let wall = sdTurned(p, waist + 0.0085 * sq(sat(1.0 - u)), 0.45);
    lames = min(lames, smax(smax(wall, low - p.y, 0.005), p.y - low - 0.066, 0.006));
  }
  return sagiFired(lames, core, 1.0, 1.0);
}

fn sagiChest(p: vec3f) -> Sculpt {
  let q = sagiFlip(p);
  var rib = sdEllipsoid(p - vec3f(0, 0.128, -0.006), vec3f(0.113, 0.170, 0.083));
  rib = smin(rib, sdCapsule(q, vec3f(0, 0.196, -0.014), vec3f(0.116, 0.202, -0.012), 0.041), 0.06);
  rib = smin(rib, sdLimb(q, vec3f(0.018, 0.242, -0.022), vec3f(0.110, 0.226, -0.016), 0.020, 0.018), 0.03);
  rib = smin(rib, sdEllipsoid(q - vec3f(0.050, 0.160, 0.044), vec3f(0.058, 0.044, 0.038)), 0.050);
  let blade = q - vec3f(0.064, 0.158, -0.070);
  rib = smin(rib, sdEllipsoid(vec3f(blade.x * 0.95 + blade.y * 0.3, blade.y * 0.95 - blade.x * 0.3, blade.z),
    vec3f(0.036, 0.062, 0.022)), 0.028);
  rib = smin(rib, sdBezier(q, vec3f(0.014, 0.222, 0.067), vec3f(0.064, 0.224, 0.064), vec3f(0.130, 0.238, 0.012)).x
    - 0.0075, 0.012);
  rib = carve(rib, sdCapsule(q, vec3f(0.040, 0.249, 0.052), vec3f(0.095, 0.256, 0.022), 0.009), 0.026);
  rib = carve(rib, sdSphere(p - vec3f(0, 0.236, 0.082), 0.016), 0.018);
  rib = carve(rib, sdCapsule(p, vec3f(0, 0.02, -0.104), vec3f(0, 0.20, -0.106), 0.012), 0.035);
  // The lower rim flares over the waist and dips to a point in front.
  let hem = p.y + 0.008 + 0.016 * exp(-p.x * p.x / 0.0018) * smoothstep(-0.02, 0.04, p.z);
  let flared = vec2f(0.074, 0.060) + 0.014 * (1.0 - smoothstep(0.0, 0.05, hem));
  rib = smin(rib, sdTurned(vec3f(p.x, 0.0, p.z), flared, 0.4) + 0.4 * max(hem - 0.03, 0.0), 0.012);
  // The yoke lies over the ribs like folded wings.
  let yoke = smax(rib - 0.0085, yokeRim(p), 0.005);
  var shell = min(smax(rib, -hem, 0.008), yoke);
  shell = carve(shell, sdLimb(p, vec3f(0, -0.05, 0), vec3f(0, 0.03, 0), 0.066, 0.030), 0.006);
  shell = carve(shell, sdSphere(q - vec3f(0.182, 0.203, -0.005), 0.052), 0.010);
  shell = carve(shell, sdSphere(p - vec3f(0, 0.268, -0.010), 0.046), 0.008);
  let lining = sdEllipsoid(p - vec3f(0, 0.11, -0.008), vec3f(0.066, 0.115, 0.052));
  return sagiFired(shell, lining, 1.0, 1.0);
}

fn sagiNeck(p: vec3f) -> Sculpt {
  let r = 0.0290 + 2.6 * sq(p.y - 0.040);
  let column = smax(sdTurned(p, vec2f(r, r), 0.2), abs(p.y - 0.036) - 0.036, 0.006);
  let ball = min(sdSphere(p + vec3f(0, 0.002, 0), 0.0340), sdSphere(p - vec3f(0, 0.084, 0), 0.0305));
  let cord = min(sdRing(p - vec3f(0, 0.030, 0), 0.0320, 0.0046), sdRing(p - vec3f(0, 0.039, 0), 0.0316, 0.0046));
  let drop = sdEllipsoid(p - vec3f(0, 0.026, 0.039), vec3f(0.0070, 0.0095, 0.0060));
  // A standing collar, open at the throat.
  let lean = collarRim(p);
  let flare = length(p.xz + vec2f(0, 0.004)) - 0.0440 - 3.0 * sq(max(p.y + 0.005, 0.0));
  let collar = smax(smax(abs(flare * 0.94) - 0.0040, lean, 0.004), -p.y - 0.030, 0.004);
  return sagiFired(min(column, collar), ball, drop, cord);
}

fn sagiHead(p: vec3f) -> Sculpt {
  let q = sagiFlip(p);
  // The mask: a long, calm face that narrows to a fine muzzle.
  var face = sdEllipsoid(p - vec3f(0, 0.124, 0.002), vec3f(0.066, 0.090, 0.078));
  face = smin(face, sdLimb(p, vec3f(0, 0.092, 0.026), vec3f(0, 0.0545, 0.1130), 0.0455, 0.0075), 0.030);
  face = smin(face, sdLimb(p, vec3f(0, 0.068, 0.010), vec3f(0, 0.0290, 0.0850), 0.0390, 0.0090), 0.016);
  face = smin(face, sdCapsule(p, vec3f(0, 0.150, 0.074), vec3f(0, 0.064, 0.109), 0.0022), 0.014);
  let brow = sdBezier(q, vec3f(0.012, 0.126, 0.076), vec3f(0.034, 0.135, 0.078), vec3f(0.060, 0.160, 0.044)).x - 0.0022;
  face = smin(face, brow, 0.028);
  let hollow = sdBezier(q, vec3f(0.018, 0.103, 0.096), vec3f(0.038, 0.109, 0.088), vec3f(0.062, 0.128, 0.062)).x
    - 0.0060;
  face = carve(face, hollow, 0.016);
  let mask = smax(face - 0.003, maskRim(p), 0.006);
  // Behind the mask the head is lacquer, combed back to the knot.
  var hair = sdEllipsoid(p - vec3f(0, 0.124, -0.024), vec3f(0.0655, 0.086, 0.078));
  hair = smin(hair, sdLimb(p, vec3f(0, 0.11, -0.05), vec3f(0, 0.050, -0.045), 0.045, 0.026), 0.03);
  // The cord that ties the mask on.
  var cord = smax(hair - 0.0034, abs(p.y - 0.092 - 0.10 * (p.z + 0.1)) - 0.0044, 0.0040);
  cord = min(cord, sdEllipsoid(p - vec3f(0, 0.092, -0.1055), vec3f(0.0130, 0.0085, 0.0075)));
  return sagiFired(mask, hair, 1.0, cord);
}

fn sagiCrest(p: vec3f) -> Sculpt {
  let q = sagiFlip(p);
  // Ears: broad at the root, turned out, swept back to a point.
  let e = earInto(p);
  let flat = vec3f(e.x, e.y, e.z / 0.60);
  var ear = sdLimb(flat, vec3f(0, -0.004, 0), vec3f(0, 0.108, 0), 0.0330, 0.0052) * 0.64;
  ear = carve(ear, earCup(e), 0.004);
  // The knot and the plumes a heron wears on its nape.
  let bun = smin(sdEllipsoid(p - vec3f(0, 0.214, -0.052), vec3f(0.025, 0.021, 0.029)),
    sdEllipsoid(p - vec3f(0, 0.198, -0.040), vec3f(0.032, 0.020, 0.036)), 0.014);
  // Blades taller than they are wide, so they are pressed flat before they are measured.
  let thin = q * vec3f(1.5, 1.0, 1.0);
  let a = sdBezier(thin, vec3f(0, 0.214, -0.066), vec3f(0, 0.330, -0.135), vec3f(0, 0.236, -0.285));
  let b = sdBezier(thin, vec3f(0.018, 0.210, -0.066), vec3f(0.048, 0.274, -0.135), vec3f(0.060, 0.178, -0.215));
  let long = 0.0060 + 0.0105 * sin(PI * pow(a.y, 0.62)) - 0.0006 * a.y;
  let short = 0.0060 + 0.0085 * sin(PI * pow(b.y, 0.62));
  let plumes = min(a.x - long, b.x - short) / 1.4;
  let tie = sdRing(vec3f(p.x, rot(-0.9) * (p.yz - vec2f(0.222, -0.070))), 0.0150, 0.0062);
  let pin = min(sdCapsule(p, vec3f(-0.058, 0.219, -0.044), vec3f(0.058, 0.219, -0.044), 0.0045),
    sdSphere(q - vec3f(0.060, 0.219, -0.044), 0.0075));
  return sagiFired(ear, min(bun, plumes), pin, tie);
}

fn sagiLotus(p: vec3f, r: f32, flare: f32, rim: vec2f) -> f32 {
  let swell = 0.0055 * (1.0 - rim.y * rim.y);
  let bell = (length(p.xz) - r - flare * p.y * p.y * (1.0 - smoothstep(-0.03, 0.02, p.y))
    - swell * (1.0 - smoothstep(-0.02, 0.04, p.y))) * 0.92;
  let dome = length(p) - r;
  return smax(abs(select(bell, dome, p.y > 0.0)) - 0.0040, rim.x, 0.004);
}
fn sagiShoulder(p: vec3f) -> Sculpt {
  // Three tiers of lotus petals, open towards the neck so the arm can rise.
  let q = p - vec3f(0.006, 0, 0);
  var petals = 1.0;
  for (var i = 0u; i < 3u; i++) {
    let cut = petalTiers[i];
    let shape = array<vec2f, 3>(vec2f(0.0540, 5.5), vec2f(0.0485, 3.6), vec2f(0.0430, 1.7))[i];
    petals = min(petals, sagiLotus(q, shape.x, shape.y, lotusRim(q, cut.x, cut.y, cut.z)));
  }
  petals = smax(petals, -p.x - 0.032 + 0.15 * p.y, 0.006);
  let boss = sdEllipsoid(p - vec3f(0.006, 0.057, 0), vec3f(0.014, 0.010, 0.014));
  return sagiFired(petals, sdSphere(p, 0.040), boss, 1.0);
}

fn sagiUpperArm(p: vec3f) -> Sculpt {
  let t = sat((-p.y - 0.045) / 0.205);
  let swell = sin(t * PI);
  let r = mix(0.0355, 0.0280, t) + 0.0050 * swell * (1.0 - 0.4 * t) + 0.0050 * sagiLip(p.y, -0.252);
  let q = p - vec3f(0, 0, 0.004 * swell);
  var arm = sdTurned(q, vec2f(r * 0.96, r * 1.04), 0.08);
  arm = smax(arm, abs(p.y + 0.146) - 0.103, 0.010);
  arm = carve(arm, sdSphere(p + vec3f(0, 0.280, 0), 0.034), 0.004);
  let hoop = sdRing(p + vec3f(0, 0.052, 0), 0.0335, 0.0056);
  let core = min(sdSphere(p, 0.040), sdCapsule(p, vec3f(0, -0.03, 0), vec3f(0, -0.262, 0), 0.020));
  return sagiFired(arm, core, hoop, 1.0);
}

fn sagiForearm(p: vec3f) -> Sculpt {
  let t = sat(-p.y / 0.245);
  let r = mix(0.0335, 0.0195, smoothstep(0.15, 1.0, t)) - 0.006 * (1.0 - smoothstep(0.0, 0.18, t))
    + 0.0050 * sagiLip(p.y, -0.242);
  var arm = smax(sdTurned(p, vec2f(r * 0.94, r * 1.04), 0.1), abs(p.y + 0.134) - 0.104, 0.008);
  // A bracer like a folded wing. It ends in a point behind the elbow and another over the back of the hand.
  let lean = max(p.y + 0.05, 0.0);
  let around = vec2f(r * 0.94, r * 1.04) + 0.0075 + 0.05 * max(-p.y - 0.10, 0.0);
  let wall = sdTurned(p + vec3f(0, 0, lean * 0.30), around, 0.3);
  let bracer = smax(abs(wall) - 0.0045, bracerRim(p), 0.005);
  // The cord hugs the bracer outside and the bare arm inside.
  let hoop = vec2f(r * 0.94, r * 1.04) + mix(0.0110, 0.0025, smoothstep(0.62, 0.90, abs(atan2(p.x, -p.z)) / PI));
  let ties = min(sdRing2(p + vec3f(0, 0.100, 0), hoop, 0.0036), sdRing2(p + vec3f(0, 0.108, 0), hoop, 0.0036));
  let core = min(sdSphere(p, 0.0315), sdCapsule(p, vec3f(0), vec3f(0, -0.25, 0), 0.014));
  return sagiFired(min(arm, bracer), core, 1.0, ties);
}

/** One finger: three phalanges with a slight waist at each joint. */
fn sagiFinger(p: vec3f, a: vec3f, b: vec3f, c: vec3f, d: vec3f, r: f32) -> f32 {
  return smin(smin(sdLimb(p, a, b, r, r * 0.90), sdLimb(p, b, c, r * 0.94, r * 0.84), 0.002),
    sdLimb(p, c, d, r * 0.86, r * 0.66), 0.002);
}
fn sagiFist(p: vec3f) -> Sculpt {
  var back = smin(sdBox(p - vec3f(0.004, -0.048, -0.001), vec3f(0.0145, 0.030, 0.033), 0.013),
    sdLimb(p, vec3f(0, -0.014, 0), vec3f(0.002, -0.04, 0), 0.017, 0.018), 0.018);
  var fingers = 1.0;
  for (var i = 0; i < 4; i++) {
    let f = f32(i);
    let z = 0.0275 - 0.0178 * f;
    let k = array<f32, 4>(0.0, 0.003, 0.001, -0.004)[i];
    let g = sagiFinger(p, vec3f(0.010, -0.072 - k, z), vec3f(-0.024, -0.080 - k, z * 0.95),
      vec3f(-0.036, -0.052, z * 0.92), vec3f(-0.018, -0.042, z * 0.9), 0.0092 - 0.0004 * f);
    fingers = min(fingers, g);
  }
  let thumb = sagiFinger(p, vec3f(-0.002, -0.022, 0.026), vec3f(-0.020, -0.044, 0.041), vec3f(-0.040, -0.060, 0.032),
    vec3f(-0.046, -0.066, 0.012), 0.0100);
  let hand = smin(smin(back, fingers, 0.004), thumb, 0.004);
  let ball = sdSphere(p, 0.0205);
  let hoop = sdRing(p + vec3f(0, 0.0170, 0), 0.0185, 0.0046);
  return sagiFired(hand, ball, hoop, 1.0);
}
fn sagiPalm(p: vec3f) -> Sculpt {
  let back = smin(sdBox(p - vec3f(0.001, -0.052, -0.001), vec3f(0.0115, 0.034, 0.033), 0.011),
    sdLimb(p, vec3f(0, -0.014, 0), vec3f(0, -0.04, 0), 0.016, 0.016), 0.018);
  var fingers = 1.0;
  for (var i = 0; i < 4; i++) {
    let f = f32(i);
    let z = 0.0268 - 0.0176 * f;
    let long = array<f32, 4>(0.077, 0.086, 0.081, 0.064)[i];
    let y = -0.079 - array<f32, 4>(0.0, 0.003, 0.001, -0.005)[i];
    let fan = (z - 0.002) * 0.10;
    let curl = -0.004 - 0.003 * f;
    let g = sagiFinger(p, vec3f(0.001, y, z), vec3f(0.002, y - long * 0.42, z + fan * 0.42),
      vec3f(0.0, y - long * 0.74, z + fan * 0.74), vec3f(curl, y - long, z + fan), 0.0083 - 0.0004 * f);
    fingers = min(fingers, g);
  }
  let thumb = sagiFinger(p, vec3f(-0.004, -0.022, 0.026), vec3f(-0.012, -0.050, 0.041), vec3f(-0.012, -0.074, 0.044),
    vec3f(-0.009, -0.094, 0.040), 0.0095);
  let hand = smin(smin(back, fingers, 0.004), thumb, 0.005);
  let hoop = sdRing(p + vec3f(0, 0.0170, 0), 0.0185, 0.0046);
  return sagiFired(hand, sdSphere(p, 0.0205), hoop, 1.0);
}

fn sagiThigh(p: vec3f) -> Sculpt {
  let t = sat((-p.y - 0.02) / 0.385);
  let swell = sin(pow(t, 0.8) * PI);
  let r = mix(0.0640, 0.0430, smoothstep(0.0, 1.0, t)) + 0.004 * swell + 0.0065 * sagiLip(p.y, -0.408);
  let q = p - vec3f(0.002, 0, 0.008 * swell);
  var leg = sdTurned(q, vec2f(r * 0.95, r * 1.06), 0.08);
  // Cut high on the outside, like the line of a dancer's hip.
  leg = smax(leg, (p.y + 0.030 - 0.55 * p.x) * 0.86, 0.014);
  leg = smax(leg, -p.y - 0.404, 0.010);
  leg = carve(leg, sdSphere(p + vec3f(0, 0.440, 0), 0.047), 0.005);
  // A long petal lies over the outside: a window for the painting.
  let petal = smax(leg - 0.0065, windowRim(p), 0.006);
  let core = min(sdSphere(p, 0.052), sdCapsule(p, vec3f(0), vec3f(0, -0.41, 0), 0.028));
  return sagiFired(min(leg, petal), core, 1.0, 1.0);
}

fn sagiShin(p: vec3f) -> Sculpt {
  let t = sat(-p.y / 0.40);
  let calf = exp(-sq((p.y + 0.125) / 0.085));
  let r = mix(0.0405, 0.0255, smoothstep(0.0, 0.95, t)) + 0.0060 * sagiLip(p.y, -0.396);
  let q = p - vec3f(0, 0, -0.004 - 0.010 * calf + 0.004 * t);
  var leg = sdTurned(q, vec2f(r + 0.0055 * calf, r * 1.05 + 0.012 * calf), 0.14);
  leg = smin(leg, sdCapsule(p, vec3f(0, -0.05, 0.034), vec3f(0, -0.36, 0.022), 0.006), 0.022);
  leg = smax(leg, abs(p.y + 0.214) - 0.180, 0.010);
  leg = carve(leg, sdSphere(p + vec3f(0, 0.440, 0), 0.040), 0.006);
  // The greave climbs over the knee in a point and runs down the shin in another.
  let knee = sdEllipsoid(p - vec3f(0, 0.0, 0.002), vec3f(0.045, 0.058, 0.050));
  let greave = smax(abs(smin(leg - 0.0045, knee, 0.03)) - 0.0050, greaveRim(p), 0.006);
  let core = min(sdSphere(p, 0.0415), sdCapsule(p, vec3f(0), vec3f(0, -0.40, 0), 0.018));
  return sagiFired(min(leg, greave), core, 1.0, 1.0);
}

fn sagiFoot(p: vec3f) -> Sculpt {
  // A split-toed sock, arched over a small heel. The big toe is on the inside.
  var foot = smin(sdEllipsoid(p - vec3f(0, -0.028, -0.006), vec3f(0.0285, 0.036, 0.036)),
    sdLimb(p, vec3f(0.0, -0.024, 0.010), vec3f(0.001, -0.054, 0.090), 0.0280, 0.0165), 0.022);
  foot = smin(foot, sdEllipsoid(p - vec3f(0.002, -0.0600, 0.098), vec3f(0.0350, 0.0165, 0.050)), 0.020);
  foot = smin(foot, sdLimb(p, vec3f(-0.012, -0.0610, 0.110), vec3f(-0.0135, -0.0655, 0.152), 0.0155, 0.0095), 0.016);
  foot = smin(foot, sdLimb(p, vec3f(0, -0.040, -0.018), vec3f(0, -0.066, -0.027), 0.0250, 0.0180), 0.012);
  let slot = p - vec3f(-0.0035 + 0.12 * (p.z - 0.11), -0.055, 0.160);
  foot = carve(foot, sdBox(slot, vec3f(0.0022, 0.050, 0.048), 0.002), 0.007);
  foot = carve(foot, sdCapsule(p, vec3f(-0.05, -0.100, 0.030), vec3f(0.05, -0.096, 0.030), 0.032), 0.012);
  foot = smax(foot, -p.y - 0.078, 0.004);
  foot = carve(foot, sdSphere(p - vec3f(0, 0.004, 0), 0.030), 0.004);
  foot = smin(foot, sdRing(vec3f(p.x, p.y + 0.012 - 0.18 * p.z, p.z), 0.0305, 0.0052), 0.007);
  return sagiFired(foot, sdSphere(p, 0.0265), 1.0, 1.0);
}

fn sagiPlume(p: vec3f, size: vec2f) -> f32 {
  // Bowed across, and flaring towards the tip like a bell.
  let sheet = p.z + 6.0 * p.x * p.x - 0.23 * p.y * p.y / size.y + 0.02 * p.y;
  return smax(abs(sheet) * 0.88 - 0.0042, plumeRim(p.xy, size.x, size.y), 0.004);
}
fn sagiSkirtFront(p: vec3f) -> Sculpt {
  let u = sagiPlate(p, 0.050, -0.16);
  return sagiFired(sagiPlume(u.mid, FRONT_MID), sagiPlume(u.wing, FRONT_WING), 1.0, 1.0);
}
fn sagiSkirtSide(p: vec3f) -> Sculpt {
  let u = sagiPlate(p.zyx, 0.046, -0.14);
  return sagiFired(sagiPlume(u.mid, SIDE_MID), sagiPlume(u.wing, SIDE_WING), 1.0, 1.0);
}

fn sagiPiece(kind: u32, p: vec3f) -> Sculpt {
  switch kind {
    case PELVIS: { return sagiPelvis(p); }
    case BELLY: { return sagiBelly(p); }
    case CHEST: { return sagiChest(p); }
    case NECK: { return sagiNeck(p); }
    case HEAD: { return sagiHead(p); }
    case CREST: { return sagiCrest(p); }
    case SHOULDER: { return sagiShoulder(p); }
    case UPPER_ARM: { return sagiUpperArm(p); }
    case FOREARM: { return sagiForearm(p); }
    case FIST: { return sagiFist(p); }
    case PALM: { return sagiPalm(p); }
    case THIGH: { return sagiThigh(p); }
    case SHIN: { return sagiShin(p); }
    case FOOT: { return sagiFoot(p); }
    case SKIRT_FRONT: { return sagiSkirtFront(p); }
    default: { return sagiSkirtSide(p); }
  }
}

/**
 * `ink` is how much glaze gathers here: positive in hollows, negative on rims, where it runs thin. It compares the
 * distance a step outside and a step inside the surface. One call site in a loop keeps the shader small.
 */
fn sagi(kind: u32, p: vec3f) -> Sculpt {
  let corners = array<vec3f, 5>(vec3f(0.0), vec3f(1, -1, -1), vec3f(-1, -1, 1), vec3f(-1, 1, -1), vec3f(1, 1, 1));
  var s = clay(1.0); var slope = vec3f(0, 1e-9, 0); var on = p;
  for (var i = 0; i < 7; i++) {
    var q = p;
    if (i < 5) { q += corners[i] * 0.0015; } else {
      if (i == 5) { slope = normalize(slope); on = p - slope * s.d; }
      q = on + slope * select(-0.007, 0.007, i == 5);
    }
    let here = sagiPiece(kind, q);
    if (i == 0) { s = here; s.ink = 0.0; if (abs(s.d) > 0.025) { break; } }
    else if (i < 5) { slope += corners[i] * here.d; }
    else { s.ink -= here.d; }
  }
  return s;
}
