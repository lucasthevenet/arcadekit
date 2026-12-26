// Shade in the corners at half size, shafts of light at a quarter, and one pass that lays both over the drawn world.

// ---- corners
struct Spot3 { p: vec3f, far: f32 }
fn spot(at: vec2i) -> Spot3 { let p = view.point(uv_at(at)) - frame.eye; return Spot3(p, min(length(p), FAR)); }
fn flatter(a: Spot3, b: Spot3, c: Spot3) -> vec3f {
  return select(c.p - b.p, b.p - a.p, abs(b.far - a.far) < abs(c.far - b.far));
}

fn crevice(pixel: vec2f) -> vec4f {
  let at = vec2i(pixel) * 2; let here = spot(at);
  if (here.far > 600.) { return vec4f(1., here.far, 0., 0.); }
  // The smaller step on each side stays on the same surface at an outline.
  let x = flatter(spot(at - vec2i(1, 0)), here, spot(at + vec2i(1, 0)));
  let y = flatter(spot(at - vec2i(0, 1)), here, spot(at + vec2i(0, 1)));
  var n = normalize(cross(x, y)); n = select(n, -n, dot(n, here.p) > 0.);
  let pixel_size = here.far * dot_wide();
  let reach = min(clamp(.3 + here.far * .05, .3, 5.), pixel_size * view.size.y * .11);
  let spin = blue(pixel, vec2f(3., 47.)) * 2. * PI; let start = blue(pixel, vec2f(23., 13.));
  var hidden = 0.;
  for (var i = 0; i < 12; i++) {
    let r = (f32(i) + start) / 12.; let a = f32(i) * TURN + spin;
    let away = spot(at + vec2i(vec2f(cos(a), sin(a)) * (1.5 + r * sqrt(r) * reach / pixel_size))).p - here.p;
    let far = length(away) + 1e-4; let fade = max(1. - far * far / (reach * reach), 0.);
    hidden += max(dot(away, n) - .004 - .0025 * here.far, 0.) / far * fade * fade;
  }
  return vec4f(pow(clamp(1. - hidden * .32, 0., 1.), 1.3), here.far, 0., 0.);
}

// ---- shafts
fn march(pixel: vec2f, uv: vec2f) -> vec4f {
  let way = normalize(view.point(uv) - frame.eye); let far = far_at(uv);
  let stop = min(far, 170.); let start = blue(pixel, vec2f(53., 7.));
  // Under trees the shafts are what one sees first. In open air a few reads are enough.
  let count = i32(mix(8., 20., frame.zenith.w)); let fall = mix(.035, .012, frame.zenith.w);
  var light = 0.;
  for (var i = 0; i < count; i++) {
    // Steps grow with distance, since near shafts are narrow in the picture.
    let t = (f32(i) + start) / f32(count); let p = frame.eye + way * stop * t * t;
    let thin = exp(-fall * max(p.y - frame.player.y - 4., 0.));
    // The gaps in a crown that make a beam are finer than the sun map. Let some openings carry more light than others.
    let gaps = noise2(vec2f(dot(p, frame.aside), dot(p, frame.over)) * .38);
    light += 2. * t * thin * exp(-.005 * stop * t * t) * beam(p) * mix(1., 5. * gaps * gaps * gaps, frame.zenith.w);
  }
  let toward = dot(way, frame.sun);
  let glow = scatter(toward, .8) + .25 * scatter(toward, .3);
  let tint = mix(vec3f(luma(frame.sun_light.rgb)), frame.sun_light.rgb, .9);
  return vec4f(tint * light / f32(count) * stop * .00017 * frame.sun_light.w * glow, far);
}
