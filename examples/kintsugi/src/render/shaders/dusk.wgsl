// Round 1: a sun as large as a gong sinks into a vermilion haze.
/** Thickness of the cloud at q, and a little further towards the sun, which says how much light gets through. */
fn duskCloud(q: vec2f, light: vec2f) -> vec2f {
  let warp = vec2f(fbm2(q * 0.55 + 3.0, 3), fbm2(q * 0.55 + 11.0, 3)) - 0.45;
  let at = q * vec2f(0.30, 1.15) + warp * vec2f(1.25, 1.1);
  return vec2f(fbm2(at, 7), fbm2(at + light * vec2f(0.30, 1.15), 4) + 0.03);
}

fn dusk(rd: vec3f) -> vec4f {
  let sun = orb(0);
  let up = rd.y;
  let toward = max(dot(rd, sun), 0.0);
  let facing = 0.5 + 0.5 * dot(normalize(rd.xz), normalize(sun.xz));

  let haze = mix(vec3f(0.42, 0.18, 0.21), vec3f(1.10, 0.33, 0.12), smoothstep(0.2, 1.0, facing));
  let lon = lonOf(rd);
  var over = vec4f(0.0);
  over = behind(over, mix(haze * 0.8, vec3f(0.030, 0.008, 0.018), smoothstep(-0.006, 0.024, up)), isle(rd, Isle(0.47, 0.15, 0.074, 9.0), 6));
  over = behind(over, mix(haze, vec3f(0.050, 0.013, 0.024), smoothstep(-0.004, 0.028, up)), isle(rd, Isle(-0.40, 0.20, 0.052, 5.0), 7));
  over = behind(over, mix(haze, vec3f(0.095, 0.022, 0.032), smoothstep(0.02, 0.08, up)), pagoda(vec2f(lon + 0.335, up - 0.020) / 0.108, 0.006).x);
  over = ranges(over, rd, Range(mix(vec3f(0.070, 0.030, 0.060), vec3f(0.080, 0.018, 0.028), facing),
    mix(vec3f(0.34, 0.15, 0.20), vec3f(0.62, 0.13, 0.075), facing), haze, 0.115, 3.0));
  if (over.a > SOLID) { return vec4f(over.rgb, 0.0); }

  // Fire at the horizon, then rose, plum and the first blue. Opposite the sun the shadow of the earth rises.
  let warm = mix(vec3f(0.95, 0.30, 0.095), vec3f(0.36, 0.090, 0.095), smoothstep(0.01, 0.17, up));
  let cool = mix(vec3f(0.24, 0.16, 0.29), vec3f(0.56, 0.27, 0.32), smoothstep(0.02, 0.16, up));
  var c = mix(cool, warm, smoothstep(0.05, 0.85, facing));
  c = mix(c, vec3f(0.085, 0.034, 0.105), smoothstep(0.10, 0.30, up));
  c = mix(c, vec3f(0.018, 0.022, 0.078), smoothstep(0.26, 0.80, up));
  c += vec3f(1.4, 0.36, 0.07) * (pow(toward, 40.0) * 0.30 + pow(toward, 7.0) * 0.06);

  let a = acos(clamp(dot(rd, sun), -1.0, 1.0));
  let size = scene.sunColor.w;
  let disc = 1.0 - smoothstep(size - 0.0010, size + 0.0010, a);
  // Graded like a print: gold at the top, red where the haze eats it.
  let grade = smoothstep(sun.y - size * 0.9, sun.y + size * 0.9, up);
  c = mix(c, mix(vec3f(2.6, 0.13, 0.020), vec3f(6.2, 1.15, 0.13), grade), disc);
  c += vec3f(2.0, 0.36, 0.07) * exp(-max(a - size, 0.0) * 30.0) * (1.0 - disc) * 0.34;

  let q = rd.xz / (up + 0.055);
  let light = normalize(sun.xz) * 0.55;
  let thick = duskCloud(q, light); let n = thick.x; let ahead = thick.y;
  let cover = smoothstep(0.44, 0.64, n) * smoothstep(0.015, 0.11, up);
  let edge = sat((n - ahead) * 6.0 + 0.24) * (1.0 - 0.75 * smoothstep(0.54, 0.76, n));
  let near = pow(toward, 5.0);
  let lit = mix(vec3f(0.66, 0.20, 0.21), vec3f(2.5, 0.60, 0.12), near);
  let shade = mix(vec3f(0.050, 0.028, 0.082), vec3f(0.17, 0.034, 0.050), near);
  c = mix(c, mix(shade, lit, edge), cover * mix(0.92, 0.34, disc));

  // Long bars of mist across the foot of the sun. Sampled around a circle, so there is no seam behind the camera.
  if (up < 0.17) {
    let round = normalize(rd.xz) * 2.6;
    let bar = fbm3(vec3f(round.x + 4.0, up * 34.0 + fbm3(vec3f(round * 2.3, up * 20.0), 3) * 1.3, round.y), 4);
    let band = smoothstep(0.47, 0.62, bar) * smoothstep(0.02, 0.05, up) * (1.0 - smoothstep(0.08, 0.17, up));
    c = mix(c, mix(vec3f(0.52, 0.17, 0.15), vec3f(0.95, 0.13, 0.045), near), band * 0.80);
  }
  return vec4f(behind(over, c, 1.0).rgb, 0.0);
}
