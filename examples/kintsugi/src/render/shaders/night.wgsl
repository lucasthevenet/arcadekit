// Round 2: a colossal moon over indigo water.
fn nightCloud(q: vec2f) -> f32 {
  let warp = vec2f(fbm2(q * 0.5 + 5.0, 4), fbm2(q * 0.5 + 21.0, 4)) - 0.5;
  return fbm2(q * vec2f(0.34, 1.0) + warp * vec2f(2.4, 1.4) + 40.0, 7);
}

/** Craters in two sizes with soft rims. p lies on the unit sphere. */
fn craters(p: vec3f, scale: f32) -> f32 {
  let q = p * scale; let base = floor(q);
  var sum = 0.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = base + vec3f(f32(x), f32(y), f32(z)); let h = hash33(g);
    let r = 0.10 + 0.34 * h.x * h.x; let d = distance(q, g + 0.25 + 0.5 * h) / r;
    sum += exp(-sq((d - 0.92) * 5.0)) * 0.55 - (1.0 - smoothstep(0.5, 0.95, d)) * 0.40;
  } } }
  return sum;
}
fn moonFace(d: vec2f) -> vec3f {
  let z = sqrt(max(1.0 - dot(d, d), 0.0));
  let p = vec3f(d, z);
  // The dark seas, then highlands, craters and the bright rays of one young crater.
  let warp = vec3f(fbm3(p * 2.1, 4), fbm3(p * 2.1 + 9.0, 4), fbm3(p * 2.1 + 23.0, 4)) - 0.5;
  let basin = fbm3(p * 1.75 + warp * 1.9 + vec3f(1.9, 4.2, 0.3), 6) + 0.05 * d.y - 0.03 * d.x;
  let sea = smoothstep(0.42, 0.56, basin);
  let grain = fbm3(p * 8.0 + warp * 3.0, 6);
  var v = mix(0.92, 0.34, sea) * (0.50 + 1.0 * grain) * (0.80 + 0.45 * fbm3(p * 2.6 + 5.0, 4));
  v += craters(p, 4.5) * 0.13 * (1.0 - 0.4 * sea) + craters(p + 7.0, 11.0) * 0.085;
  let young = p - normalize(vec3f(-0.18, -0.66, 0.72)); let far = length(young);
  let spokes = pow(noise2(vec2f(atan2(young.y, young.x) * 4.5, 3.0)), 3.0);
  v += exp(-far * 3.2) * spokes * 0.75 + exp(-sq(far * 13.0)) * 0.4;
  let tint = mix(vec3f(1.0, 0.93, 0.80), vec3f(0.72, 0.82, 1.0), sea * 0.75);
  return tint * max(v, 0.05) * (0.52 + 0.48 * pow(z, 0.45));
}

/** One layer of stars. Cells near the poles are merged, so stars keep their distance from each other. */
fn stars(rd: vec3f, scale: f32, share: f32, seed: f32) -> vec4f {
  let q = rd * scale; let cell = floor(q);
  var sum = vec4f(0.0);
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = cell + vec3f(f32(x), f32(y), f32(z)); let h = hash33(g + seed);
    if (h.x > share) { continue; }
    let at = normalize(g + 0.2 + 0.6 * hash33(g + seed + 41.0));
    let bright = pow(h.y, 11.0);
    let a = distance(rd, at) / (0.00060 + 0.0007 * bright);
    let glow = exp(-a * a) + 0.010 * bright / (1.0 + a * a * 0.4);
    let hue = mix(vec3f(1.0, 0.76, 0.52), vec3f(0.62, 0.78, 1.0), smoothstep(0.1, 0.7, h.z));
    sum += vec4f(hue * (0.10 + 0.5 * h.y * h.y * h.y + 7.0 * bright), 1.0) * glow;
  } } }
  return sum;
}

fn night(rd: vec3f) -> vec4f {
  let moon = orb(1);
  let up = rd.y; let lon = lonOf(rd);
  let toward = max(dot(rd, moon), 0.0);

  let facing = pow(toward, 3.0);
  let haze = mix(vec3f(0.024, 0.040, 0.092), vec3f(0.120, 0.180, 0.330), facing);
  // Lanterns that drifted away long ago.
  var embers = vec3f(0.0);
  if (up < 0.03) {
    for (var i = 0; i < 60; i++) {
      let h = hash33(vec3f(f32(i), 7.0, 3.0));
      let at = vec2f((h.x - 0.5) * 2.2 + 0.15, 0.0012 + 0.0030 * h.y * h.y);
      let d = length((vec2f(lon, up) - at) * vec2f(1.0, 0.75)) / (0.0008 + 0.0011 * h.z * h.y);
      embers += vec3f(5.0, 1.75, 0.38) * (exp(-d * d) * 1.4 + 0.022 / (1.0 + d * d * 0.3));
    }
  }
  let tower = pagoda(vec2f(lon + 0.330, up - 0.022) / 0.118, 0.006);
  var over = vec4f(0.0);
  over = behind(over, mix(haze * 0.8, vec3f(0.004, 0.007, 0.019), smoothstep(-0.006, 0.024, up)), isle(rd, Isle(0.53, 0.17, 0.070, 2.0), 6));
  over = behind(over, mix(haze, vec3f(0.006, 0.010, 0.025), smoothstep(-0.004, 0.028, up)), isle(rd, Isle(-0.41, 0.23, 0.056, 5.0), 8));
  over = behind(over, mix(haze, vec3f(0.006, 0.010, 0.024), smoothstep(0.015, 0.075, up)) + vec3f(2.4, 0.95, 0.24) * tower.y, tower.x);
  over = ranges(over, rd, Range(vec3f(0.0045, 0.0075, 0.020), mix(vec3f(0.018, 0.029, 0.068), vec3f(0.060, 0.092, 0.190), facing), haze, 0.105, 12.0));
  if (over.a > SOLID) { return vec4f(over.rgb + embers, 0.0); }

  var c = mix(vec3f(0.026, 0.044, 0.102), vec3f(0.0060, 0.0095, 0.036), smoothstep(0.0, 0.32, up));
  c = mix(c, vec3f(0.0022, 0.0032, 0.014), smoothstep(0.26, 1.0, up));

  // The river of stars leans across the sky, split by dust.
  let pole = normalize(vec3f(0.74, 0.42, 0.30));
  let across = dot(rd, pole);
  let along = vec2f(atan2(dot(rd, cross(pole, vec3f(0, 1, 0))), dot(rd, vec3f(0, 1, 0))), across);
  let cloudy = fbm2(along * vec2f(3.0, 7.0) + 13.0, 6);
  let dust = smoothstep(0.42, 0.66, fbm2(along * vec2f(4.0, 12.0) + 31.0, 6)) * exp(-sq(across * 7.0));
  let river = exp(-sq(across * 3.6)) * (0.35 + 1.1 * cloudy) * (1.0 - 0.75 * dust);
  c += (vec3f(0.024, 0.029, 0.056) * river + vec3f(0.050, 0.030, 0.042) * river * river * cloudy) * smoothstep(0.02, 0.3, up);

  // Two thin curtains of aurora, far to the left.
  for (var i = 0; i < 2; i++) {
    let f = f32(i);
    let fold = lon + 0.10 * sin(lon * 7.0 + f * 2.1) + 0.05 * sin(lon * 17.0 + f);
    let foot = 0.10 + f * 0.055 + 0.030 * sin(fold * 6.0 + f * 1.7) + 0.012 * sin(fold * 19.0);
    let rays = 0.45 + 0.75 * noise2(vec2f(fold * 60.0, f)) * noise2(vec2f(fold * 21.0, f + 4.0));
    let rise = smoothstep(foot - 0.008, foot + 0.012, up) * exp(-max(up - foot, 0.0) * (9.0 - f * 2.0));
    let where_ = smoothstep(-1.7, -0.75, lon) * (1.0 - smoothstep(-0.42, 0.02, lon));
    c += mix(vec3f(0.05, 0.42, 0.30), vec3f(0.20, 0.10, 0.42), smoothstep(0.0, 0.22, up - foot)) * rays * rise * where_ * (0.17 - f * 0.05);
  }

  let a = acos(clamp(dot(rd, moon), -1.0, 1.0));
  let size = scene.sunColor.w;
  let veil = smoothstep(0.0, 0.06, up) * (0.25 + 0.75 * smoothstep(0.02, 0.34, up));
  let dim = 1.0 - 0.85 * pow(toward, 9.0);
  let twinkle = stars(rd, 26.0, 0.42, 1.0) + stars(rd, 58.0, 0.20 + 0.30 * river, 7.0) * 0.55;
  let clear = smoothstep(size, size + 0.02, a);
  c += twinkle.rgb * veil * dim * clear;

  // Halo: a tight glow, and the faint ring of ice crystals around it.
  let off = max(a - size, 0.0);
  c += vec3f(0.42, 0.56, 0.95) * exp(-off * 20.0) * 0.34 + vec3f(0.12, 0.19, 0.42) * exp(-off * 4.6) * 0.24;
  c += vec3f(0.22, 0.22, 0.30) * exp(-sq((off - 0.145) * 60.0)) * 0.06;
  if (a < size + 0.003) {
    let side = normalize(cross(moon, vec3f(0, 1, 0))); let top = cross(side, moon);
    let d = vec2f(dot(rd, side), dot(rd, top)) / sin(size);
    c = mix(c, moonFace(d) * vec3f(1.55, 1.62, 1.70) + vec3f(0.03, 0.05, 0.11), 1.0 - smoothstep(size - 0.0011, size + 0.0011, a));
  }

  let q = rd.xz / (up + 0.06);
  let n = nightCloud(q); let ahead = nightCloud(q + normalize(moon.xz) * 0.5);
  let cover = smoothstep(0.50, 0.74, n) * smoothstep(0.012, 0.09, up);
  let near = pow(toward, 7.0);
  let edge = sat((n - ahead) * 4.0 + 0.34);
  let silver = mix(vec3f(0.022, 0.032, 0.070), vec3f(0.62, 0.70, 0.90), near) * edge;
  c = mix(c, vec3f(0.008, 0.012, 0.031) + vec3f(0.05, 0.07, 0.12) * near + silver, cover * mix(0.80, 0.55, near));
  return vec4f(behind(over, c, 1.0).rgb + embers, sat(twinkle.a) * veil * clear * (1.0 - cover) * (1.0 - over.a));
}
