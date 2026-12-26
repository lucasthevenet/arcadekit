// How much of the sun and of the sky reaches a point. Follows maps.wgsl and common.wgsl.
// Shade from everything but the riders' own bodies.
fn open_sun(p: vec3f, n: vec3f, at: vec2f) -> f32 {
  let spin = blue(at, vec2f(11., 29.)) * 2. * PI;
  let near_edge = 1. - ramp(.86, .98, rim(suns.near.project(p)));
  if (near_edge == 1.) { return near_shade(p, n, spin); }
  let wide_edge = 1. - ramp(.88, .98, rim(suns.wide.project(p)));
  if (wide_edge <= 0.) { return still_shade(p, n, spin); }
  var seen = wide_shade(p, n, spin, .3);
  if (wide_edge < 1.) { seen = mix(still_shade(p, n, spin), seen, wide_edge); }
  if (near_edge > 0.) { seen = min(seen, mix(1., near_shade(p, n, spin), near_edge)); }
  return seen;
}
// The same on a rider. The shade of trees rushes over him while he stands still in the picture, so the blend over time
// cannot even out random reads. Take more of them, always at the same places, and give the shade one soft edge.
fn steady_sun(p: vec3f, n: vec3f, at: vec2f) -> f32 {
  if (rim(suns.near.project(p)) > .86) { return open_sun(p, n, at); }
  let above = above_near(p); var seen = 0.; var arm = vec2f(1., 0.);
  for (var i = 0; i < 9; i++) {
    let off = aslant(arm) * sqrt((f32(i) + .5) / 9.) * .13; arm = NEXT * arm;
    seen += min(suns.near.lit(p + off, n), suns.wide.lit(above + off, n));
  }
  return seen / 9.;
}
fn sunshine(p: vec3f, n: vec3f, at: vec2f) -> f32 {
  let open = open_sun(p, n, at);
  if (open <= .002) { return 0.; }
  return open * body_shade(p, n, blue(at, vec2f(37., 5.)) * 2. * PI);
}

// ---- soft shade that riders and cars leave on the ground, worked out from capsules
fn bar_shade(p: vec3f, n: vec3f, bar: vec4f, end: vec3f) -> f32 {
  let along = end - bar.xyz; let half = dot(along, along) * .25; let r = bar.w;
  let t = clamp(dot(p - bar.xyz, along) / max(half * 4., 1e-6), 0., 1.);
  let away = bar.xyz + along * t - p; let d2 = max(dot(away, away), 1e-8);
  let facing = clamp(dot(n, away) / sqrt(d2) + .15, 0., 1.);
  // A point inside the bar counts as one on its skin, and light from around the other side always finds a way in.
  let near = max(d2, r * r);
  return .74 * facing * r * sqrt((r * r + half) / ((near + half) * near));
}
fn under(p: vec3f, n: vec3f, first: u32) -> f32 {
  var open = 1.;
  for (var i = first; i < first + 16u; i++) {
    let bar = tables.bars.read.from(i);
    if (bar.w > 0.) { open *= 1. - bar_shade(p, n, bar, tables.bars.read.to(i).xyz); }
  }
  return open;
}
fn contact(p: vec3f, n: vec3f) -> f32 {
  var open = 1.;
  if (distance(p, frame.player.xyz) < 3.) { open *= under(p, n, 0u); }
  if (distance(p, frame.rival.xyz) < 3.) { open *= under(p, n, 16u); }
  for (var i = 0u; i < 4u; i++) {
    let at = tables.traffic.read.at(i); if (at.w == 0.) { continue; }
    let way = tables.traffic.read.way(i).xyz;
    let q = p - at.xyz; let along = dot(q, way); let across = dot(q, normalize(cross(way, vec3f(0., 1., 0.))));
    let out = length(max(abs(vec2f(along, across)) - vec2f(1.9, .66), vec2f(0.)));
    open *= 1. - .93 * exp(-out * out * 5.) * exp(-max(q.y, 0.) * 2.);
  }
  return open;
}
