// SAGI is white porcelain with cobalt brushwork under a clear glaze.
fn seigaiha(p: vec2f) -> f32 {
  // Overlapping waves: every cell holds three concentric arcs.
  var best = 1.0;
  for (var row = 0; row < 3; row++) {
    let y = floor(p.y) + f32(row);
    let shift = 0.5 * (abs(y) % 2.0);
    let c = vec2f(floor(p.x - shift + 0.5) + shift, y);
    let r = distance(vec2f(p.x, p.y), c - vec2f(0.0, 1.0));
    if (r < 1.0) { best = abs(fract(r * 3.0) - 0.5) - 0.16; }
  }
  return best;
}

fn sagiSkin(s: Spot) -> Material {
  var m = Material(vec3f(0.80, 0.79, 0.75), 0.30, 0.0, 1.0, 0.5, vec3f(0.0));
  let around = atan2(s.p.x, s.p.z) * 0.10;
  let brush = seigaiha(vec2f(around, s.p.y) * 46.0);
  let cobalt = mix(vec3f(0.02, 0.05, 0.30), vec3f(0.05, 0.13, 0.48), noise3(s.p * 60.0));
  m.albedo = mix(m.albedo, cobalt, s.ink * (1.0 - smoothstep(-0.06, 0.06, brush)));
  m.albedo = mix(m.albedo, vec3f(0.012, 0.018, 0.05), s.accent);
  m.glow = s.glow * vec3f(14.0, 5.0, 1.1);
  return m;
}
