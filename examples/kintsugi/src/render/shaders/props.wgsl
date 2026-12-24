// Stage pieces small enough to bake. `propBoxes` in stage.ts has a box for each.

/** Rock that split along planes: a lump cut by slopes, then worn, then cracked again. */
fn rock(start: vec3f, size: vec3f, seed: f32, facets: i32) -> f32 {
  let bent = vec3f(noise3(start * 3.1 + seed), noise3(start * 3.1 + seed + 5.0), noise3(start * 3.1 + seed + 9.0)) - 0.5;
  let p = start + bent * 0.16;
  var d = sdEllipsoid(p, size * 1.12);
  for (var i = 0; i < facets; i++) {
    let h = hash33(vec3f(f32(i) + 0.5, seed, 1.7)); let n = normalize((h * 2.0 - 1.0) * vec3f(1.0, 0.75, 1.0) + vec3f(0.0, 0.12, 0.0));
    d = smax(d, dot(p, n) - length(n * size) * (0.56 + 0.26 * hash11(h.x * 91.0 + f32(i))), 0.012);
  }
  let strata = abs(fract(p.y * 5.5 + noise3(start * 2.0) * 1.4) - 0.5);
  // Halved, because the rough skin is steeper than a distance may be, and a ray that lands inside finds gold there.
  return (d + 0.055 * (fbm3(start * vec3f(6.0, 10.0, 6.0) + seed, 5) - 0.5) + 0.016 * smoothstep(0.38, 0.5, strata)) * 0.5;
}

fn hexagon(p: vec2f, r: f32) -> f32 {
  let q = abs(p);
  return max(q.x * 0.8660254 + q.y * 0.5, q.y) - r;
}
/** Hexagonal slab whose radius changes from the bottom to the top. */
fn hexSlab(p: vec3f, low: f32, high: f32, half: f32, round: f32) -> f32 {
  let r = mix(low, high, sat(p.y / half * 0.5 + 0.5));
  let d = vec2f(hexagon(p.xz, r) * 0.93 + round, abs(p.y) - half + round);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))) - round;
}
/** Stone lantern: base, waisted shaft, table, fire box with open windows, swept roof and a jewel. */
fn stoneLantern(p: vec3f) -> Sculpt {
  let r = length(p.xz);
  var d = hexSlab(p - vec3f(0, 0.02, 0), 0.30, 0.25, 0.10, 0.02);
  d = smin(d, sdPuck(p - vec3f(0, 0.40, 0), 0.098 + 0.045 * sq((p.y - 0.40) * 3.2), 0.32, 0.015) * 0.9, 0.03);
  d = min(d, sdRing(p - vec3f(0, 0.41, 0), 0.105, 0.020));
  d = smin(d, hexSlab(p - vec3f(0, 0.745, 0), 0.13, 0.245, 0.050, 0.012), 0.02);
  let room = hexSlab(p - vec3f(0, 0.90, 0), 0.165, 0.165, 0.115, 0.012);
  // Turned by sixty degrees twice, one window opens on every side.
  var hole = 9.0;
  for (var i = 0; i < 3; i++) {
    let a = f32(i) * PI / 3.0; let q = vec2f(cos(a) * p.x + sin(a) * p.z, -sin(a) * p.x + cos(a) * p.z);
    hole = min(hole, max(sdBox2(vec2f(q.x, p.y - 0.90), vec2f(0.055, 0.066), 0.015), abs(q.y) - 0.30));
  }
  let hollow = hexSlab(p - vec3f(0, 0.90, 0), 0.125, 0.125, 0.085, 0.01);
  d = min(d, max(room, -min(hole, hollow)));
  let sweep = 0.075 * pow(sat(r / 0.34), 3.0);
  let eaves = hexSlab(p - vec3f(0, 1.06 + sweep, 0), 0.335, 0.335 - 0.24 * sat((p.y - 1.03 - sweep) / 0.13), 0.065, 0.012);
  d = min(d, eaves * 0.8);
  d = smin(d, sdEllipsoid(p - vec3f(0, 1.215, 0), vec3f(0.070, 0.055, 0.070)), 0.03);
  d = smin(d, sdEllipsoid(p - vec3f(0, 1.285, 0), vec3f(0.045, 0.060, 0.045)), 0.012);
  var s = clay((d + 0.006 * (fbm3(p * 22.0, 4) - 0.5)) * 0.7);
  let flame = sdPuck(p - vec3f(0, 0.90, 0), 0.105, 0.080, 0.02);
  s.d = min(s.d, sdPuck(p - vec3f(0, 0.885, 0), 0.050, 0.070, 0.02));
  s.glow = flame;
  return s;
}

/** A flat-bottomed ferry boat, moored. It is long in x. */
fn boat(p: vec3f) -> Sculpt {
  let along = p.x / 1.42; let lift = 0.20 * along * along * along * along + 0.05 * along * along;
  let beam = 0.36 * pow(max(1.0 - along * along * along * along, 0.0), 0.6) * (0.80 + 0.35 * sat((p.y - lift) / 0.3)) + 0.015;
  let y = p.y - lift - 0.02;
  let hull = max(max(abs(p.z) - beam, abs(y - 0.09) - 0.15), abs(p.x) - 1.40);
  let inside = max(max(abs(p.z) - beam + 0.045, -(y - 0.02)), abs(p.x) - 1.30);
  var d = max(hull, -inside) * 0.75;
  for (var i = 0; i < 3; i++) {
    let x = -0.75 + f32(i) * 0.75;
    d = min(d, max(sdBox(p - vec3f(x, 0.20 + 0.05 * sq(x / 1.42), 0), vec3f(0.075, 0.016, 0.40), 0.004), abs(p.z) - beam));
  }
  let oar = sdCapsule(p, vec3f(-1.15, 0.36, 0.05), vec3f(0.45, 0.24, -0.16), 0.020);
  return clay(min(d, oar));
}

fn prop(kind: u32, p: vec3f) -> Sculpt {
  var s = clay(1.0);
  switch kind {
    case 0u: {
      let main = rock(p - vec3f(-0.18, 0.02, 0), vec3f(0.70, 0.27, 0.50), 3.0, 10);
      s.d = smin(main, rock(p - vec3f(0.62, -0.02, 0.22), vec3f(0.26, 0.17, 0.24), 8.0, 7), 0.03);
    }
    case 1u: {
      let main = rock(p - vec3f(0.05, 0.28, 0), vec3f(0.38, 0.74, 0.34), 14.0, 12);
      s.d = smin(main, rock(p - vec3f(-0.30, 0.02, 0.12), vec3f(0.24, 0.36, 0.26), 21.0, 8), 0.04);
    }
    case 2u: { s = stoneLantern(p); }
    case 3u: { s = boat(p); }
    default: {}
  }
  return s;
}
