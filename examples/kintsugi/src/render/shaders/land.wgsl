// Silhouettes for the painted backdrop. Everything here is flat: x is the angle around the horizon and y the angle above
// it, both in radians, because the land is too far away for the camera to walk past it.

fn lonOf(rd: vec3f) -> f32 { return atan2(rd.x, -rd.z); }

/** Coverage of the area under a line at height h, with an edge as soft as one texel. */
fn under(y: f32, h: f32, soft: f32) -> f32 { return 1.0 - smoothstep(h - soft, h + soft, y); }

/** A mountain line: broad shoulders, sharper crests, and a rough skin of trees. */
fn ridge(x: f32, seed: f32, rough: f32) -> f32 {
  let p = x * rough;
  let broad = fbm2(vec2f(p + seed, seed * 1.7), 3);
  let fold = 2.0 * fbm2(vec2f(p * 1.9 + seed * 3.1, seed), 4) - 0.92;
  let crest = 1.0 - sqrt(fold * fold + 0.006);
  return broad * 0.68 + crest * crest * 0.34 + (noise2(vec2f(p * 60.0, seed)) - 0.5) * 0.012;
}

/** Lay a colour behind what is already painted: rgb is premultiplied, alpha is how much is covered. The painters work
 * from front to back, so a sky that ends up behind a mountain is never worked out. */
fn behind(front: vec4f, c: vec3f, cover: f32) -> vec4f {
  let k = cover * (1.0 - front.a);
  return vec4f(front.rgb + c * k, front.a + k);
}
const SOLID = 0.996;

struct Range { near: vec3f, far: vec3f, mist: vec3f, height: f32, seed: f32 }

/** Five ranges, each one closer, darker and clearer, with mist lying in the valleys between them. */
fn ranges(front: vec4f, rd: vec3f, land: Range) -> vec4f {
  var over = front;
  let lon = lonOf(rd);
  // The line levels out behind the camera, where the two ends of the horizon meet.
  let seam = smoothstep(2.6, PI, abs(lon));
  for (var i = 4; i >= 0; i--) {
    let f = f32(i) / 4.0;
    let tall = land.height * (1.0 - f * 0.70);
    if (over.a > SOLID || rd.y > tall * 1.3) { continue; }
    let line = mix(ridge(lon, land.seed + f * 31.0, 1.5 + f * 3.6), 0.45, seam);
    let h = tall * (line * 1.55 - 0.33);
    let cover = under(rd.y, h, 0.0007);
    if (cover <= 0.0) { continue; }
    let depth = sat(1.0 - rd.y / max(h, 0.001));
    let body = mix(land.far, land.near, f * f * 0.4 + f * 0.6);
    let shade = 0.88 + 0.24 * mix(fbm2(vec2f(lon * 40.0, rd.y * 160.0) + f * 9.0, 3), 0.44, seam);
    let drift = mix(fbm2(vec2f(lon * (5.0 + f * 6.0) + f * 17.0, rd.y * 60.0 / (1.0 + f)), 3), 0.44, seam);
    let mist = sat(depth * (0.55 + drift * 0.75) + smoothstep(0.55, 1.0, depth) * 0.6);
    over = behind(over, mix(body * shade, land.mist, mist * (0.97 - f * 0.18)), cover);
  }
  return over;
}

/** A five-storey pagoda, one unit tall, standing at the origin. x is its coverage, y its lit windows. */
fn pagoda(p: vec2f, soft: f32) -> vec2f {
  let x = abs(p.x);
  if (x > 0.32 || p.y > 1.02 || p.y < -0.05) { return vec2f(0.0); }
  var cover = 0.0; var lit = 0.0;
  for (var i = 0; i < 5; i++) {
    let f = f32(i);
    let floorAt = f * 0.142; let wide = 0.215 - f * 0.024; let room = wide * 0.50;
    let wall = under(x, room, soft) * smoothstep(floorAt - soft, floorAt + soft, p.y) * under(p.y, floorAt + 0.11, soft);
    // The eaves sweep up towards their corners.
    let a = sat(x / wide);
    let low = floorAt + 0.084 + 0.030 * a * a * a;
    let high = low + 0.008 + 0.055 * pow(1.0 - a, 1.4);
    let roof = under(x, wide, soft) * smoothstep(low - soft, low + soft, p.y) * under(p.y, high, soft);
    cover = max(cover, max(wall, roof));
    let bay = abs(fract(x / room * 1.5 + 0.5) - 0.5);
    lit = max(lit, wall * (1.0 - smoothstep(0.22, 0.32, bay)) * smoothstep(floorAt + 0.02, floorAt + 0.03, p.y) * under(p.y, floorAt + 0.066, soft));
  }
  let spire = under(x, 0.0075 * (1.0 - 0.6 * smoothstep(0.72, 1.0, p.y)) + 0.0022, soft * 0.6) * step(0.66, p.y) * under(p.y, 1.0, soft);
  let rings = under(x, 0.021 * (1.0 - smoothstep(0.70, 1.02, p.y) * 0.7), soft) * smoothstep(0.74, 0.75, p.y) * under(p.y, 0.92, soft) *
    smoothstep(0.35, 0.45, abs(fract(p.y * 46.0) - 0.5) * 2.0);
  return vec2f(max(cover, max(spire, rings)), lit);
}

/** A wind-bent pine, one unit tall. */
fn pine(p: vec2f, seed: f32, soft: f32) -> f32 {
  if (abs(p.x) > 0.75 || p.y > 1.12 || p.y < -0.05) { return 0.0; }
  let lean = (hash11(seed) - 0.5) * 0.5;
  let sway = sin(p.y * 5.0 + seed * 7.0) * 0.035;
  let axis = lean * p.y * p.y + sway;
  var cover = under(abs(p.x - axis), 0.022 * (1.2 - p.y) + 0.004, soft) * under(p.y, 0.95, soft);
  let tuft = fbm2(p * 34.0 + seed, 4) * 0.62 - 0.22;
  for (var i = 0; i < 8; i++) {
    let f = f32(i) / 7.0;
    let h = hash22(vec2f(seed * 13.1, f32(i) + 3.0));
    let y = 0.36 + f * 0.58 + (h.y - 0.5) * 0.05;
    let side = select(-1.0, 1.0, (i & 1) == 0);
    let reach = mix(0.40, 0.10, f) * (0.65 + 0.6 * h.x);
    let centre = vec2f(lean * y * y + sin(y * 5.0 + seed * 7.0) * 0.035 + side * reach * 0.62, y + reach * 0.05);
    // Flat below, domed and tufted above.
    var q = (p - centre) / vec2f(reach, reach * 0.34);
    q.y = select(q.y * 2.6, q.y, q.y > 0.0);
    cover = max(cover, 1.0 - smoothstep(0.92 - soft * 9.0, 0.92 + soft * 9.0, length(q) + tuft));
    let bough = p - vec2f(axis, y - 0.03);
    let along = bough.x * side / max(reach, 0.01);
    if (along > 0.0 && along < 1.0) { cover = max(cover, under(abs(bough.y - along * 0.035), 0.007, soft)); }
  }
  return cover;
}

struct Isle { at: f32, wide: f32, tall: f32, seed: f32 }

/** A low island with pines on it. The wood stands on the crest of the rock. */
fn isle(rd: vec3f, land: Isle, trees: i32) -> f32 {
  let x = (lonOf(rd) - land.at) / land.wide;
  var cover = 0.0;
  // A loop that runs once at most: a software GPU skips the island entirely wherever it is out of reach.
  for (var near = abs(x) < 1.35 && rd.y < land.tall * 1.6 + 0.02; near; near = false) {
    let bank = max(1.0 - x * x, 0.0);
    let h = land.tall * (0.20 * pow(bank, 0.6) + 0.26 * bank * fbm2(vec2f(x * 3.1 + land.seed, land.seed), 4) + 0.03 * noise2(vec2f(x * 70.0, land.seed))) - 0.0006;
    cover = under(rd.y, h, 0.0005) * step(abs(x), 1.0);
    for (var i = 0; i < trees; i++) {
      let r = hash22(vec2f(f32(i) + 1.0, land.seed * 3.7));
      let tx = ((f32(i) + 0.5) / f32(trees) * 2.0 - 1.0) * 0.86 + (r.x - 0.5) * 0.12;
      if (abs(x - tx) * land.wide > land.tall) { continue; }
      let stand = max(1.0 - tx * tx, 0.0);
      let ground = land.tall * (0.20 * pow(stand, 0.6) + 0.26 * stand * fbm2(vec2f(tx * 3.1 + land.seed, land.seed), 4)) - land.tall * 0.03;
      let size = land.tall * (0.55 + 0.75 * r.y) * (0.55 + 0.45 * stand);
      cover = max(cover, pine(vec2f((x - tx) * land.wide, rd.y - ground) / size, f32(i) + land.seed, 0.0006 / size));
    }
  }
  return cover;
}
