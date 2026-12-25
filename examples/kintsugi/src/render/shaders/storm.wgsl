// Round 3: slate and violet, with one strip of sick gold where the cloud ends.

/** Heaped cloud: every octave is folded, so it bulges downwards and creases between the bulges. */
fn heap(start: vec2f, octaves: i32) -> f32 {
  var p = start; var a = 0.5; var v = 0.0;
  for (var i = 0; i < octaves; i++) {
    let n = 2.0 * noise2(p) - 1.0;
    v += a * (1.0 - sqrt(n * n + 0.004));
    p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    a *= 0.52;
  }
  return v;
}
fn stormCloud(q: vec2f) -> f32 {
  let warp = vec2f(fbm2(q * 0.5 + 1.0, 4), fbm2(q * 0.5 + 17.0, 4)) - 0.5;
  let wide = fbm2(q * vec2f(0.34, 0.50) + warp * 1.6 + 70.0, 5);
  return wide * 0.62 + heap(q * vec2f(0.62, 0.86) + warp * 2.2, 7) * 0.42;
}

fn storm(rd: vec3f) -> vec4f {
  let gap = orb(2);
  let up = rd.y; let lon = lonOf(rd);
  let toward = max(dot(rd, gap), 0.0);
  let across = lon - lonOf(gap);
  // Noise along the horizon fades out behind the camera, where its two ends meet.
  let whole = 1.0 - smoothstep(2.6, PI, abs(lon));

  let haze = mix(vec3f(0.070, 0.074, 0.112), vec3f(0.80, 0.42, 0.12), exp(-sq(across * 2.1)));
  let tower = pagoda(vec2f(lon - 0.385, up - 0.024) / 0.122, 0.006);
  var over = vec4f(0.0);
  over = behind(over, mix(haze * 0.7, vec3f(0.008, 0.008, 0.015), smoothstep(-0.008, 0.024, up)), isle(rd, Isle(-0.52, 0.17, 0.076, 9.0), 6));
  over = behind(over, mix(haze, vec3f(0.010, 0.010, 0.018), smoothstep(-0.006, 0.030, up)), isle(rd, Isle(0.44, 0.23, 0.056, 14.0), 8));
  over = behind(over, mix(haze, vec3f(0.016, 0.015, 0.026), smoothstep(0.02, 0.070, up)) + vec3f(1.5, 0.60, 0.13) * tower.y, tower.x);
  over = ranges(over, rd, Range(vec3f(0.014, 0.014, 0.024), mix(vec3f(0.055, 0.055, 0.085), vec3f(0.30, 0.16, 0.07), exp(-sq(across * 2.2))), haze, 0.120, 23.0));
  if (over.a > SOLID) { return vec4f(over.rgb, 0.0); }

  // Behind the cloud the sky still burns, low down.
  let ember = mix(vec3f(3.6, 1.75, 0.26), vec3f(1.25, 0.66, 0.22), smoothstep(0.0, 0.075, up));
  var c = mix(vec3f(0.085, 0.090, 0.120), ember, exp(-sq(across * 2.3)));

  let q = rd.xz / (up + 0.085);
  let n = stormCloud(q); let ahead = stormCloud(q + normalize(gap.xz) * 0.30);
  let relief = sat((n - ahead) * 4.6 + 0.40);
  let glow = pow(toward, 3.0) * exp(-up * 7.5);
  // Bruised bellies with pale torn edges, and gold on every edge that sees the gap.
  let belly = smoothstep(0.40, 0.66, n);
  var cloud = mix(mix(vec3f(0.062, 0.060, 0.098), vec3f(0.185, 0.180, 0.240), relief), mix(vec3f(0.0075, 0.0075, 0.016), vec3f(0.040, 0.034, 0.062), relief), belly);
  cloud *= 0.55 + 0.85 * exp(-up * 4.5);
  cloud += vec3f(1.9, 0.86, 0.17) * glow * relief * relief * (1.0 - 0.72 * belly);
  // The ragged lower edge of the deck. It hangs lower away from the gap.
  let hem = 0.012 + 0.080 * exp(-sq(across * 2.0)) + (fbm2(vec2f(lon * 5.0, up * 9.0 + 2.0), 6) - 0.5) * 0.085 * whole;
  let deck = smoothstep(hem - 0.010, hem + 0.026, up);
  c = mix(c, cloud, deck);

  // Curtains of rain under the deck, slanted by the wind.
  let slant = lon + up * 0.55;
  let veil = fbm2(vec2f(slant * 9.0, up * 1.5), 5);
  let streak = 0.75 + 0.5 * noise2(vec2f(slant * 190.0, up * 5.0));
  let rain = smoothstep(0.42, 0.72, veil) * (1.0 - smoothstep(0.05, 0.24, up)) * streak * whole;
  c = mix(c, mix(vec3f(0.060, 0.062, 0.090), vec3f(0.40, 0.215, 0.075), exp(-sq(across * 2.4))), sat(rain) * 0.60);
  // Alpha says how much of the lightning a cloud catches.
  return vec4f(behind(over, c, 1.0).rgb, deck * (0.25 + 0.75 * relief) * (1.0 - 0.6 * smoothstep(0.45, 0.75, n)) * (1.0 - over.a));
}
