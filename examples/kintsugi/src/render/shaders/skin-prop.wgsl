// Stone, moss and old boards.
fn propSkin(s: Spot) -> Material {
  var m = INERT;
  let wooden = s.kind == 3u;
  let speck = fbm3(s.p * select(vec3f(26.0), vec3f(3.0, 30.0, 30.0), wooden), 4); let broad = fbm3(s.p * 4.0 + 3.0, 4);
  if (wooden) {
    m.albedo = mix(vec3f(0.035, 0.024, 0.018), vec3f(0.145, 0.100, 0.070), speck) * (1.0 - 0.55 * smoothstep(0.42, 0.5, abs(fract(s.p.y * 14.0) - 0.5)));
    m.rough = 0.72; m.coat = 0.1;
    return m;
  }
  m.albedo = mix(vec3f(0.045, 0.043, 0.048), vec3f(0.160, 0.150, 0.142), speck * 0.7 + broad * 0.5);
  // Pale lichen, then moss where rain stays. The splash zone is dark and shiny.
  m.albedo = mix(m.albedo, vec3f(0.24, 0.23, 0.19), smoothstep(0.10, 0.18, abs(speck - broad)) * 0.35);
  m.rough = 0.78;
  let moss = smoothstep(0.35, 0.85, s.n.y + (broad - 0.5) * 1.6) * select(1.0, 0.55, s.kind == 2u);
  m.albedo = mix(m.albedo, mix(vec3f(0.020, 0.034, 0.010), vec3f(0.070, 0.088, 0.022), speck), moss * 0.9);
  let soaked = max(1.0 - smoothstep(0.05, 0.16, s.p.y + (broad - 0.5) * 0.10), scene.weather.x * 0.7);
  m.albedo *= 1.0 - 0.5 * soaked; m.rough = mix(m.rough, 0.25, soaked * (1.0 - moss * 0.6)); m.coat = soaked * 0.7 * (1.0 - moss * 0.7);
  if (!dusky()) {
    let beat = 0.88 + 0.12 * sin(scene.clock.x * 9.0) * sin(scene.clock.x * 5.3 + 1.0);
    m.glow = s.glow * vec3f(7.5, 2.9, 0.65) * beat;
  }
  return m;
}
