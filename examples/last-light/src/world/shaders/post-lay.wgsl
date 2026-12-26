// The world with the sky behind it, the shade in its corners, the light in its air, and the smoke before it.

// The whole sky turns by a hair in a ride. That is all one sees of its wind from down here.
fn clouds(way: vec3f) -> vec4f {
  let height = sqrt(asin(clamp(way.y, 0., 1.)) / (.5 * PI));
  let turn = fract(atan2(way.x, -way.z) / (2. * PI) + .5 + frame.clock * frame.wind.z * 1.5e-5);
  let size = vec2f(2048., 512.); let p = vec2f(turn, clamp(1. - height, .5 / size.y, 1. - .5 / size.y)) * size - .5;
  let low = floor(p); let f = p - low; var sum = vec4f(0.);
  for (var i = 0u; i < 4u; i++) {
    let step = vec2f(f32(i & 1u), f32(i >> 1u)); let at = vec2i(low + step); let share = mix(1. - f, f, step);
    let t = tables.clouds.read.texel(u32(clamp(at.y, 0, 511)) * 2048u + u32((at.x + 2048) & 2047));
    sum += share.x * share.y * vec4f(unpack2x16float(t.x), unpack2x16float(t.y));
  }
  return sum;
}
fn background(way: vec3f) -> vec3f {
  let cloud = clouds(way);
  // The disc is half a degree wide. Its edge is a little darker than its middle.
  let off = acos(clamp(dot(way, frame.sun), -1., 1.));
  let disc = frame.sun_light.rgb * 900. * (1. - ramp(.0044, .0054, off)) * (1. - .35 * ramp(0., .0046, off));
  return (heaven(vec3f(way.x, max(way.y, 0.), way.z)) + disc) * cloud.a + cloud.rgb;
}

fn alike(a: f32, b: f32) -> f32 { return 1. / (.03 + abs(a - b) / max(min(a, b), .01)); }
fn beside(p: vec2f, i: i32, size: vec2f) -> vec2u {
  return vec2u(clamp(floor(p) + vec2f(f32(i & 1), f32(i >> 1)), vec2f(0.), size - 1.));
}
fn share_of(p: vec2f, i: i32) -> f32 {
  let f = fract(p); let s = mix(1. - f, f, vec2f(f32(i & 1), f32(i >> 1))); return s.x * s.y;
}

fn lay(pixel: vec2f, uv: vec2f) -> vec4f {
  let drawn = view.pixel(vec2u(pixel)); let far = far_at(uv); var color: vec3f;
  if (drawn.a == 0.) { color = background(normalize(view.point(uv) - frame.eye)); }
  else {
    let here = seen_in(drawn); color = here.color; var open = 1.;
    if (here.share > .004 && far < 600.) {
      // The corners belong to every second pixel. Take some of all four around, those at this depth above all.
      let mine = floor(pixel) * .5; let p = floor(mine) + .25 + .5 * fract(mine);
      open = 0.; var weight = 0.; let size = paints.corners.size;
      for (var i = 0; i < 4; i++) {
        let c = paints.corners.pixel(beside(p, i, size)); let w = share_of(p, i) / (.03 + abs(c.g - far) / min(far, c.g));
        open += c.r * w; weight += w;
      }
      open /= max(weight, 1e-5);
    }
    color *= 1. - here.share * (1. - open);
  }
  let small = paints.shafts.size; let p = uv * small - .5; var light = vec3f(0.); var weight = 0.;
  for (var i = 0; i < 4; i++) {
    let s = paints.shafts.pixel(beside(p, i, small)); let w = (share_of(p, i) + .01) * alike(s.a, far);
    light += s.rgb * w; weight += w;
  }
  color += light / weight;
  let smoke = clear.pixel(vec2u(pixel));
  // Smoke and specks say in alpha that what they cover moves on its own.
  return vec4f(color * (1. - smoke.a) + smoke.rgb, 1. - smoke.a);
}
